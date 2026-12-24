//! What floats at the end of a conversation: what stands in the way of a message, what the agent asks, its task list,
//! the messages that wait, and the field the person writes in.

use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::{Escape, IndentInline, InputEvent, MoveDown, MoveUp, Textarea, TextareaState};
use gpui_kit::component::menu::{DropdownMenu as _, PopupMenuItem};
use gpui_kit::component::{Disableable as _, Sizable as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, ClipboardEntry, ClipboardItem, Context, Div, Entity, EventEmitter,
    Focusable as _, FontWeight, Image, InteractiveElement, IntoElement, KeyDownEvent, ModifiersChangedEvent,
    ParentElement, PathPromptOptions, Render, StatefulInteractiveElement, Styled, Task, Window, div,
};
use vibest_api::Error;
use vibest_api::types::{
    SessionChatAskedStatus, SessionChatCommand, SessionChatControl, SessionSendInputFilesItem, SessionState,
};
use vibest_state::chat::{ChatTask, Sender, TaskState, Waiting};
use vibest_state::controls::{Entered, Setting, entered, note, said, settings, used};
use vibest_state::model::{AgentStatus, Session, environment_down, shown_status};
use vibest_state::project_tabs::session_tab_key;

use super::line::TEXT_LINE;
use super::request::RequestCard;
use super::step::{task, tasks_done};
use crate::conversation::{Conversation, Draft};
use crate::glass;
use crate::store::Store;
use crate::style::{
    BODY, CARD_INSET_X, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, RADIUS, palette, scaled,
};
use crate::ui::parts::{Chevron, color, harness_label, harness_tile, icon, icon_button, id};

const MAX_ROWS: usize = 10;
const WAITING_ROW: f32 = 30.;
/// More waiting messages than these are shown when the person asks.
const WAITING_SHOWN: usize = 3;
const HARNESS_TILE: f32 = 16.;
/// The commands of the chat offered at once.
const MAX_COMMANDS: usize = 8;
/// The drafts kept in state.json, by the key of the session's tab.
const DRAFTS: &str = "chatDrafts";
/// How long the button says that the agent was stopped.
const STOPPED_SHOWN: Duration = Duration::from_secs(2);
/// How long after the last letter a draft is kept.
const DRAFT_PAUSE: Duration = Duration::from_millis(500);

pub struct Dock {
    store: Entity<Store>,
    /// The key of its session's tab.
    key: String,
    conversation: Entity<Conversation>,
    field: Entity<TextareaState>,
    /// Which of the person's earlier messages the field shows, from the last one.
    earlier: Option<usize>,
    /// Cmd is held: Enter gives the message to the agent at once.
    at_once: bool,
    all_waiting: bool,
    tasks_open: bool,
    keeping: Option<Task<()>>,
    /// The button says that the agent was stopped.
    stopped: Option<Task<()>>,
    /// The first of what the agent asks.
    request: Option<Entity<RequestCard>>,
    /// The files and pictures that go with the message.
    // ponytail: a draft keeps only its text over a restart.
    files: Vec<SessionSendInputFilesItem>,
    /// How many pictures were pasted, for their names.
    pasted: usize,
    /// Why what is written was not sent, or a change not asked.
    problem: Option<String>,
    /// The changes whose end the person has seen: they are said no more.
    seen: Vec<String>,
    /// The commands the person wrote, by the id of their change, to come back to the field when they fail.
    typed: Vec<(String, String)>,
}

/// The person sent a message.
pub struct Sent;

impl EventEmitter<Sent> for Dock {}

