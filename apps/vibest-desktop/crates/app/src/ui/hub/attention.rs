//! The Attention page: the open items by project on the left, and the selected one on the right with its issue, the
//! session that asks and the answer.

use std::collections::{HashMap, HashSet};

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::text::TextView;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, AppContext as _, Context, Div, Entity, FontWeight, InteractiveElement, IntoElement, ParentElement,
    Render, StatefulInteractiveElement, Styled, Window, div,
};
use vibest_api::Target;
use vibest_api::types::AttentionResolveInput;
use vibest_state::focus::OpenAsk;
use vibest_state::model::{Session, environment_place, is_disconnected, millis};

use super::{PAGE_X, form, page, quiet};
use crate::live::now;
use crate::model::{ago, ask_sections, ask_target, asker, issue_line};
use crate::store::{AskKey, Store, ask_key};
use crate::style::{BODY, CARD_INSET_X, INLINE_GAP, META, RADIUS, SECTION, SECTION_GAP, palette, scaled};
use crate::theme::Palette;
use crate::ui::parts::{color, icon_button, id, pill, tile};
use crate::ui::session_text::SessionText;

const LIST_WIDTH: f32 = 320.;
/// The last message scrolls past this height (herdr-app vibest-hub REPLY_MAX).
const REPLY_MAX: f32 = 240.;

