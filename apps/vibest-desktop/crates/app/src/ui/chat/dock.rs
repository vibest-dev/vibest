//! What floats at the end of a conversation: what stands in the way of a message, the agent's task list, the messages
//! that wait, and the field the person writes in.

use std::collections::HashMap;
use std::time::Duration;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::{Escape, InputEvent, MoveDown, MoveUp, Textarea, TextareaState};
use gpui_kit::component::{Disableable as _, Sizable as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Div, Empty, Entity, EventEmitter, FontWeight, InteractiveElement,
    IntoElement, ModifiersChangedEvent, ParentElement, Render, StatefulInteractiveElement, Styled, Task, Window, div,
};
use vibest_api::types::SessionState;
use vibest_state::chat::{ChatTask, Sender, TaskState, Waiting};
use vibest_state::model::{Session, environment_down};
use vibest_state::project_tabs::session_tab_key;

use super::line::TEXT_LINE;
use super::step::{task, tasks_done};
use crate::conversation::Conversation;
use crate::glass;
use crate::store::Store;
use crate::style::{
    BODY, CARD_INSET_X, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, RADIUS, RADIUS_SMALL,
    palette, scaled,
};
use crate::ui::parts::{color, harness_label, harness_tile, icon, icon_button, id};

const MAX_ROWS: usize = 10;
const WAITING_ROW: f32 = 30.;
/// More waiting messages than these are shown when the person asks.
const WAITING_SHOWN: usize = 3;
const HARNESS_TILE: f32 = 16.;
/// The drafts kept in state.json, by the key of the session's tab.
const DRAFTS: &str = "chatDrafts";
/// How long after the last letter a draft is kept.
const DRAFT_PAUSE: Duration = Duration::from_millis(500);

pub struct Dock {
    store: Entity<Store>,
    /// The key of its session's tab.
    key: String,
    conversation: Entity<Conversation>,
    field: Entity<TextareaState>,
    /// The waiting message that is being changed, and its text.
    changing: Option<(String, Entity<TextareaState>)>,
    /// Which of the person's earlier messages the field shows, from the last one.
    earlier: Option<usize>,
    /// Cmd is held: Enter gives the message to the agent at once.
    at_once: bool,
    all_waiting: bool,
    tasks_open: bool,
    keeping: Option<Task<()>>,
}

/// The person sent a message.
pub struct Sent;

impl EventEmitter<Sent> for Dock {}

/// What a drag on a waiting message carries: its id.
struct DraggedWaiting(String);