impl Dock {
    pub fn new(
        store: Entity<Store>,
        key: String,
        conversation: Entity<Conversation>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let draft = drafts(store.read(cx)).remove(&key).unwrap_or_default();
        let field = cx.new(|cx| {
            let mut field = TextareaState::new(window, cx)
                .placeholder("Ask, or describe a task")
                .auto_grow(1, MAX_ROWS)
                .submit_on_enter(true);
            fill(&mut field, draft, window, cx);
            field
        });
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
        cx.observe_in(&conversation, window, |this, _, window, cx| {
            this.follow_request(window, cx);
            this.put_back_failed(window, cx);
        })
        .detach();
        let mut dock = Self {
            store,
            key,
            conversation,
            field,
            earlier: None,
            at_once: false,
            all_waiting: false,
            tasks_open: false,
            keeping: None,
            stopped: None,
            request: None,
            files: vec![],
            pasted: 0,
            problem: None,
            seen: vec![],
            typed: vec![],
        };
        dock.follow_request(window, cx);
        dock
    }

    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        self.field.update(cx, |field, cx| field.focus(window, cx));
    }

    /// Whether the person is in what the agent asks.
    fn answering(&self, window: &Window, cx: &App) -> bool {
        self.request
            .as_ref()
            .is_some_and(|card| card.read(cx).has_focus(window, cx))
    }

    /// Shows the first of what the agent asks. It never takes the keyboard, so that a yes is always meant; once it is
    /// answered the keyboard is back in the field.
    fn follow_request(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        cx.notify();
        let first = self.conversation.read(cx).requests().first().cloned();
        let shown = self.request.as_ref().map(|card| card.read(cx).id().to_string());
        if shown.as_deref() == first.as_ref().map(|request| request.request_id.as_str()) {
            return;
        }
        let answered = self.answering(window, cx);
        let conversation = self.conversation.clone();
        self.request = first.map(|request| cx.new(|cx| RequestCard::new(conversation, request, window, cx)));
        if answered {
            self.focus(window, cx);
        }
    }

    /// Tab in the field goes to what the agent asks.
    fn go_to_request(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let writing = self.field.focus_handle(cx).is_focused(window);
        let Some(card) = self.request.clone().filter(|_| writing) else {
            return;
        };
        cx.stop_propagation();
        card.update(cx, |card, cx| card.focus(window, cx));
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

    /// Whether there is nothing to send.
    fn empty(&self, cx: &App) -> bool {
        self.field.read(cx).value().trim().is_empty() && self.files.is_empty()
    }

    /// Sends what is written and attached; what vibestd does not take comes back to the field.
    /// A command the chat finishes is a change of the agent; one it cannot finish is not sent, and says why.
    fn send(&mut self, at_once: bool, window: &mut Window, cx: &mut Context<Self>) {
        if self.empty(cx) || self.away(cx).is_some() {
            return;
        }
        let text = self.field.read(cx).value().trim().to_string();
        let agent = self.conversation.read(cx).agent();
        let entered = agent.map_or(Entered::Message, |agent| entered(&text, !self.files.is_empty(), agent));
        match entered {
            Entered::Refused(why) => {
                self.problem = Some(why);
                cx.notify();
                return;
            }
            Entered::Control(control) => {
                self.put(String::new(), window, cx);
                self.save_draft(cx);
                self.change(control, text, window, cx);
                return;
            }
            Entered::Message => self.clear(cx),
        }
        let files = std::mem::take(&mut self.files);
        let sending = self.conversation.update(cx, |conversation, cx| {
            conversation.send(text.clone(), files.clone(), at_once, cx)
        });
        self.earlier = None;
        self.put(String::new(), window, cx);
        self.save_draft(cx);
        cx.emit(Sent);
        cx.spawn_in(window, async move |this, cx| {
            if let Err(error) = sending.await {
                let _ = this.update_in(cx, |this, window, cx| this.unsent((text, files), &error, window, cx));
            }
        })
        .detach();
    }

    /// Gives the agent a waiting message at once; one vibestd does not take comes back to the field.
    fn send_now(&mut self, id: &str, window: &mut Window, cx: &mut Context<Self>) {
        let sending = self
            .conversation
            .update(cx, |conversation, cx| conversation.send_now(id, cx));
        cx.spawn_in(window, async move |this, cx| {
            if let Err((draft, error)) = sending.await {
                let _ = this.update_in(cx, |this, window, cx| this.unsent(draft, &error, window, cx));
            }
        })
        .detach();
    }

    /// A message vibestd did not take comes back to the field, which says why.
    fn unsent(&mut self, draft: Draft, error: &Error, window: &mut Window, cx: &mut Context<Self>) {
        self.put_back(draft, window, cx);
        self.problem = Some(format!("Couldn't send: {error}"));
        cx.notify();
    }

    /// Says no more of what was said under the field, except the changes that wait.
    fn clear(&mut self, cx: &mut Context<Self>) {
        self.problem = None;
        let controls = self
            .conversation
            .read(cx)
            .agent()
            .map(|agent| agent.controls.as_slice());
        let ended = controls.into_iter().flatten();
        let ended = ended.filter(|asked| !matches!(asked.status, SessionChatAskedStatus::Waiting));
        self.seen = ended.map(|asked| asked.control_id.clone()).collect();
        cx.notify();
    }

    /// Asks the agent for a change. A command the person wrote comes back to the field when it is not taken.
    fn change(&mut self, control: SessionChatControl, typed: String, window: &mut Window, cx: &mut Context<Self>) {
        self.clear(cx);
        let asking = self
            .conversation
            .update(cx, |conversation, cx| conversation.control(control, cx));
        cx.spawn_in(window, async move |this, cx| {
            let asked = asking.await;
            let _ = this.update_in(cx, |this, window, cx| match asked {
                Ok(asked) if !typed.is_empty() => this.typed.push((asked.control_id, typed)),
                Ok(_) => {}
                Err(error) => {
                    if !typed.is_empty() {
                        this.put_back((typed, vec![]), window, cx);
                    }
                    this.problem = Some(format!("Couldn't change the agent: {error}"));
                    cx.notify();
                }
            });
        })
        .detach();
    }

    /// A command the person wrote that the agent did not take comes back to the field.
    fn put_back_failed(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(agent) = self.conversation.read(cx).agent() else {
            return;
        };
        let failed = |id: &str| {
            let asked = agent.controls.iter().find(|asked| asked.control_id == id);
            asked.is_some_and(|asked| matches!(asked.status, SessionChatAskedStatus::Failed))
        };
        let (failed, typed): (Vec<_>, Vec<_>) = std::mem::take(&mut self.typed)
            .into_iter()
            .partition(|(id, _)| failed(id));
        self.typed = typed;
        if !failed.is_empty() {
            let texts: Vec<String> = failed.into_iter().map(|(_, text)| text).collect();
            self.put_back((texts.join("\n\n"), vec![]), window, cx);
        }
    }

    /// Writes a command of the chat in the field, in place of the start of its name.
    fn choose(&mut self, name: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.put(format!("/{name} "), window, cx);
        self.focus(window, cx);
    }

    /// Puts a message back into the field, in front of what is written there.
    fn put_back(&mut self, (text, files): Draft, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.field.read(cx).value().to_string();
        let texts = [text, typed].into_iter().filter(|text| !text.trim().is_empty());
        self.files.splice(0..0, files);
        self.put(texts.collect::<Vec<_>>().join("\n\n"), window, cx);
        self.save_draft(cx);
        self.focus(window, cx);
    }

    /// Asks for files to go with the message.
    fn pick_files(&mut self, cx: &mut Context<Self>) {
        let picked = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: None,
        });
        cx.spawn(async move |this, cx| {
            let Ok(Ok(Some(paths))) = picked.await else { return };
            let _ = this.update(cx, |this, cx| this.attach(paths, cx));
        })
        .detach();
    }

    /// Attaches files that were picked, dropped or pasted.
    pub fn attach(&mut self, paths: Vec<PathBuf>, cx: &mut Context<Self>) {
        let reading = cx.background_spawn(async move {
            let files = paths.into_iter().filter_map(|path| {
                let name = path.file_name()?.to_string_lossy().into_owned();
                let content = BASE64.encode(std::fs::read(&path).ok()?);
                Some(SessionSendInputFilesItem { content, name })
            });
            files.collect::<Vec<_>>()
        });
        cx.spawn(async move |this, cx| {
            let files = reading.await;
            let _ = this.update(cx, |this, cx| {
                this.files.extend(files);
                cx.notify();
            });
        })
        .detach();
    }

    fn attach_picture(&mut self, picture: &Image, cx: &mut Context<Self>) {
        self.pasted += 1;
        let name = format!("pasted-{}.{}", self.pasted, picture.format().extension());
        let content = BASE64.encode(picture.bytes());
        self.files.push(SessionSendInputFilesItem { content, name });
        cx.notify();
    }

    /// A pasted picture or copied files go with the message; a text is written.
    fn paste(&mut self, item: &ClipboardItem, cx: &mut Context<Self>) -> bool {
        let mut taken = false;
        for entry in item.entries() {
            match entry {
                ClipboardEntry::Image(picture) => self.attach_picture(picture, cx),
                ClipboardEntry::ExternalPaths(paths) => self.attach(paths.paths().to_vec(), cx),
                _ => continue,
            }
            taken = true;
        }
        taken
    }

    fn put(&self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        self.field.update(cx, |field, cx| fill(field, text, window, cx));
        cx.notify();
    }

    /// Stops the agent. The button says so for a moment, so that a press by mistake is seen.
    fn stop(&mut self, cx: &mut Context<Self>) {
        self.conversation.update(cx, Conversation::stop);
        self.stopped = Some(cx.spawn(async move |this, cx| {
            cx.background_executor().timer(STOPPED_SHOWN).await;
            let _ = this.update(cx, |this, cx| {
                this.stopped = None;
                cx.notify();
            });
        }));
        cx.notify();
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
        if !self.field.focus_handle(cx).is_focused(window) {
            return;
        }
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

    /// Escape goes from what the agent asks back to the field, closes the task list, and otherwise stops the agent while
    /// the field has the keyboard.
    fn escape(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let writing = self.field.focus_handle(cx).is_focused(window);
        if self.answering(window, cx) {
            self.focus(window, cx);
        } else if self.tasks_open {
            self.tasks_open = false;
            cx.notify();
        } else if writing && self.conversation.read(cx).chat().working() {
            self.stop(cx);
        } else {
            return;
        }
        cx.stop_propagation();
    }

    /// Takes a waiting message back into the field, in front of what is written there.
    fn take_back(&mut self, id: &str, window: &mut Window, cx: &mut Context<Self>) {
        let taking = self
            .conversation
            .update(cx, |conversation, cx| conversation.take_back(id, cx));
        cx.spawn_in(window, async move |this, cx| {
            let Ok(taken) = taking.await else { return };
            let _ = this.update_in(cx, |this, window, cx| this.put_back(taken, window, cx));
        })
        .detach();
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

    /// Why the agent does not read a message now, or that it asks something only its terminal can answer.
    fn note(&self, cx: &Context<Self>) -> Option<AnyElement> {
        let p = palette(cx);
        let session = self.session(self.store.read(cx))?;
        let asks = self.conversation.read(cx).requests().is_empty() && shown_status(session) == AgentStatus::Blocked;
        let says = match self.away(cx) {
            Some(why) => format!("{why}. What you write stays here."),
            None if session.session.state == SessionState::Stopped => {
                "The agent is not running. A message starts it again.".into()
            }
            None if asks => "The agent asks something in its terminal.".into(),
            None => return None,
        };
        let terminal = asks.then(|| {
            Button::new("chat-show-terminal")
                .small()
                .ghost()
                .label("Show the terminal")
                .on_click(cx.listener(|this, _, _, cx| this.store.update(cx, Store::toggle_chat)))
        });
        let line = h_flex()
            .id("chat-note")
            .px(scaled(CARD_INSET_X))
            .py(scaled(INLINE_GAP))
            .gap(scaled(INLINE_GAP))
            .justify_between()
            .text_color(color(p.muted))
            .child(says)
            .children(terminal)
            .test_support();
        Some(self.card(cx).child(line).into_any_element())
    }

    /// The task list the agent works through: one line that opens.
    fn tasks(&self, tasks: &[ChatTask], cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let doing = tasks.iter().find(|task| task.state == TaskState::Doing);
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
            .child(Chevron { open: self.tasks_open })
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
        let rows = waiting.iter().take(shown);
        self.card(cx)
            .p(scaled(INLINE_GAP_TIGHT))
            .children(rows.map(|waiting| self.waiting(waiting, cx)))
            .children(more)
            .into_any_element()
    }

    fn waiting(&self, waiting: &Waiting, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let name = &waiting.id;
        let button = |does: &str, glyph: &str, label: &str| {
            icon_button(format!("waiting-{does}-{name}"), glyph, label, false, cx)
        };
        let from = match &waiting.from {
            Sender::Person => None,
            Sender::Session {
                environment_id,
                session_id,
                title,
            } => {
                let mut sessions = self.store.read(cx).snapshot().state.sessions.iter();
                let session = sessions.find(|session| session.is(environment_id, session_id));
                let harness = session.map_or("", |session| session.session.harness.as_str());
                let tile = harness_tile(harness, HARNESS_TILE, None, color(p.background)).into_any_element();
                Some((Some(tile), title))
            }
            Sender::System { name } => Some((None, name)),
        };
        let own = from.is_none();
        let from = from.map(|(tile, title)| {
            h_flex()
                .flex_none()
                .gap(scaled(INLINE_GAP_TIGHT))
                .text_color(color(p.muted))
                .children(tile)
                .child(format!("{title}:"))
        });
        let (sent, taken) = (name.clone(), name.clone());
        h_flex()
            .id(id(format!("waiting-{name}")))
            .w_full()
            .min_h(scaled(WAITING_ROW))
            .px(scaled(CONTROL_INSET_X))
            .gap(scaled(INLINE_GAP))
            .children(from)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .child(waiting.text.lines().next().unwrap_or_default().to_string()),
            )
            .when(own, |el| {
                let now = button("send", "mods/vibest-start/arrow-up.svg", "Send now");
                let back = button("back", "square-pen", "Take back and change");
                el.child(
                    now.on_click(cx.listener(move |this, _, window, cx| this.send_now(&sent, window, cx)))
                        .test_support(),
                )
                .child(
                    back.on_click(cx.listener(move |this, _, window, cx| this.take_back(&taken, window, cx)))
                        .test_support(),
                )
            })
            .test_support()
            .into_any_element()
    }

    /// Sends, and while the agent works says how, or stops it when there is nothing to send.
    fn button(&self, cx: &Context<Self>) -> Button {
        let working = self.conversation.read(cx).chat().working();
        let empty = self.empty(cx);
        let button = Button::new("chat-send").primary().small();
        if self.stopped.is_some() && empty {
            return button.label("Stopped").disabled(true);
        }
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
        let settings = self.settings(cx);
        let agent = session.map(|session| {
            let harness = session.session.harness.as_str();
            let model = session.session.model.as_ref().map(|model| model.to_string());
            h_flex()
                .min_w_0()
                .gap(scaled(INLINE_GAP_TIGHT + 2.))
                .text_size(scaled(META))
                .text_color(color(p.muted))
                .child(harness_tile(harness, HARNESS_TILE, None, color(p.background)))
                .when(settings.is_empty(), |el| {
                    el.child(model.unwrap_or_else(|| harness_label(harness).into()))
                })
                .children(settings)
        });
        let conversation = self.conversation.read(cx);
        let used = conversation.agent().and_then(used).map(|used| {
            div()
                .id("chat-context")
                .text_size(scaled(META))
                .text_color(color(p.dim))
                .child(used)
                .test_support()
        });
        let files = self.files.iter().enumerate();
        let files = (!self.files.is_empty()).then(|| {
            h_flex()
                .flex_wrap()
                .gap(scaled(INLINE_GAP_TIGHT))
                .children(files.map(|(at, file)| self.attachment(at, &file.name, cx)))
        });
        let dock = cx.entity().downgrade();
        let add = icon_button("chat-attach", "plus", "Add files", false, cx)
            .on_click(cx.listener(|this, _, _, cx| this.pick_files(cx)));
        self.card(cx)
            .px(scaled(CARD_INSET_X))
            .py(scaled(INLINE_GAP))
            .gap(scaled(INLINE_GAP))
            .children(files)
            .child(
                Textarea::new(&self.field)
                    .on_paste(move |item, _, cx| dock.update(cx, |dock, cx| dock.paste(item, cx)).unwrap_or(false))
                    .appearance(false)
                    .bordered(false)
                    .aria_label("Message")
                    .w_full()
                    .min_w_0()
                    .text_size(scaled(BODY))
                    .line_height(scaled(TEXT_LINE)),
            )
            .child(
                h_flex()
                    .justify_between()
                    .child(h_flex().gap(scaled(INLINE_GAP)).child(add).children(agent))
                    .child(h_flex().gap(scaled(INLINE_GAP)).children(used).child(self.button(cx))),
            )
            .into_any_element()
    }

    /// The model and the effort, each a button with a menu of what it can become when it can be changed here.
    fn settings(&self, cx: &Context<Self>) -> Vec<AnyElement> {
        let conversation = self.conversation.read(cx);
        let Some(agent) = conversation.agent() else {
            return vec![];
        };
        let note = note(agent, conversation.harness());
        let settings = settings(agent, conversation.models()).into_iter();
        settings
            .map(|setting| self.setting(setting, note.clone(), cx))
            .collect()
    }

    fn setting(&self, setting: Setting, note: Option<String>, cx: &Context<Self>) -> AnyElement {
        let name = format!("chat-{}", setting.name.to_lowercase());
        let button = Button::new(id(name))
            .ghost()
            .small()
            .label(setting.value)
            .tooltip(setting.name);
        if setting.options.is_empty() {
            return button.into_any_element();
        }
        let (dock, options) = (cx.entity().downgrade(), setting.options);
        button
            .dropdown_menu(move |menu, _, _| {
                let menu = options.iter().fold(menu, |menu, choice| {
                    let (dock, control) = (dock.clone(), choice.control.clone());
                    let item = PopupMenuItem::new(choice.label.clone()).checked(choice.current);
                    menu.item(item.on_click(move |_, window, cx| {
                        let control = control.clone();
                        let _ = dock.update(cx, |dock, cx| dock.change(control, String::new(), window, cx));
                    }))
                });
                match &note {
                    Some(note) => menu.separator().label(note.clone()),
                    None => menu,
                }
            })
            .into_any_element()
    }

    /// What was said of the changes asked, and why something was not sent.
    fn said(&self, cx: &Context<Self>) -> Option<AnyElement> {
        let p = palette(cx);
        let conversation = self.conversation.read(cx);
        let controls = conversation
            .agent()
            .map(|agent| agent.controls.as_slice())
            .unwrap_or_default();
        let unseen = controls.iter().filter(|asked| !self.seen.contains(&asked.control_id));
        let lines: Vec<String> = unseen.filter_map(|asked| said(asked, conversation.models())).collect();
        if self.problem.is_none() && lines.is_empty() {
            return None;
        }
        let problem = self.problem.clone().map(|problem| {
            div()
                .id("chat-problem")
                .text_color(color(p.blocked))
                .child(problem)
                .test_support()
        });
        let lines = lines.into_iter().enumerate();
        let lines = lines.map(|(at, line)| div().id(id(format!("chat-said-{at}"))).child(line).test_support());
        let said = v_flex()
            .px(scaled(CARD_INSET_X))
            .text_size(scaled(META))
            .text_color(color(p.muted));
        Some(said.children(problem).children(lines).into_any_element())
    }

    /// The commands of the chat whose name starts with what is written after a slash. One that works only in the
    /// agent's terminal is not offered; written in full, it says so.
    fn commands(&self, cx: &Context<Self>) -> Option<AnyElement> {
        let p = palette(cx);
        let typed = self.field.read(cx).value();
        let typed = typed
            .strip_prefix('/')
            .filter(|name| !name.contains(char::is_whitespace))?;
        let agent = self.conversation.read(cx).agent()?;
        let offered = agent.commands.iter().filter(|command| command.name.starts_with(typed));
        let offered: Vec<&SessionChatCommand> = offered.take(MAX_COMMANDS).collect();
        let terminal = agent.terminal_commands.iter().any(|name| name == typed);
        if offered.is_empty() && !terminal {
            return None;
        }
        let rows = offered.into_iter().map(|command| {
            let name = command.name.clone();
            h_flex()
                .id(id(format!("command-{name}")))
                .gap(scaled(INLINE_GAP))
                .px(scaled(CONTROL_INSET_X))
                .rounded(scaled(RADIUS))
                .hover(|el| el.bg(color(p.hover)))
                .child(format!("/{name}"))
                .child(
                    div()
                        .min_w_0()
                        .truncate()
                        .text_color(color(p.muted))
                        .child(command.description.clone()),
                )
                .on_click(cx.listener(move |this, _, window, cx| this.choose(&name, window, cx)))
                .test_support()
        });
        let terminal = terminal.then(|| {
            div()
                .id("command-in-terminal")
                .text_color(color(p.muted))
                .child(format!("/{typed} works only in the agent's terminal."))
                .test_support()
        });
        let card = self.card(cx).p(scaled(INLINE_GAP_TIGHT)).text_size(scaled(META));
        Some(card.children(rows).children(terminal).into_any_element())
    }

    /// A file that goes with the message, to take away again.
    fn attachment(&self, at: usize, name: &str, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let remove = icon_button(format!("attachment-remove-{at}"), "x", "Remove", false, cx).on_click(cx.listener(
            move |this, _, _, cx| {
                this.files.remove(at);
                cx.notify();
            },
        ));
        h_flex()
            .id(id(format!("attachment-{at}")))
            .min_w_0()
            .pl(scaled(CONTROL_INSET_X))
            .gap(scaled(INLINE_GAP_TIGHT))
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(color(p.border))
            .text_size(scaled(META))
            .child(icon("file-text", INLINE_ICON).text_color(color(p.muted)))
            .child(div().min_w_0().truncate().child(name.to_string()))
            .child(remove)
            .test_support()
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
            .capture_action(cx.listener(|this, _: &IndentInline, window, cx| this.go_to_request(window, cx)))
            .capture_key_down(cx.listener(|this, event: &KeyDownEvent, window, cx| {
                if event.keystroke.key == "escape" && this.answering(window, cx) {
                    this.escape(window, cx);
                }
            }))
            .on_modifiers_changed(cx.listener(|this, event: &ModifiersChangedEvent, _, cx| {
                this.at_once = event.modifiers.secondary(cx);
                cx.notify();
            }))
            .children(self.note(cx))
            .children(self.request.clone().map(|card| self.card(cx).child(card)))
            .children(tasks.map(|tasks| self.tasks(tasks, cx)))
            .when(!chat.waiting.is_empty(), |el| el.child(self.queue(&chat.waiting, cx)))
            .children(self.commands(cx))
            .children(self.said(cx))
            .child(self.field(cx))
    }
}

fn drafts(store: &Store) -> HashMap<String, String> {
    store.kept(DRAFTS).unwrap_or_default()
}

/// Puts a text in a field, with the cursor at its end.
fn fill(field: &mut TextareaState, text: String, window: &mut Window, cx: &mut Context<TextareaState>) {
    field.set_value("", window, cx);
    field.insert(text, window, cx);
}