pub struct Attention {
    pub(super) store: Entity<Store>,
    selected: Option<AskKey>,
    hovered: Option<AskKey>,
    /// Sent, and not answered by vibestd yet.
    pub(super) busy: HashSet<AskKey>,
    pub(super) forms: HashMap<AskKey, form::Form>,
    /// The last reply of the session the selected item asks from (`session.get`).
    reply: Entity<SessionText>,
    /// What vibestd said when it refused to resolve an item; the item stays open to try again.
    refusals: HashMap<AskKey, String>,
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
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        let reply = cx.new(|_| SessionText::default());
        cx.observe(&reply, |_, _, cx| cx.notify()).detach();
        Self {
            store,
            selected: None,
            hovered: None,
            busy: HashSet::new(),
            forms: HashMap::new(),
            reply,
            refusals: HashMap::new(),
        }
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
    pub(super) fn resolve(&mut self, key: AskKey, project_id: String, message: Option<String>, cx: &mut Context<Self>) {
        if !self.busy.insert(key.clone()) {
            return;
        }
        self.refusals.remove(&key);
        let client = self.store.read(cx).client().clone();
        let to = Target::project(&key.0, &project_id);
        let input = AttentionResolveInput {
            attention_id: Some(key.1.clone()),
            all: None,
            message,
        };
        cx.notify();
        cx.spawn(async move |this, cx| {
            let done = client.attention_resolve(&to, &input).await;
            let _ = this.update(cx, |this, cx| {
                this.busy.remove(&key);
                match done {
                    Ok(_) => {
                        this.forms.remove(&key);
                        this.store.update(cx, |store, cx| store.answered(key, cx));
                    }
                    Err(error) => {
                        this.refusals.insert(key, error.message());
                    }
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
        let age = ago(millis(&info.updated_at) as i64, now());
        let meta = match info.ui.is_some() {
            true => format!("Form · {age}"),
            false => age,
        };
        let meta = match disconnected {
            true => format!("disconnected · {meta}"),
            false => meta,
        };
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
            .on_click(cx.listener(move |this, _, _, cx| {
                cx.stop_propagation();
                this.resolve(key.clone(), project_id.clone(), None, cx);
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
            .on_click(cx.listener(move |this, _, _, cx| {
                this.selected = Some(select.clone());
                cx.notify();
            }))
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
                            .child(meta),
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
        // Offered only when there is a session to open.
        let open = ask_target(group, info, environment_id).map(|target| {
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
            let harness = {
                let h = &s.session.harness;
                h.chars()
                    .next()
                    .map(|c| c.to_uppercase().collect::<String>() + &h[c.len_utf8()..])
                    .unwrap_or_default()
            };
            v_flex()
                .gap(scaled(SECTION_GAP * 2.))
                .child(part(
                    "Asked by",
                    h_flex().gap(scaled(INLINE_GAP)).items_center().child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .text_size(scaled(BODY))
                            .child(format!("{harness} · {}", s.session.title)),
                    ),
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
                        div()
                            .id(id(format!("attention-reply-{attention_id}")))
                            .max_h(scaled(REPLY_MAX))
                            .overflow_y_scroll()
                            .child(prose(format!("attention-reply-text-{attention_id}"), reply.into(), p)),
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
        let answer = match form::answer(self, &key, info.project_id.as_str(), cx) {
            Some(form) if !disconnected => form,
            None if !disconnected && form::loading(self, &key) => div()
                .text_size(scaled(META))
                .text_color(color(p.dim))
                .child("Loading the form…")
                .into_any_element(),
            _ => h_flex()
                .gap(scaled(INLINE_GAP))
                .items_center()
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .text_size(scaled(BODY))
                        .text_color(color(p.muted))
                        .child(without_form),
                )
                .into_any_element(),
        };
        let refusal = self.refusals.get(&key).map(|why| {
            div()
                .id(id(format!("refusal-{attention_id}")))
                .text_size(scaled(META + 1.))
                .text_color(color(p.issue_blocked))
                .child(format!("vibest refused: {why}"))
                .test_support()
        });
        // "Open session" sits with the session that asks, or with the answer when there is none.
        let (open_by_asker, open_by_answer) = match has_asker {
            true => (open, None),
            false => (None, open),
        };
        let asked = asked.map(|asked| match open_by_asker {
            Some(open) => asked.child(h_flex().justify_end().child(open)),
            None => asked,
        });
        v_flex()
            .flex_1()
            .min_w_0()
            .p(scaled(CARD_INSET_X * 2.))
            .gap(scaled(SECTION_GAP * 2.))
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(color(p.border))
            .bg(color(p.selected))
            .child(
                v_flex()
                    .gap(scaled(INLINE_GAP))
                    .child(
                        h_flex()
                            .gap(scaled(INLINE_GAP))
                            .items_center()
                            .text_size(scaled(META + 1.))
                            .text_color(color(p.dim))
                            .child(tile(&group.label, store.favicon(group), 22.))
                            .child(format!("{} · {machine} · {age}", group.label)),
                    )
                    .child(
                        div()
                            .text_size(scaled(BODY + 1.))
                            .text_color(color(if disconnected { p.dim } else { p.foreground }))
                            .child(info.summary.to_string()),
                    ),
            )
            .when_some(issue, |el, issue| {
                el.child(part("Issue", div().text_size(scaled(BODY)).child(issue), p))
            })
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
            .children(refusal)
            .into_any_element()
    }
}

impl Render for Attention {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let chosen = self.chosen(cx).map(|chosen| {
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
        let body = match &chosen {
            None => quiet("Nothing needs you right now.", p),
            Some(selected) => {
                let sections = ask_sections(&open);
                let list: Vec<AnyElement> = sections
                    .iter()
                    .map(|section| {
                        let rows: Vec<AnyElement> = section
                            .asks
                            .iter()
                            .map(|ask| self.list_row(ask, selected, cx))
                            .collect();
                        v_flex()
                            .gap(scaled(2.))
                            .child(
                                h_flex()
                                    .gap(scaled(INLINE_GAP))
                                    .items_center()
                                    .px(scaled(4.))
                                    .pb(scaled(4.))
                                    .child(tile(&section.group.label, store.favicon(section.group), 22.))
                                    .child(
                                        div()
                                            .flex_1()
                                            .min_w_0()
                                            .truncate()
                                            .text_size(scaled(SECTION + 1.))
                                            .text_color(color(p.muted))
                                            .child(section.group.label.clone()),
                                    )
                                    .child(
                                        div()
                                            .text_size(scaled(META))
                                            .text_color(color(p.dim))
                                            .child(section.asks.len().to_string()),
                                    ),
                            )
                            .children(rows)
                            .into_any_element()
                    })
                    .collect();
                let item = open
                    .iter()
                    .find(|a| ask_key(a.ask.environment_id, a.ask.info) == *selected);
                h_flex()
                    .flex_1()
                    .min_h_0()
                    .items_start()
                    .gap(scaled(SECTION_GAP * 2.))
                    .child(
                        v_flex()
                            .id("attention-list")
                            .w(scaled(LIST_WIDTH))
                            .flex_none()
                            .h_full()
                            .overflow_y_scroll()
                            .pb(scaled(PAGE_X))
                            .gap(scaled(SECTION_GAP))
                            .children(list),
                    )
                    .child(
                        v_flex()
                            .id("attention-detail")
                            .flex_1()
                            .min_w_0()
                            .h_full()
                            .overflow_y_scroll()
                            .pb(scaled(PAGE_X))
                            .children(item.map(|item| self.detail(item, cx))),
                    )
                    .into_any_element()
            }
        };
        page(
            &self.store,
            "Attention",
            "Decisions, reviews and blockers your agents are waiting on, in every project.",
            body,
            cx,
        )
    }
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn part(label: &'static str, body: impl IntoElement, p: &Palette) -> Div {
    v_flex()
        .gap(scaled(INLINE_GAP))
        .child(
            div()
                .text_size(scaled(META))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(color(p.dim))
                .child(label),
        )
        .child(body)
}

fn prose(name: String, text: String, p: &Palette) -> Div {
    div()
        .text_size(scaled(BODY))
        .text_color(color(p.foreground))
        .child(TextView::markdown(id(name), text).selectable(true))
}