impl Dock {
    pub fn new(
        store: Entity<Store>,
        key: String,
        conversation: Entity<Conversation>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let draft = drafts(store.read(cx)).remove(&key).unwrap_or_default();
        let field = text_field("Ask, or describe a task", draft, window, cx);
        cx.subscribe_in(&field, window, |this, _, event: &InputEvent, window, cx| match event {
            InputEvent::PressEnter {
                shift: false,
                secondary,
            } => this.send(*secondary, window, cx),
            InputEvent::Change => this.keep_draft(cx),
            _ => {}
        })
        .detach();
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        cx.observe(&conversation, |_, _, cx| cx.notify()).detach();
        Self {
            store,
            key,
            conversation,
            field,
            changing: None,
            earlier: None,
            at_once: false,
            all_waiting: false,
            tasks_open: false,
            keeping: None,
        }
    }

    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        self.field.update(cx, |field, cx| field.focus(window, cx));
    }

    fn session<'a>(&self, store: &'a Store) -> Option<&'a Session> {
        let mut sessions = store.snapshot().state.sessions.iter();
        sessions.find(|session| session_tab_key(session.environment_id(), session.id()) == self.key)
    }

    /// Why nothing can be sent now: the session's machine is away.
    fn away(&self, cx: &App) -> Option<String> {
        let store = self.store.read(cx);
        environment_down(&store.snapshot().state, self.session(store)?.environment_id())
    }

    fn send(&mut self, at_once: bool, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.field.read(cx).value();
        let typed = typed.trim();
        if typed.is_empty() || self.away(cx).is_some() {
            return;
        }
        self.conversation
            .update(cx, |conversation, cx| conversation.send(typed.into(), at_once, cx));
        self.earlier = None;
        self.put(String::new(), window, cx);
        self.save_draft(cx);
        cx.emit(Sent);
    }

    fn put(&self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        self.field.update(cx, |field, cx| fill(field, text, window, cx));
        cx.notify();
    }

    fn stop(&self, cx: &mut Context<Self>) {
        self.conversation.update(cx, Conversation::stop);
    }

    fn keep_draft(&mut self, cx: &mut Context<Self>) {
        cx.notify();
        self.keeping = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(DRAFT_PAUSE).await;
            let _ = this.update(cx, |this, cx| this.save_draft(cx));
        }));
    }

    fn save_draft(&mut self, cx: &mut Context<Self>) {
        self.keeping = None;
        let draft = self.field.read(cx).value().to_string();
        let mut drafts = drafts(self.store.read(cx));
        match draft.trim().is_empty() {
            true => drafts.remove(&self.key),
            false => drafts.insert(self.key.clone(), draft),
        };
        self.store.update(cx, |store, cx| store.keep(DRAFTS, drafts, cx));
    }

    /// Shows the message sent before the one in the field, or after it. A text of the person's own is left alone.
    fn look_back(&mut self, back: bool, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.field.read(cx).value();
        let chat = self.conversation.read(cx).chat();
        let sent = |at: usize| chat.sent().nth(at).map(|text| text.to_string());
        let shown = self.earlier.and_then(sent).unwrap_or_default();
        let to = match (self.earlier, back) {
            (None, true) => Some(0),
            (Some(at), true) => Some(at + 1),
            (Some(at), false) => at.checked_sub(1),
            (None, false) => return,
        };
        let text = to.and_then(sent);
        if typed != shown {
            return;
        }
        cx.stop_propagation();
        if back && text.is_none() {
            return;
        }
        self.earlier = to;
        self.put(text.unwrap_or_default(), window, cx);
    }

    /// Escape gives up a change of a waiting message, and otherwise stops the agent.
    fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.changing.take().is_some() {
            self.focus(window, cx);
            cx.notify();
        } else if self.conversation.read(cx).chat().working() {
            self.stop(cx);
        } else {
            return;
        }
        cx.stop_propagation();
    }

    fn change(&mut self, waiting: &Waiting, window: &mut Window, cx: &mut Context<Self>) {
        let field = text_field("", waiting.text.clone(), window, cx);
        cx.subscribe_in(&field, window, |this, _, event: &InputEvent, window, cx| {
            if let InputEvent::PressEnter { shift: false, .. } = event {
                this.changed(window, cx);
            }
        })
        .detach();
        field.update(cx, |field, cx| field.focus(window, cx));
        self.changing = Some((waiting.id.clone(), field));
        cx.notify();
    }

    fn changed(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some((id, field)) = self.changing.take() else {
            return;
        };
        let text = field.read(cx).value().trim().to_string();
        self.conversation.update(cx, |conversation, cx| match text.is_empty() {
            true => drop(conversation.take_back(&id, cx)),
            false => conversation.change(&id, text, cx),
        });
        self.focus(window, cx);
        cx.notify();
    }

    /// A floating card of the dock.
    fn card(&self, cx: &App) -> Div {
        let p = palette(cx);
        glass::surface(v_flex(), cx)
            .w_full()
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(color(p.border))
            .shadow_md()
            .occlude()
    }

    /// Why the agent does not read a message now.
    fn note(&self, cx: &App) -> Option<AnyElement> {
        let p = palette(cx);
        let session = self.session(self.store.read(cx))?;
        let says = match self.away(cx) {
            Some(why) => format!("{why}. What you write stays here."),
            None if session.session.state == SessionState::Stopped => {
                "The agent is not running. A message starts it again.".into()
            }
            None => return None,
        };
        let line = div()
            .id("chat-note")
            .px(scaled(CARD_INSET_X))
            .py(scaled(INLINE_GAP))
            .text_color(color(p.muted))
            .child(says)
            .test_support();
        Some(self.card(cx).child(line).into_any_element())
    }

    /// The task list the agent works through: one line that opens.
    fn tasks(&self, tasks: &[ChatTask], cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let doing = tasks.iter().find(|task| task.state == TaskState::Doing);
        let chevron = if self.tasks_open {
            "chevron-down"
        } else {
            "chevron-right"
        };
        let head = h_flex()
            .id("chat-tasks")
            .w_full()
            .h(scaled(WAITING_ROW))
            .px(scaled(CARD_INSET_X))
            .gap(scaled(INLINE_GAP))
            .cursor_pointer()
            .on_click(cx.listener(|this, _, _, cx| {
                this.tasks_open = !this.tasks_open;
                cx.notify();
            }))
            .child(icon("mods/chat/list-checks.svg", INLINE_ICON).text_color(color(p.muted)))
            .child(
                div()
                    .flex_none()
                    .font_weight(FontWeight::MEDIUM)
                    .child(tasks_done(tasks)),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(color(p.muted))
                    .children(doing.map(|task| task.text.clone())),
            )
            .child(icon(chevron, INLINE_ICON).text_color(color(p.dim)))
            .test_support();
        let list = self.tasks_open.then(|| {
            v_flex()
                .px(scaled(CARD_INSET_X))
                .pb(scaled(INLINE_GAP))
                .children(tasks.iter().map(|one| task(one, p)))
        });
        self.card(cx).child(head).children(list).into_any_element()
    }

    fn queue(&self, waiting: &[Waiting], cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let shown = if self.all_waiting { waiting.len() } else { WAITING_SHOWN };
        let hidden = waiting.len().saturating_sub(shown);
        let more = (hidden > 0).then(|| {
            div()
                .id("chat-all-waiting")
                .px(scaled(CONTROL_INSET_X))
                .py(scaled(INLINE_GAP_TIGHT))
                .text_size(scaled(META))
                .text_color(color(p.muted))
                .cursor_pointer()
                .on_click(cx.listener(|this, _, _, cx| {
                    this.all_waiting = true;
                    cx.notify();
                }))
                .child(format!("and {hidden} more"))
                .test_support()
        });
        let rows = waiting.iter().take(shown).enumerate();
        self.card(cx)
            .p(scaled(INLINE_GAP_TIGHT))
            .children(rows.map(|(at, waiting)| self.waiting(at, waiting, cx)))
            .children(more)
            .into_any_element()
    }

    fn waiting(&self, at: usize, waiting: &Waiting, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let name = &waiting.id;
        let row = h_flex()
            .id(id(format!("waiting-{name}")))
            .w_full()
            .min_h(scaled(WAITING_ROW))
            .px(scaled(CONTROL_INSET_X))
            .gap(scaled(INLINE_GAP))
            .rounded(scaled(RADIUS_SMALL));
        if let Some((_, field)) = self.changing.as_ref().filter(|(id, _)| id == name) {
            return row
                .child(plain_field(field, "Waiting message"))
                .test_support()
                .into_any_element();
        }
        let button = |does: &str, glyph: &str, label: &str| {
            icon_button(format!("waiting-{does}-{name}"), glyph, label, false, cx)
        };
        let act = |does: fn(&mut Conversation, &str, &mut Context<Conversation>)| {
            let (conversation, id) = (self.conversation.clone(), name.clone());
            move |_: &gpui_kit::ClickEvent, _: &mut Window, cx: &mut App| {
                conversation.update(cx, |conversation, cx| does(conversation, &id, cx));
            }
        };
        let from = match &waiting.from {
            Sender::Person => None,
            Sender::Session { harness, title, .. } => {
                let tile = harness_tile(harness, HARNESS_TILE, None, color(p.background)).into_any_element();
                Some((Some(tile), title))
            }
            Sender::System { name } => Some((None, name)),
        };
        let from = from.map(|(tile, title)| {
            h_flex()
                .flex_none()
                .gap(scaled(INLINE_GAP_TIGHT))
                .text_color(color(p.muted))
                .children(tile)
                .child(format!("{title}:"))
        });
        let (changed, dragged, hover) = (waiting.clone(), name.clone(), color(p.hover));
        row.on_drag(DraggedWaiting(dragged), |_, _, _, cx| cx.new(|_| Empty))
            .drag_over::<DraggedWaiting>(move |s, _, _, _| s.bg(hover))
            .on_drop(cx.listener(move |this, dragged: &DraggedWaiting, _, cx| {
                this.conversation
                    .update(cx, |conversation, cx| conversation.move_to(&dragged.0, at, cx));
            }))
            .children(from)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .child(waiting.text.lines().next().unwrap_or_default().to_string()),
            )
            .child(
                button("send", "mods/vibest-start/arrow-up.svg", "Send now")
                    .on_click(act(Conversation::send_now))
                    .test_support(),
            )
            .child(
                button("change", "square-pen", "Change")
                    .on_click(cx.listener(move |this, _, window, cx| this.change(&changed, window, cx)))
                    .test_support(),
            )
            .child(
                button("back", "x", "Take back")
                    .on_click(act(|conversation, id, cx| drop(conversation.take_back(id, cx))))
                    .test_support(),
            )
            .child(
                icon("mods/chat/grip-vertical.svg", INLINE_ICON)
                    .cursor_grab()
                    .text_color(color(p.dim)),
            )
            .test_support()
            .into_any_element()
    }

    /// Sends, and while the agent works says how, or stops it when there is nothing to send.
    fn button(&self, cx: &Context<Self>) -> Button {
        let working = self.conversation.read(cx).chat().working();
        let empty = self.field.read(cx).value().trim().is_empty();
        let button = Button::new("chat-send").primary().small();
        if working && empty {
            return button
                .icon(icon("square", INLINE_ICON))
                .tooltip("Stop")
                .on_click(cx.listener(|this, _, _, cx| this.stop(cx)));
        }
        let label = match (working, self.at_once) {
            (false, _) => "Send",
            (true, false) => "Queue",
            (true, true) => "Steer",
        };
        button
            .icon(icon("mods/vibest-start/arrow-up.svg", INLINE_ICON))
            .label(label)
            .disabled(empty || self.away(cx).is_some())
            .on_click(cx.listener(|this, _, window, cx| this.send(this.at_once, window, cx)))
    }

    fn field(&self, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let session = self.session(self.store.read(cx));
        let agent = session.map(|session| {
            let harness = session.session.harness.as_str();
            let model = session.session.model.as_ref().map(|model| model.to_string());
            h_flex()
                .min_w_0()
                .gap(scaled(INLINE_GAP_TIGHT + 2.))
                .text_size(scaled(META))
                .text_color(color(p.muted))
                .child(harness_tile(harness, HARNESS_TILE, None, color(p.background)))
                .child(model.unwrap_or_else(|| harness_label(harness).into()))
        });
        self.card(cx)
            .px(scaled(CARD_INSET_X))
            .py(scaled(INLINE_GAP))
            .gap(scaled(INLINE_GAP))
            .child(plain_field(&self.field, "Message"))
            .child(
                h_flex()
                    .justify_between()
                    .child(div().children(agent))
                    .child(self.button(cx)),
            )
            .into_any_element()
    }
}

