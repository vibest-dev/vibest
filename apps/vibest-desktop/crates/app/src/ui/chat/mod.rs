//! A session's conversation, in the place of its terminal: the lines of its turns over the field that floats at their
//! end. The list builds only the lines on screen; what they are, vibest_state::chat works out for a turn at a time.

mod dock;
mod line;
mod request;
mod step;

use std::cell::Cell;
use std::collections::HashMap;
use std::rc::Rc;
use std::time::Duration;

use gpui_kit::base::{ElementExt as _, TestSupportExt as _};
use gpui_kit::component::diff::DiffState;
use gpui_kit::component::message_scroller::{MessageScroller, MessageScrollerState};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Entity, ExternalPaths, FocusHandle, FontWeight, InteractiveElement,
    IntoElement, ParentElement, Pixels, Render, StatefulInteractiveElement, StyleRefinement, Styled, Task, Window, div,
    px,
};
use vibest_state::chat::{Change, Line, Rows, turn_rows, worked_key};
use vibest_state::model::{Session, is_disconnected};
use vibest_state::project_tabs::session_tab_key;

use crate::conversation::{Changed, Conversation};
use crate::glass;
use crate::store::Store;
use crate::style::{BODY, EDGE, INLINE_GAP, INLINE_ICON, META, TITLE, palette, scaled};
use crate::ui::parts::{color, harness_tile, icon, tip};
use dock::{Dock, Sent};

/// The widest a line of text gets.
const COLUMN: f32 = 760.;
/// Between the column and the pane's edges.
const SIDE: f32 = 24.;
const EMPTY_TILE: f32 = 36.;
const TO_END: f32 = 28.;

pub struct ChatView {
    store: Entity<Store>,
    /// The key of its session's tab.
    key: String,
    conversation: Entity<Conversation>,
    rows: Rows,
    list: Entity<MessageScrollerState>,
    /// The lines the person opened, and those closed again.
    open: HashMap<String, bool>,
    /// The diffs that were opened, by their step.
    diffs: HashMap<String, Entity<DiffState>>,
    dock: Entity<Dock>,
    /// The height of the dock, as the last frame drew it.
    dock_height: Rc<Cell<Pixels>>,
    focus: FocusHandle,
    _clock: Task<()>,
}

impl ChatView {
    pub fn new(
        store: Entity<Store>,
        key: String,
        conversation: Entity<Conversation>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let dock = cx.new(|cx| Dock::new(store.clone(), key.clone(), conversation.clone(), window, cx));
        let list = cx.new(|cx| MessageScrollerState::new(0, cx));
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        cx.observe(&list, |_, _, cx| cx.notify()).detach();
        cx.subscribe(&conversation, |this, _, changed, cx| match *changed {
            Changed::Turn(turn) => this.follow(turn, cx),
            Changed::Older(turns) => (0..turns).for_each(|turn| this.lay_new(turn, cx)),
            Changed::All => this.lay_all(cx),
        })
        .detach();
        cx.subscribe(&dock, |this, _, _: &Sent, cx| {
            this.list.update(cx, |list, cx| list.scroll_to_end(cx));
        })
        .detach();
        let mut view = Self {
            store,
            key,
            conversation,
            rows: Rows::default(),
            list,
            open: HashMap::new(),
            diffs: HashMap::new(),
            dock,
            dock_height: Rc::default(),
            focus: cx.focus_handle(),
            _clock: Self::clock(cx),
        };
        view.lay_all(cx);
        view
    }

