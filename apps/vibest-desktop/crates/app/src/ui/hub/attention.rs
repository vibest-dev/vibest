//! The Attention page: the open items by project on the left, and the selected one on the right with its issue, the
//! session that asks and the answer.

use std::collections::{HashMap, HashSet};

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, AppContext as _, Context, Div, Entity, InteractiveElement, IntoElement, ParentElement, Render,
    StatefulInteractiveElement, Styled, Window, div,
};
use vibest_api::Target;
use vibest_api::types::{AttentionInfo, AttentionResolveInput};
use vibest_state::attention::{attention_target, one_line};
use vibest_state::automations::ago;
use vibest_state::focus::{self, OpenAsk};
use vibest_state::model::{Session, environment_place, is_disconnected, millis};
use vibest_state::watch::{List, is_reading};

use super::{empty, form, heading, line, list_and_detail, page, part, prose, scrolled, sheet};
use crate::live::now;
use crate::model::{ask_sections, asker, issue_line};
use crate::motion::Rows;
use crate::store::{AskKey, Page, Store, ask_key};
use crate::style::{BODY, CARD_INSET_X, INLINE_GAP, META, RADIUS, SECTION, SECTION_GAP, palette, scaled};
use crate::ui::overlay::toast;
use crate::ui::parts::{color, harness_label, icon_button, id, pill, tile};
use crate::ui::session_text::SessionText;
use crate::ui::sidebar::projects::machine_note;

/// The last message scrolls past this height (herdr-app vibest-hub REPLY_MAX).
const REPLY_MAX: f32 = 240.;

const ROW_GAP: f32 = 2.;

pub struct Attention {
    pub(super) store: Entity<Store>,
    rows: Rows<Listed, ()>,
    /// The item last shown, picked or not.
    selected: Option<AskKey>,
    hovered: Option<AskKey>,
    /// Sent, and not answered by vibestd yet.
    pub(super) busy: HashSet<AskKey>,
    pub(super) forms: HashMap<AskKey, form::Form>,
    /// The last reply of the session the selected item asks from (`session.get`).
    reply: Entity<SessionText>,
}

/// An item of the list, which stays there for a moment once it is closed.
struct Listed {
    project: String,
    environment_id: String,
    info: AttentionInfo,
}

fn row_key(ask: &focus::Attention) -> String {
    format!("{}:{}", ask.environment_id, ask.info.attention_id.as_str())
}

/// The item the page shows.
struct Chosen {
    key: AskKey,
    project_id: String,
    /// The session that asks, on a machine that answers.
    asker: Option<Session>,
    has_form: bool,
}