impl Render for Dock {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let chat = self.conversation.read(cx).chat();
        let tasks = chat.tasks().filter(|tasks| !tasks.is_empty());
        v_flex()
            .w_full()
            .gap(scaled(INLINE_GAP_TIGHT + 2.))
            .text_size(scaled(BODY))
            .capture_action(cx.listener(|this, _: &MoveUp, window, cx| this.look_back(true, window, cx)))
            .capture_action(cx.listener(|this, _: &MoveDown, window, cx| this.look_back(false, window, cx)))
            .capture_action(cx.listener(|this, _: &Escape, window, cx| this.escape(window, cx)))
            .on_modifiers_changed(cx.listener(|this, event: &ModifiersChangedEvent, _, cx| {
                this.at_once = event.modifiers.secondary(cx);
                cx.notify();
            }))
            .children(self.note(cx))
            .children(tasks.map(|tasks| self.tasks(tasks, cx)))
            .when(!chat.waiting.is_empty(), |el| el.child(self.queue(&chat.waiting, cx)))
            .child(self.field(cx))
    }
}

fn drafts(store: &Store) -> HashMap<String, String> {
    store.kept(DRAFTS).unwrap_or_default()
}

/// A field that grows with its text and sends on Enter.
fn text_field(
    placeholder: &'static str,
    text: String,
    window: &mut Window,
    cx: &mut Context<Dock>,
) -> Entity<TextareaState> {
    let field = cx.new(|cx| {
        TextareaState::new(window, cx)
            .placeholder(placeholder)
            .auto_grow(1, MAX_ROWS)
            .submit_on_enter(true)
    });
    field.update(cx, |field, cx| fill(field, text, window, cx));
    field
}

/// Puts a text in a field, with the cursor at its end.
fn fill(field: &mut TextareaState, text: String, window: &mut Window, cx: &mut Context<TextareaState>) {
    field.set_value("", window, cx);
    field.insert(text, window, cx);
}

fn plain_field(field: &Entity<TextareaState>, label: &'static str) -> Textarea {
    Textarea::new(field)
        .appearance(false)
        .bordered(false)
        .aria_label(label)
        .w_full()
        .min_w_0()
        .text_size(scaled(BODY))
        .line_height(scaled(TEXT_LINE))
}
