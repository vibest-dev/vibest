//! From OpenCode, packages/desktop/crates/opencode-ui/src/toast/{mod,state,view}.rs at 43d7c61db (MIT); changed: the
//! messages of the present client (apps/vibest-desktop/crates/app/src/ui/overlay/toast.rs at 1761c6f50), as state
//! of the kernel's app; without a pulse, uploads, quotes, progress and the web.
//!
//! Short messages in the corner of the window. The newest is in front, and up to two more look out behind it. While the
//! pointer is on them they stand apart and none goes away.

use std::collections::HashMap;
use std::rc::Rc;

use rune::{
    Anim, Curve, Cx, Easing, Edge, El, LiveRegion, Spring, SpringPair, Transition, Tx, WakeKey, col, el, row, text,
};
use rune_kit::toast_stack::{CONTENT_FADE_SECS, FADE_SECS, MOVE_SECS};
use rune_kit::{
    ControlSize, IconButton, IconButtonVariant, Kit, KitCx as _, ToastEffect, ToastEntry, ToastEvent, ToastStack,
    glyphs, popover,
};
use vibest_kernel::{App, Slot};

use crate::feedback::{shaken, tick};
use crate::icons;
use crate::prose::readable;
use crate::style::{
    INLINE_GAP, SPACING_0_5, SPACING_1_5, SPACING_4, TEXT_SM, TEXT_SM_MEDIUM, TOAST_PADDING, TOAST_ROUNDED, TOAST_WIDTH,
};
use crate::theme::Palette;

/// How long a message stays, in seconds.
const DURATION: f64 = 5.0;
/// From the window's right and bottom edge.
const INSET: f32 = SPACING_4;
const WAKE: WakeKey = WakeKey::new(0x7669_6265_6d73_6773);

const MOVE: Anim = Anim::new(Curve::tween(MOVE_SECS, Easing::cubic(0.2, 0.0, 0.0, 1.0)));
const FADE: Anim = Anim::new(Curve::tween(FADE_SECS, Easing::EASE_OUT));
const CONTENT_FADE: Anim = Anim::new(Curve::tween(CONTENT_FADE_SECS, Easing::EASE));

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Info,
    Done,
    Warning,
    Failed,
}

type Press = Rc<dyn Fn(&mut App, &mut Tx)>;
type More = Box<dyn Fn(&App, &mut Cx<App>) -> El>;

/// What a message says. It goes away by itself unless it [stays](Self::stays).
pub struct Message {
    kind: Kind,
    title: String,
    text: Option<String>,
    key: Option<String>,
    stays: bool,
    press: Option<Press>,
    more: Option<More>,
}

impl Message {
    pub fn new(kind: Kind, title: impl Into<String>) -> Self {
        Self {
            kind,
            title: title.into(),
            text: None,
            key: None,
            stays: false,
            press: None,
            more: None,
        }
    }

    pub fn text(mut self, text: impl Into<String>) -> Self {
        self.text = Some(text.into());
        self
    }

    /// It takes the place of the message with the same key, and [`close`] takes it away by that key. Without one it is
    /// the same as another that says the same.
    pub fn key(mut self, key: impl Into<String>) -> Self {
        self.key = Some(key.into());
        self
    }

    /// It is there until it is closed.
    pub fn stays(mut self) -> Self {
        self.stays = true;
        self
    }

    /// What a press on it does, which also closes it.
    pub fn on_press(mut self, press: impl Fn(&mut App, &mut Tx) + 'static) -> Self {
        self.press = Some(Rc::new(press));
        self
    }

    /// What is drawn under its words, such as a command and the button that runs it.
    pub fn more(mut self, more: impl Fn(&App, &mut Cx<App>) -> El + 'static) -> Self {
        self.more = Some(Box::new(more));
        self
    }

    fn words(&self) -> String {
        match &self.text {
            Some(text) => format!("{}. {text}", self.title),
            None => self.title.clone(),
        }
    }

    pub(crate) fn shown(self, now: f64) -> ToastEvent<Self> {
        ToastEvent::Shown {
            key: self.key.clone().unwrap_or_else(|| self.words()),
            secs: (!self.stays).then_some(DURATION),
            options: self,
            now,
        }
    }
}

pub(crate) static MESSAGES: Slot<ToastStack<Message>> = Slot::new();

