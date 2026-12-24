//! The Automation page (herdr-app vibest-hub): every automation, the active ones first, and beside them the selected one
//! with what it does and how it went.

use std::collections::HashSet;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, Context, Entity, FontWeight, InteractiveElement, IntoElement, ParentElement, Render,
    StatefulInteractiveElement, Styled, Window, div, transparent_black,
};
use vibest_api::Target;
use vibest_api::types::{AutomationInfo, AutomationStatus, AutomationStoredAction, AutomationTrigger};
use vibest_state::attention::project_of;
use vibest_state::automations::{
    AutomationSection, PlacedAutomation, ago, automation_now, automation_sections, creator_of, ends, fenced,
    has_failed, next_run, run_counts, status_text, target_text, trigger_label, trigger_with_zone,
};
use vibest_state::model::{environment_place, is_disconnected, millis};
use vibest_state::watch::List;

use super::{empty, heading, line, list_and_detail, note, page, part, prose, scrolled, sheet};
use crate::live::now;
use crate::store::Store;
use crate::style::{BODY, CARD_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS, SECTION, palette, scaled};
use crate::ui::overlay::toast;
use crate::ui::parts::{color, icon_button, id, pill, tile};

/// Code and output scroll past this height (herdr-app vibest-hub CODE_MAX).
const CODE_MAX: f32 = 420.;
const ROW_Y: f32 = 8.;

/// (environment id, automation id)
type Key = (String, String);

#[derive(Clone, Copy)]
enum Step {
    Pause,
    Resume,
    RunNow,
}

impl Step {
    fn verb(self) -> &'static str {
        match self {
            Self::Pause => "pause",
            Self::Resume => "resume",
            Self::RunNow => "run",
        }
    }
}

pub struct Automation {
    store: Entity<Store>,
    selected: Option<Key>,
    /// The sections that show all their rows.
    unfolded: HashSet<&'static str>,
    busy: HashSet<Key>,
}