impl Attention {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |attention, store, cx| {
            if *store.read(cx).page() != Page::Attention {
                attention.rows = Rows::default();
            }
            cx.notify();
        })
        .detach();
        let reply = cx.new(|_| SessionText::default());
        cx.observe(&reply, |_, _, cx| cx.notify()).detach();
        Self {
            store,
            rows: Rows::default(),
            selected: None,
            hovered: None,
            busy: HashSet::new(),
            forms: HashMap::new(),
            reply,
        }
    }

    /// The item last shown.
    pub fn selected(&self) -> Option<&AskKey> {
        self.selected.as_ref()
    }

    pub fn select(&mut self, ask: AskKey, cx: &mut Context<Self>) {
        self.selected = Some(ask);
        cx.notify();
    }

    /// The selected item, else the first of the list.
    fn chosen(&self, cx: &Context<Self>) -> Option<Chosen> {
        let store = self.store.read(cx);
        let open = store.open_asks();
        let sections = ask_sections(&open);
        let mut ordered = sections.iter().flat_map(|section| section.asks.iter().copied());
        let first = ordered.clone().next();
        let selected = ordered.find(|a| Some(ask_key(a.ask.environment_id, a.ask.info)) == self.selected);
        let OpenAsk { group, ask } = selected.or(first)?;
        let away = is_disconnected(&store.snapshot().state, ask.environment_id);
        Some(Chosen {
            key: ask_key(ask.environment_id, ask.info),
            project_id: ask.info.project_id.to_string(),
            asker: asker(group, ask.info, ask.environment_id).filter(|_| !away).cloned(),
            has_form: ask.info.ui.is_some(),
        })
    }

    /// Resolves an item, with an answer for its session when the form gave one.
    pub(super) fn resolve(
        &mut self,
        key: AskKey,
        project_id: String,
        message: Option<String>,
        window: &Window,
        cx: &mut Context<Self>,
    ) {
        if !self.busy.insert(key.clone()) {
            return;
        }
        let what = if message.is_some() { "answer" } else { "resolve" };
        let client = self.store.read(cx).client().clone();
        let to = Target::project(&key.0, &project_id);
        let input = AttentionResolveInput {
            attention_id: Some(key.1.clone()),
            all: None,
            message,
        };
        cx.notify();
        cx.spawn_in(window, async move |this, cx| {
            let done = client.attention_resolve(&to, &input).await;
            let _ = this.update_in(cx, |this, window, cx| {
                this.busy.remove(&key);
                match done {
                    Ok(_) => this.store.update(cx, |store, cx| store.answered(key, cx)),
                    Err(error) => toast::failed(format!("Couldn't {what} the request"), error.message(), window, cx),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn list_row(&self, ask: &OpenAsk, selected: &AskKey, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let info = ask.ask.info;
        let key = ask_key(ask.ask.environment_id, info);
        let on = key == *selected;
        let hovered = self.hovered.as_ref() == Some(&key);
        let busy = self.busy.contains(&key);
        let disconnected = is_disconnected(&store.snapshot().state, ask.ask.environment_id);
        let facts: Vec<String> = [
            disconnected.then(|| "disconnected".into()),
            info.ui.is_some().then(|| "Form".into()),
            Some(ago(millis(&info.updated_at) as i64, now())),
            environment_place(&store.snapshot().state, ask.ask.environment_id).label,
        ]
        .into_iter()
        .flatten()
        .collect();
        let hover = color(p.hover);
        let (select, hover_key) = (key.clone(), key.clone());
        let resolve = {
            let (key, project_id) = (key.clone(), info.project_id.as_str().to_string());
            icon_button(
                format!("resolve-{}", info.attention_id.as_str()),
                "check",
                "Resolve",
                false,
                cx,
            )
            .on_click(cx.listener(move |this, _, window, cx| {
                cx.stop_propagation();
                this.resolve(key.clone(), project_id.clone(), None, window, cx);
            }))
            .test_support()
        };
        h_flex()
            .id(id(format!("ask-{}", info.attention_id.as_str())))
            .items_start()
            .gap(scaled(INLINE_GAP))
            .px(scaled(CARD_INSET_X))
            .py(scaled(8.))
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(if on {
                color(p.border)
            } else {
                gpui_kit::transparent_black()
            })
            .when(on, |el| el.bg(color(p.selected)))
            .when(!on, |el| el.cursor_pointer().hover(move |s| s.bg(hover)))
            .on_hover(cx.listener(move |this, hovered: &bool, _, cx| {
                match hovered {
                    true => this.hovered = Some(hover_key.clone()),
                    false if this.hovered.as_ref() == Some(&hover_key) => this.hovered = None,
                    false => return,
                }
                cx.notify();
            }))
            .on_click(cx.listener(move |this, _, _, cx| this.select(select.clone(), cx)))
            .child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .gap(scaled(2.))
                    .child(
                        div()
                            .line_clamp(2)
                            .text_size(scaled(BODY))
                            .text_color(color(if disconnected { p.dim } else { p.foreground }))
                            .child(one_line(&info.summary)),
                    )
                    .child(
                        div()
                            .truncate()
                            .text_size(scaled(META))
                            .text_color(color(p.dim))
                            .child(facts.join(" · ")),
                    ),
            )
            .when((on || hovered) && !busy && !disconnected, |el| el.child(resolve))
            .test_support()
            .into_any_element()
    }

    fn detail(&self, ask: &OpenAsk, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let (info, environment_id, group) = (ask.ask.info, ask.ask.environment_id, ask.group);
        let key = ask_key(environment_id, info);
        let attention_id = info.attention_id.to_string();
        let disconnected = is_disconnected(&store.snapshot().state, environment_id);
        let place = environment_place(&store.snapshot().state, environment_id);
        let machine = place.label.unwrap_or_else(|| "This machine".into());
        let age = ago(millis(&info.updated_at) as i64, now());
        let session = asker(group, info, environment_id);
        let issue = issue_line(store.snapshot(), info, environment_id);
        let session_id = info.session_id.as_ref().map(|id| id.as_str());
        let target = attention_target(group, environment_id, info.project_id.as_str(), session_id).session;
        let open = target.map(|target| {
            let (environment_id, session_id) = (target.environment_id().to_string(), target.id().to_string());
            pill(
                format!("attention-open-{attention_id}"),
                "Open session",
                false,
                false,
                cx,
            )
            .on_click(Store::on(&self.store, move |store, cx| {
                store.open_session(&environment_id, &session_id, cx);
            }))
            .test_support()
        });
        let asked = session.map(|s| {
            let reply = self.reply.read(cx).text(s).filter(|text| !text.trim().is_empty());
            let task = s.session.task.clone().filter(|t| !t.trim().is_empty());
            v_flex()
                .gap(scaled(SECTION_GAP * 2.))
                .child(part(
                    "Asked by",
                    line(
                        format!("{} · {}", harness_label(&s.session.harness), s.session.title),
                        p,
                    )
                    .truncate(),
                    p,
                ))
                .when_some(task, |el, task| {
                    el.child(part(
                        "Working on",
                        prose(format!("attention-task-{attention_id}"), task, p),
                        p,
                    ))
                })
                .when_some(reply, |el, reply| {
                    el.child(part(
                        "Last message",
                        scrolled(format!("attention-reply-{attention_id}"), reply.into(), REPLY_MAX, p),
                        p,
                    ))
                })
        });
        let has_asker = asked.is_some();
        let without_form = match info.session_id {
            _ if disconnected => format!("{machine} is disconnected. Answer when it is back."),
            Some(_) => "No form for this one. Answer in the session, in your own words.".into(),
            None => "No session asked this, so there is no one to answer. Resolve it when it is done.".into(),
        };
        let form = form::answer(self, &key, info.project_id.as_str(), cx);
        let answer = match form.or_else(|| form::failure(self, &key, cx)) {
            Some(form) if !disconnected => form,
            None if !disconnected && form::loading(self, &key) => div()
                .text_size(scaled(META))
                .text_color(color(p.dim))
                .child("Loading the form…")
                .into_any_element(),
            _ => div()
                .text_size(scaled(BODY))
                .text_color(color(p.muted))
                .child(without_form)
                .into_any_element(),
        };
        // "Open session" sits with the session that asks, or with the answer when there is none.
        let (open_by_asker, open_by_answer) = match has_asker {
            true => (open, None),
            false => (None, open),
        };
        let asked = asked.map(|asked| match open_by_asker {
            Some(open) => asked.child(h_flex().justify_end().child(open)),
            None => asked,
        });
        sheet(p)
            .child(
                v_flex()
                    .gap(scaled(INLINE_GAP))
                    .child(heading(store, Some(group), &format!("{machine} · {age}"), p))
                    .child(
                        div()
                            .text_size(scaled(BODY + 1.))
                            .text_color(color(if disconnected { p.dim } else { p.foreground }))
                            .child(info.summary.to_string()),
                    ),
            )
            .when_some(issue, |el, issue| el.child(part("Issue", line(issue, p), p)))
            .children(asked)
            .child(part(
                "Your answer",
                h_flex()
                    .gap(scaled(INLINE_GAP))
                    .items_center()
                    .child(div().flex_1().min_w_0().child(answer))
                    .children(open_by_answer),
                p,
            ))
            .into_any_element()
    }
}

impl Render for Attention {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let open: HashSet<AskKey> = (self.store.read(cx).open_asks().iter())
            .map(|ask| ask_key(ask.ask.environment_id, ask.ask.info))
            .collect();
        self.forms.retain(|key, _| open.contains(key));
        let chosen = self.chosen(cx).map(|chosen| {
            // It stays when a newer one comes before it: the person may be filling in its form.
            self.selected = Some(chosen.key.clone());
            // A form answers its session; with none to send the answer to, vibestd refuses it, so none is offered.
            // Nothing is read from a machine that is away.
            if let Some(asker) = &chosen.asker {
                if chosen.has_form {
                    form::follow(self, &chosen.key, &chosen.project_id, window, cx);
                }
                let client = self.store.read(cx).client().clone();
                self.reply.update(cx, |reply, cx| {
                    reply.follow(
                        asker,
                        &client,
                        async |client, to, id| client.session_get(&to, &id).await.ok()?.reply?.text,
                        cx,
                    );
                });
            }
            chosen.key
        });
        let p = palette(cx);
        let store = self.store.read(cx);
        let open = store.open_asks();
        let asks = open.iter().map(|OpenAsk { ask, group }| {
            let listed = Listed {
                project: group.key.clone(),
                environment_id: ask.environment_id.into(),
                info: ask.info.clone(),
            };
            (row_key(ask), listed)
        });
        let state = &store.snapshot().state;
        let is_there = state.note.is_empty() && !is_reading(state, &List::Attention);
        self.rows.follow(is_there.then_some(()), asks, cx);
        let body = match &chosen {
            None => empty(
                &store.snapshot().state,
                &List::Attention,
                "Nothing needs you right now.",
                p,
            ),
            Some(selected) => {
                let listed = self.rows.rows().iter().filter_map(|row| {
                    let ask = focus::Attention {
                        info: &row.item.info,
                        environment_id: &row.item.environment_id,
                    };
                    let group = store.group_of(&row.item.project)?;
                    Some(OpenAsk { ask, group })
                });
                let listed: Vec<OpenAsk> = listed.collect();
                let moves = self.rows.by_key();
                let sections = ask_sections(&listed);
                let list: Vec<AnyElement> = sections
                    .iter()
                    .map(|section| {
                        let waiting = open.iter().filter(|each| each.group.key == section.group.key).count();
                        let rows = section.asks.iter().map(|ask| {
                            let row = self.list_row(ask, selected, cx);
                            moves[row_key(&ask.ask).as_str()].draw(ROW_GAP, row, window, cx)
                        });
                        let rows: Vec<Div> = rows.collect();
                        v_flex()
                            .gap(scaled(ROW_GAP))
                            .child(
                                h_flex()
                                    .gap(scaled(INLINE_GAP))
                                    .items_center()
                                    .px(scaled(4.))
                                    .pb(scaled(4.))
                                    .child(tile(section.group, store, 22.))
                                    .child(
                                        div()
                                            .min_w_0()
                                            .truncate()
                                            .text_size(scaled(SECTION + 1.))
                                            .text_color(color(p.muted))
                                            .child(section.group.label.clone()),
                                    )
                                    .children(machine_note(section.group, cx))
                                    .child(
                                        div()
                                            .ml_auto()
                                            .text_size(scaled(META))
                                            .text_color(color(p.dim))
                                            .child(waiting.to_string()),
                                    ),
                            )
                            .children(rows)
                            .into_any_element()
                    })
                    .collect();
                let item = open
                    .iter()
                    .find(|a| ask_key(a.ask.environment_id, a.ask.info) == *selected);
                list_and_detail("attention", list, item.map(|item| self.detail(item, cx)))
            }
        };
        page(
            &self.store,
            "Attention",
            "Decisions, reviews and blockers your agents are waiting on, in every project.",
            &List::Attention,
            body,
            cx,
        )
    }
}