/// The keys of what a person answers or writes with. One that is not on screen does no harm.
pub type Places = fn(&App) -> Vec<String>;

pub(crate) static PLACES: Slot<Vec<Places>> = Slot::new();

/// Has every message stand above these places, whoever sends it.
pub fn keep_off(app: &mut App, places: Places) {
    app[&PLACES].push(places);
}

/// Says that something was done.
pub fn done(app: &mut App, title: impl Into<String>, tx: &mut Tx) {
    show(app, Message::new(Kind::Done, title), tx);
}

/// Says that something the person asked for did not work, and why.
pub fn failed(app: &mut App, title: impl Into<String>, why: impl Into<String>, tx: &mut Tx) {
    show(app, Message::new(Kind::Failed, title).text(why), tx);
}

pub fn show(app: &mut App, message: Message, tx: &mut Tx) {
    let how = match message.kind {
        Kind::Failed => LiveRegion::Assertive,
        _ => LiveRegion::Polite,
    };
    tx.announce(message.words(), how);
    step(app, message.shown(tx.clock()), tx);
}

/// Takes the message with this key away.
pub fn close(app: &mut App, key: &str, tx: &mut Tx) {
    let entry = app[&MESSAGES].entries().iter().find(|entry| entry.key == key);
    if let Some(id) = entry.map(|entry| entry.id) {
        dismiss(app, id, tx);
    }
}

fn dismiss(app: &mut App, id: u64, tx: &mut Tx) {
    let now = tx.clock();
    step(app, ToastEvent::Dismissed { id: Some(id), now }, tx);
}

fn step(app: &mut App, event: ToastEvent<Message>, tx: &mut Tx) {
    for effect in app[&MESSAGES].step(event) {
        if let ToastEffect::WakeAt(due) = effect {
            tx.wake_at_key(WAKE, due);
        }
    }
}

pub(crate) fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let over = app[&MESSAGES].next_due().is_some_and(|due| due <= now + 1e-3);
    if over {
        step(app, ToastEvent::Tick { now }, tx);
    }
    over
}

fn on_hover(app: &mut App, inside: bool, tx: &mut Tx) {
    let now = tx.clock();
    let event = match inside {
        true => ToastEvent::PointerOver { now },
        false => ToastEvent::PointerLeft { now },
    };
    step(app, event, tx);
    tx.motion_curve(MOVE);
}

/// In from the lower edge, and out there again.
fn comes() -> Transition {
    Transition::move_edge(Edge::Bottom)
        .combined(Transition::opacity())
        .springs(SpringPair::new(Spring::new(0.3, 0.0), Spring::new(0.25, 0.0)))
}

fn key_of(id: u64) -> String {
    format!("message-{id}")
}

/// How far from the lower edge of the window messages of this height stand, to lie over none of these places.
fn inset((wide, high): (f32, f32), height: f32, mut places: Vec<[f32; 4]>) -> f32 {
    // From the lowest up: over one there can be another.
    places.sort_by(|a, b| b[1].total_cmp(&a[1]));
    let mut end = high - INSET;
    for [x, y, w, h] in places {
        if x + w > wide - INSET - TOAST_WIDTH && y < end && y + h > end - height {
            end = y - INLINE_GAP;
        }
    }
    high - end
}