    /// Counts the seconds of a turn that goes on.
    fn clock(cx: &mut Context<Self>) -> Task<()> {
        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(Duration::from_secs(1)).await;
                let ticked = this.update(cx, |this, cx| {
                    if this.conversation.read(cx).chat().working() {
                        cx.notify();
                    }
                });
                if ticked.is_err() {
                    return;
                }
            }
        })
    }

    /// The key of the session when it shows it as it is now, on a machine that is here: what the person has looked at
    /// while this view is on screen in the front window, as a terminal pane with a current picture.
    pub fn picture(&self, cx: &App) -> Option<String> {
        let store = self.store.read(cx);
        let session = self.session(store)?;
        let away = is_disconnected(&store.snapshot().state, session.environment_id());
        (!away && self.conversation.read(cx).is_current()).then(|| self.key.clone())
    }

    pub fn has_focus(&self, window: &Window, cx: &App) -> bool {
        self.focus.contains_focused(window, cx)
    }

    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        self.dock.update(cx, |dock, cx| dock.focus(window, cx));
    }

    fn session<'a>(&self, store: &'a Store) -> Option<&'a Session> {
        let mut sessions = store.snapshot().state.sessions.iter();
        sessions.find(|session| session_tab_key(session.environment_id(), session.id()) == self.key)
    }

    fn is_open(&self, key: &str) -> bool {
        self.open.get(key).copied().unwrap_or_default()
    }

    /// Lays out a turn that changed. One that ends while the person reads further up does not fold under their eyes.
    fn follow(&mut self, turn: usize, cx: &mut Context<Self>) {
        let went_on = self
            .rows
            .all()
            .last()
            .is_some_and(|row| matches!(row.line, Line::Working { .. }));
        let over = &self.conversation.read(cx).chat().turns[turn];
        if went_on && over.ended_at.is_some() && !self.list.read(cx).is_following_tail() {
            self.open.insert(worked_key(&over.id), true);
        }
        self.lay(turn, cx);
    }

    fn lay(&mut self, turn: usize, cx: &mut Context<Self>) {
        let rows = turn_rows(&self.conversation.read(cx).chat().turns[turn], |key| self.is_open(key));
        let change = self.rows.set(turn, rows);
        self.splice(change, cx);
    }

    /// Lays out a turn that came in before the one at its place.
    fn lay_new(&mut self, turn: usize, cx: &mut Context<Self>) {
        let rows = turn_rows(&self.conversation.read(cx).chat().turns[turn], |key| self.is_open(key));
        let change = self.rows.insert(turn, rows);
        self.splice(change, cx);
    }

    fn lay_all(&mut self, cx: &mut Context<Self>) {
        self.rows = Rows::default();
        self.list.update(cx, |list, cx| list.reset(0, cx));
        for turn in 0..self.conversation.read(cx).chat().turns.len() {
            self.lay(turn, cx);
        }
        self.list.update(cx, |list, cx| list.reset(self.rows.all().len(), cx));
    }

    fn splice(&mut self, change: Change, cx: &mut Context<Self>) {
        self.list.update(cx, |list, cx| {
            if !change.gone.is_empty() || change.new > 0 {
                list.splice(change.gone, change.new, cx);
            }
            for at in change.changed {
                list.remeasure_items(at..at + 1, cx);
            }
        });
        cx.notify();
    }

    /// Opens or closes the line at this place.
    fn toggle(&mut self, at: usize, cx: &mut Context<Self>) {
        let Some(row) = self.rows.all().get(at) else { return };
        let key = row.key.clone();
        let folds = matches!(row.line, Line::Group { .. } | Line::Worked { .. });
        let open = !self.is_open(&key);
        self.open.insert(key, open);
        if folds {
            self.lay(self.rows.turn_of(at), cx);
        }
        cx.notify();
    }

    /// What a session without a message shows.
    fn empty(&self, cx: &App) -> Option<AnyElement> {
        let p = palette(cx);
        let store = self.store.read(cx);
        let read = self.conversation.read(cx).was_read();
        let session = self.session(store).filter(|_| read && self.rows.all().is_empty())?;
        let page = v_flex()
            .absolute()
            .inset_0()
            .items_center()
            .justify_center()
            .gap(scaled(INLINE_GAP))
            .pb(self.dock_height.get())
            .child(harness_tile(
                &session.session.harness,
                EMPTY_TILE,
                None,
                color(p.background),
            ))
            .child(
                div()
                    .text_size(scaled(TITLE))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(session.session.title.clone()),
            )
            .child(
                div()
                    .text_size(scaled(META))
                    .text_color(color(p.muted))
                    .child(session.session.directory.to_string()),
            );
        Some(page.into_any_element())
    }

    /// The way back to the end, while that is out of sight.
    fn to_end(&self, cx: &Context<Self>) -> Option<AnyElement> {
        let p = palette(cx);
        let hover = color(p.hover);
        if !self.list.read(cx).is_scrolled_up() {
            return None;
        }
        let button = h_flex()
            .id("chat-to-end")
            .size(scaled(TO_END))
            .justify_center()
            .rounded_full()
            .border_1()
            .border_color(color(p.border))
            .shadow_md()
            .cursor_pointer()
            .hover(move |s| s.bg(hover))
            .child(icon("mods/chat/arrow-down.svg", INLINE_ICON))
            .on_click(cx.listener(|this, _, _, cx| this.list.update(cx, |list, cx| list.scroll_to_end(cx))));
        let button = tip(glass::surface(button, cx), "To the end").test_support();
        let row = h_flex().absolute().left_0().right_0().justify_center();
        Some(
            row.bottom(self.dock_height.get() + px(EDGE))
                .child(button)
                .into_any_element(),
        )
    }
}

impl Render for ChatView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let room = self.dock_height.get() + px(EDGE);
        let lines = cx.processor(|this, at: usize, window, cx| this.line(at, window, cx));
        let list = MessageScroller::new("chat-lines", self.list.clone(), lines)
            .jump_button(false)
            .with_list_style(
                StyleRefinement::default()
                    .px(scaled(SIDE))
                    .pt(scaled(SIDE / 2.))
                    .pb(room),
            )
            .with_row_style(StyleRefinement::default().pb(px(0.)));
        let (known, view) = (self.dock_height.clone(), cx.entity());
        let dock = h_flex()
            .absolute()
            .left_0()
            .right_0()
            .bottom_0()
            .justify_center()
            .px(scaled(SIDE))
            .pb(scaled(SIDE / 2.))
            .child(div().w_full().max_w(scaled(COLUMN)).child(self.dock.clone()))
            .on_prepaint(move |bounds, window, _| {
                if known.replace(bounds.size.height) != bounds.size.height {
                    window.on_next_frame(move |_, cx| view.update(cx, |_, cx| cx.notify()));
                }
            });
        div()
            .id("chat")
            .track_focus(&self.focus)
            .relative()
            .size_full()
            .min_h_0()
            .overflow_hidden()
            .text_size(scaled(BODY))
            .text_color(color(p.foreground))
            .on_drop(cx.listener(|this, paths: &ExternalPaths, _, cx| {
                this.dock.update(cx, |dock, cx| dock.attach(paths.paths().to_vec(), cx));
            }))
            .child(list)
            .children(self.empty(cx))
            .children(self.to_end(cx))
            .child(dock)
            .test_support()
    }
}