impl Automation {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        Self {
            store,
            selected: None,
            unfolded: HashSet::new(),
            busy: HashSet::new(),
        }
    }

    fn step(
        &mut self,
        step: Step,
        key: Key,
        project_id: String,
        name: String,
        window: &Window,
        cx: &mut Context<Self>,
    ) {
        if !self.busy.insert(key.clone()) {
            return;
        }
        let client = self.store.read(cx).client().clone();
        cx.notify();
        cx.spawn_in(window, async move |this, cx| {
            let (at, automation_id) = (Target::project(&key.0, &project_id), &key.1);
            let done = match step {
                Step::Pause => client.automation_pause(&at, automation_id).await,
                Step::Resume => client.automation_resume(&at, automation_id).await,
                Step::RunNow => client.automation_run_now(&at, automation_id).await,
            };
            let _ = this.update_in(cx, |this, window, cx| {
                this.busy.remove(&key);
                if let Err(error) = done {
                    toast::failed(format!("Couldn't {} {name}", step.verb()), error.message(), window, cx);
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn row(&self, (environment_id, info): PlacedAutomation, now: i64, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let state = &store.snapshot().state;
        let group = project_of(store.groups(), environment_id, &info.project_id);
        let disconnected = is_disconnected(state, environment_id);
        let key: Key = (environment_id.into(), info.automation_id.to_string());
        let on = self.selected.as_ref() == Some(&key);
        let facts: Vec<String> = [
            Some(group.map_or("Unknown project", |group| &group.label).to_string()),
            environment_place(state, environment_id).label,
            Some(trigger_label(&info.trigger)),
        ]
        .into_iter()
        .flatten()
        .collect();
        let hover = color(p.hover);
        h_flex()
            .id(id(format!("automation-{}", key.1)))
            .w_full()
            .items_center()
            .gap(scaled(CARD_INSET_X))
            .px(scaled(CARD_INSET_X))
            .py(scaled(ROW_Y))
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(if on { color(p.border) } else { transparent_black() })
            .cursor_pointer()
            .map(|el| match on {
                true => el.bg(color(p.selected)),
                false => el.hover(move |s| s.bg(hover)),
            })
            .on_click(cx.listener(move |this, _, _, cx| {
                this.selected = (!on).then(|| key.clone());
                cx.notify();
            }))
            .children(group.map(|group| tile(group, store, 22.)))
            .child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .gap(scaled(2.))
                    .child(
                        div()
                            .truncate()
                            .text_size(scaled(BODY))
                            .text_color(color(if disconnected { p.dim } else { p.foreground }))
                            .child(info.name.to_string()),
                    )
                    .child(
                        div()
                            .truncate()
                            .text_size(scaled(META))
                            .text_color(color(p.dim))
                            .child(facts.join(" · ")),
                    ),
            )
            .child(
                div()
                    .flex_none()
                    .text_size(scaled(META))
                    .text_color(color(match !disconnected && has_failed(info, now) {
                        true => p.blocked,
                        false => p.dim,
                    }))
                    .child(match disconnected {
                        true => "Disconnected".into(),
                        false => automation_now(info, now),
                    }),
            )
            .test_support()
            .into_any_element()
    }

    fn section(&self, section: AutomationSection, now: i64, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let AutomationSection { title, shown, items } = section;
        let folds = shown.is_some_and(|shown| items.len() > shown);
        let open = self.unfolded.contains(title);
        let hover = color(p.hover);
        let fold = || {
            div()
                .id(id(format!("automation-fold-{}", title.to_lowercase())))
                .px(scaled(CARD_INSET_X))
                .py(scaled(ROW_Y))
                .rounded(scaled(RADIUS))
                .text_size(scaled(META))
                .text_color(color(p.muted))
                .cursor_pointer()
                .hover(move |s| s.bg(hover))
                .on_click(cx.listener(move |this, _, _, cx| {
                    if !this.unfolded.remove(title) {
                        this.unfolded.insert(title);
                    }
                    cx.notify();
                }))
                .child(if open { "Show less" } else { "Show all" })
                .test_support()
        };
        let count = items.len();
        let rows = match shown {
            Some(shown) if folds && !open => shown,
            _ => count,
        };
        v_flex()
            .gap(scaled(2.))
            .child(
                h_flex()
                    .gap(scaled(INLINE_GAP))
                    .items_center()
                    .px(scaled(CARD_INSET_X))
                    .pb(scaled(INLINE_GAP_TIGHT))
                    .child(
                        div()
                            .text_size(scaled(SECTION))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(color(p.foreground))
                            .child(title),
                    )
                    .child(
                        div()
                            .text_size(scaled(META))
                            .text_color(color(p.dim))
                            .child(count.to_string()),
                    ),
            )
            .when(folds && open, |el| el.child(fold()))
            .children(items.into_iter().take(rows).map(|item| self.row(item, now, cx)))
            .when(folds && !open, |el| el.child(fold()))
            .into_any_element()
    }

    fn detail(&self, (environment_id, info): PlacedAutomation, now: i64, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let state = &store.snapshot().state;
        let group = project_of(store.groups(), environment_id, &info.project_id);
        let machine = environment_place(state, environment_id)
            .label
            .unwrap_or_else(|| "This machine".into());
        let disconnected = is_disconnected(state, environment_id);
        let automation_id = info.automation_id.as_str();
        let creator = creator_of(info, environment_id, group);
        let block = |name: &str, text: &str, language: &str| {
            let name = format!("automation-{name}-{automation_id}");
            scrolled(name, fenced(text, language), CODE_MAX, p)
        };
        let json = |value: &serde_json::Value| serde_json::to_string_pretty(value).unwrap_or_default();

        let active = info.status == AutomationStatus::Active;
        let when: Vec<String> = [
            Some(trigger_with_zone(info)),
            match &info.trigger {
                AutomationTrigger::Cron(trigger) => Some(format!("Cron {}", trigger.cron)),
                _ => None,
            },
            (active && !disconnected).then(|| {
                let next = if info.retry_at.is_some() {
                    "Next retry"
                } else {
                    "Next run"
                };
                format!("{next} {}", next_run(info, now))
            }),
            ends(info).map(|at| format!("Ends {at}")),
        ]
        .into_iter()
        .flatten()
        .collect();
        let what = match &info.action {
            AutomationStoredAction::ActionPrompt(action) => part(
                "Prompt",
                prose(
                    format!("automation-prompt-{automation_id}"),
                    action.prompt.to_string(),
                    p,
                ),
                p,
            ),
            AutomationStoredAction::StoredActionCode(action) => part(
                "Code",
                v_flex()
                    .gap(scaled(INLINE_GAP))
                    .when_some(action.code_file.as_ref(), |el, file| {
                        el.child(note(file.to_string(), p))
                    })
                    .child(block("code", &action.code, "js"))
                    .when_some(action.code_args.as_ref(), |el, args| {
                        el.child(note("Arguments".into(), p))
                            .child(block("args", &json(args), "json"))
                    }),
                p,
            ),
        };
        let last = match (&info.last_run_at, info.last_outcome) {
            (None, _) => "Hasn't run yet".into(),
            (Some(at), None) => ago(millis(at) as i64, now),
            (Some(at), Some(outcome)) => format!("{} · {outcome}", ago(millis(at) as i64, now)),
        };
        let status = if disconnected {
            "disconnected"
        } else {
            status_text(info.status)
        };

        sheet(p)
            .child(
                v_flex()
                    .gap(scaled(INLINE_GAP))
                    .child(
                        heading(store, group, &format!("{machine} · {status}"), p).child(
                            icon_button("automation-close", "x", "Close details", false, cx)
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.selected = None;
                                    cx.notify();
                                }))
                                .test_support(),
                        ),
                    )
                    .child(
                        div()
                            .text_size(scaled(SECTION))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(color(if disconnected { p.dim } else { p.foreground }))
                            .child(info.name.to_string()),
                    )
                    .child(self.actions(environment_id, info, disconnected, cx)),
            )
            .child(part(
                "When",
                v_flex()
                    .gap(scaled(2.))
                    .children(when.into_iter().map(|text| line(text, p))),
                p,
            ))
            .when_some(
                target_text(info, creator.as_ref().map(|c| c.name.as_str())),
                |el, target| el.child(part("Where", line(target, p), p)),
            )
            .child(what)
            .child(part(
                "Last run",
                v_flex()
                    .gap(scaled(INLINE_GAP))
                    .child(line(last, p))
                    .child(note(run_counts(info), p))
                    .when_some(
                        info.last_output.as_deref().filter(|text| !text.is_empty()),
                        |el, output| el.child(block("output", output, "")),
                    ),
                p,
            ))
            .when_some(info.state.as_ref(), |el, saved| {
                el.child(part("Saved state", block("state", &json(saved), "json"), p))
            })
            .when_some(creator.filter(|creator| creator.opens.is_none()), |el, creator| {
                el.child(part(
                    "Created by",
                    line(format!("{} · can't be opened", creator.name), p),
                    p,
                ))
            })
            .child(note(
                format!(
                    "Created {} · {automation_id}",
                    ago(millis(&info.created_at) as i64, now)
                ),
                p,
            ))
            .into_any_element()
    }

    fn actions(
        &self,
        environment_id: &str,
        info: &AutomationInfo,
        disconnected: bool,
        cx: &Context<Self>,
    ) -> AnyElement {
        let key: Key = (environment_id.into(), info.automation_id.to_string());
        let blocked = disconnected || self.busy.contains(&key);
        let done = info.status == AutomationStatus::Done;
        let action = |name: &str, label: &'static str, step: Step, disabled: bool| {
            let (key, project_id, title) = (key.clone(), info.project_id.to_string(), info.name.to_string());
            pill(format!("automation-{name}-{}", key.1), label, false, disabled, cx)
                .when(!disabled, |el| {
                    el.on_click(cx.listener(move |this, _, window, cx| {
                        this.step(step, key.clone(), project_id.clone(), title.clone(), window, cx);
                    }))
                })
                .test_support()
        };
        let toggle = match info.status {
            AutomationStatus::Active => Some(action("pause", "Pause", Step::Pause, blocked)),
            AutomationStatus::Paused => Some(action("resume", "Resume", Step::Resume, blocked)),
            AutomationStatus::Done => None,
        };
        let store = self.store.read(cx);
        let opens = project_of(store.groups(), environment_id, &info.project_id)
            .and_then(|group| creator_of(info, environment_id, Some(group))?.opens)
            .map(|session| {
                let (environment_id, session_id) = (session.environment_id().to_string(), session.id().to_string());
                pill(
                    format!("automation-open-{}", key.1),
                    "Open creator session",
                    false,
                    false,
                    cx,
                )
                .on_click(Store::on(&self.store, move |store, cx| {
                    store.open_session(&environment_id, &session_id, cx);
                }))
                .test_support()
            });
        h_flex()
            .gap(scaled(INLINE_GAP_TIGHT))
            .children(toggle)
            .child(action("run", "Run now", Step::RunNow, blocked || done))
            .children(opens)
            .into_any_element()
    }
}

impl Render for Automation {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let now = now();
        let snapshot = self.store.read(cx).snapshot().clone();
        let all: Vec<PlacedAutomation> = snapshot
            .automations
            .iter()
            .flat_map(|(environment_id, list)| list.iter().map(move |info| (environment_id.as_str(), info)))
            .collect();
        let chosen = self.selected.as_ref().and_then(|(environment_id, automation_id)| {
            let mut all = all.iter();
            all.find(|(at, info)| at == environment_id && info.automation_id.as_str() == automation_id)
        });
        let body = match all.is_empty() {
            true => empty(
                &snapshot.state,
                &List::Automations,
                "No automations yet. Agents create them with vibest automation.",
                p,
            ),
            false => {
                let sections = automation_sections(all.iter().copied(), now);
                let list = sections.into_iter().map(|section| self.section(section, now, cx));
                let detail = chosen.map(|item| self.detail(*item, now, cx));
                list_and_detail("automation", list, detail)
            }
        };
        page(
            &self.store,
            "Automation",
            "Scheduled and event-driven runs your agents set up, in every project.",
            &List::Automations,
            body,
            cx,
        )
    }
}