pub(crate) fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let messages = &app[&MESSAGES];
    if messages.entries().is_empty() {
        return;
    }
    let k = cx.kit();
    let ids = messages.entries().iter().map(|entry| entry.id);
    let heights: HashMap<u64, f32> = ids
        .map(|id| (id, cx.layout_size(&key_of(id)).map_or(0.0, |[_, height]| height)))
        .collect();
    let mut stack = el()
        // When the last message leaves, the stack takes it out.
        .key("messages")
        .transition(comes())
        .role("region")
        .label("Notifications")
        .w(TOAST_WIDTH)
        .on_hover_change(on_hover);
    let mut reach = 1.0_f32;
    for (order, entry) in messages.entries().iter().enumerate() {
        let Some(at) = messages.place(entry.id, |id| heights.get(&id).copied().unwrap_or_default()) else {
            continue;
        };
        if at.visible {
            reach = reach.max(at.lift + at.height);
        }
        let mut card = card(app, entry, at.content, cx, &k)
            .key(key_of(entry.id))
            .w(TOAST_WIDTH)
            .pin(Some(0.0), None, None, Some(0.0))
            .paint_order(order as i16);
        if !at.content {
            // Behind the front one, and as tall as it.
            card = card.h(at.height).clip_soft(0.0);
        }
        if !at.content || !at.visible {
            card = card.inert().a11y_hidden();
        }
        let card = card
            .offset(0.0, -at.lift)
            .offset_motion(MOVE)
            .scale(at.scale)
            .scale_motion(MOVE)
            .opacity(if at.visible { 1.0 } else { 0.0 })
            .opacity_motion(FADE)
            .transition(comes());
        stack = stack.child(card);
    }
    let places = app[&PLACES].iter().flat_map(|places| places(app));
    let places = places.filter_map(|key| cx.window_layout(&key)).collect();
    let bottom = inset(cx.window_size(), reach, places);
    over.push(stack.h(reach).pin(None, None, Some(INSET), Some(bottom)).raise());
}

/// One message; behind the front one its words are hidden.
fn card(app: &App, entry: &ToastEntry<Message>, shows: bool, cx: &mut Cx<App>, k: &Kit) -> El {
    let (id, message) = (entry.id, &entry.options);
    let p = k.ext::<Palette>();
    let mark = match message.kind {
        Kind::Info => tick(&glyphs::INFO).color(p.muted_foreground),
        Kind::Done => tick(&icons::CIRCLE_CHECK).color(p.done),
        Kind::Warning => tick(&glyphs::WARNING).color(p.blocked),
        Kind::Failed => tick(&glyphs::CIRCLE_X).color(p.destructive_foreground),
    };
    let more = message.more.as_ref().map(|more| more(app, cx).mt(SPACING_1_5));
    let words = message.text.as_ref().map(|words| {
        text(words.as_str())
            .font(TEXT_SM)
            .color(p.muted_foreground)
            .wrap_anywhere()
            .w_full()
    });
    let words = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(SPACING_0_5)
        .child(
            text(message.title.as_str())
                .font(TEXT_SM_MEDIUM)
                .color(p.foreground)
                .wrap_anywhere()
                .w_full(),
        )
        .children(words)
        .children(more);
    // One that leads somewhere is pressed.
    let words = if message.press.is_none() {
        readable(words)
    } else {
        words
    };
    let close = IconButton::new(&icons::X)
        .variant(IconButtonVariant::GhostMuted)
        .control_size(ControlSize::Small)
        .label("Close")
        .on_press(move |app: &mut App, tx: &mut Tx| dismiss(app, id, tx))
        .build(k)
        .key("close");
    let said = row()
        .w_full()
        .items_start()
        .gap(INLINE_GAP)
        .opacity(if shows { 1.0 } else { 0.0 })
        .opacity_motion(CONTENT_FADE)
        .child(row().h(TEXT_SM.line_height).center_y().child(mark))
        .child(words)
        .child(close);
    let said = match message.kind {
        Kind::Failed => shaken(col().key("refusal").w_full().child(said)),
        _ => said,
    };
    let card = popover::raised(k, col().role("group").label(message.title.as_str()), TOAST_ROUNDED)
        .padding(TOAST_PADDING)
        .child(said);
    match message.press.clone() {
        Some(press) => card.focusable(true).on_press(move |app: &mut App, tx: &mut Tx| {
            dismiss(app, id, tx);
            press(app, tx);
        }),
        // A press on a message does not reach the page under it.
        None => card.on_background_press(|_: &mut App| {}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_lie_over_no_place_where_a_person_answers() {
        let over = |places: &[[f32; 4]]| inset((1200.0, 760.0), 64.0, places.to_vec());
        let field = [600.0, 690.0, 500.0, 46.0];
        assert_eq!(over(&[]), INSET);
        assert_eq!(over(&[field]), 70.0 + INLINE_GAP);
        // At the left of the messages, and further up than they reach.
        assert_eq!(over(&[[300.0, 690.0, 400.0, 46.0], [600.0, 400.0, 500.0, 46.0]]), INSET);
        // One that the way over the first leads to.
        assert_eq!(over(&[[600.0, 630.0, 500.0, 44.0], field]), 130.0 + INLINE_GAP);
    }
}
