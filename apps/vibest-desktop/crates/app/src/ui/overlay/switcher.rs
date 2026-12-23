//! The project switcher: a card for each project while Control is held, the one opened last before this one chosen first.
//! Tab goes on to the next card, letting go of Control opens the chosen one, and Escape opens none.

use std::time::Duration;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::dialog::DialogEntrance;
use gpui_kit::component::{WindowExt as _, h_flex, v_flex};
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Entity, FocusHandle, Hsla, InteractiveElement, IntoElement,
    KeyDownEvent, ModifiersChangedEvent, ParentElement, Render, ScrollHandle, StatefulInteractiveElement, Styled,
    Window, div, px, transparent_black,
};
use vibest_state::switcher::{SwitcherCard, first_pick, step_pick, switcher_cards};

use super::Opens;
use crate::store::{Page, Store};
use crate::style::{BODY, META, RADIUS, palette, scaled, zoom};
use crate::ui::parts::{color, id, tile};
use crate::{glass, keys};

pub const OPEN: Opens = Some(|store, window, cx| open(store, false, window, cx));
/// The same, going back.
pub const OPEN_BACK: Opens = Some(|store, window, cx| open(store, true, window, cx));

const CARD_WIDTH: f32 = 200.;
const CARD_HEIGHT: f32 = 140.;
const GAP: f32 = 12.;
const PADDING: f32 = 16.;
const TILE: f32 = 22.;
/// A short Ctrl-Tab goes to the project before this one, and shows no cards.
const SHOW_DELAY: Duration = Duration::from_millis(300);

struct Switcher {
    store: Entity<Store>,
    cards: Vec<SwitcherCard>,
    pick: usize,
    shown: bool,
    /// Was drawn once: it hears the Control key from then on.
    drawn: bool,
    done: bool,
    focus: FocusHandle,
    scroll: ScrollHandle,
}

fn open(store: Entity<Store>, back: bool, window: &mut Window, cx: &mut App) {
    let now = store.read(cx);
    let cards = switcher_cards(now.groups(), now.recent(), &now.snapshot().state.replies);
    if cards.is_empty() {
        return;
    }
    let keys: Vec<String> = cards.iter().map(|card| card.key.clone()).collect();
    let pick = first_pick(&keys, now.group().map(|group| group.key.as_str()), back);
    let switcher = cx.new(|cx| Switcher::new(store, cards, pick, window, cx));
    let focus = switcher.read(cx).focus.clone();
    window.open_dialog(cx, move |dialog, window, cx| {
        let shown = switcher.read(cx);
        let count = shown.cards.len() as f32;
        // The surface's own border takes two points.
        let width = count * (CARD_WIDTH + GAP) - GAP + 2. * PADDING + 2.;
        glass::surface(dialog, cx)
            .centered()
            .entrance(DialogEntrance::None)
            .overlay(false)
            .keyboard(false)
            .close_button(false)
            .w(px(width * zoom(window)))
            .p(scaled(PADDING))
            .opacity(if shown.shown { 1. } else { 0. })
            .child(switcher.clone())
    });
    // Kit gives the dialog the keyboard when it opens, so the switcher asks for it after that.
    focus.focus(window, cx);
}

impl Switcher {
    fn new(
        store: Entity<Store>,
        cards: Vec<SwitcherCard>,
        pick: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        cx.observe_window_activation(window, |this, window, cx| {
            if !window.is_window_active() {
                this.finish(false, window, cx);
            }
        })
        .detach();
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(SHOW_DELAY).await;
            let _ = this.update(cx, |this, cx| {
                this.shown = true;
                cx.notify();
            });
        })
        .detach();
        let scroll = ScrollHandle::new();
        scroll.scroll_to_item(pick);
        Self {
            store,
            cards,
            pick,
            shown: false,
            drawn: false,
            done: false,
            focus: cx.focus_handle(),
            scroll,
        }
    }

    fn step(&mut self, by: isize, cx: &mut Context<Self>) {
        self.pick = step_pick(self.pick, self.cards.len(), by);
        self.scroll.scroll_to_item(self.pick);
        self.shown = true;
        cx.notify();
    }

    /// Closes the switcher, and with `open` opens the chosen project.
    fn finish(&mut self, open: bool, window: &mut Window, cx: &mut Context<Self>) {
        if std::mem::replace(&mut self.done, true) {
            return;
        }
        window.close_dialog(cx);
        if open {
            let page = Page::Project(self.cards[self.pick].key.clone());
            self.store.update(cx, |store, cx| store.open(page, cx));
        }
    }

    fn card(&self, at: usize, card: &SwitcherCard, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let on = at == self.pick;
        let store = self.store.read(cx);
        let favicon = store.group_of(&card.key).and_then(|group| store.favicon(group));
        let count = |count: usize, label: &str, tone: Hsla| {
            (count > 0).then(|| div().text_color(tone).child(format!("{count} {label}")))
        };
        let empty = card.blocked + card.done + card.working + card.idle == 0;
        v_flex()
            .id(id(format!("switcher-card-{}", card.key)))
            .flex_none()
            .w(scaled(CARD_WIDTH))
            .h(scaled(CARD_HEIGHT))
            .p(scaled(10.))
            .gap(scaled(6.))
            .overflow_hidden()
            .rounded(scaled(RADIUS))
            .border_2()
            .border_color(if on { color(p.accent) } else { transparent_black() })
            .bg(color(if on { p.selected } else { p.hover }))
            .text_size(scaled(META))
            .text_color(color(p.dim))
            .cursor_pointer()
            // With Control held a click comes as one of the right button.
            .on_any_mouse_down(cx.listener(move |this, _, window, cx| {
                this.pick = at;
                this.finish(true, window, cx);
            }))
            .child(
                h_flex()
                    .flex_none()
                    .gap(scaled(8.))
                    .child(tile(&card.label, favicon, TILE))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .truncate()
                            .text_size(scaled(BODY))
                            .text_color(color(p.foreground))
                            .child(card.label.clone()),
                    ),
            )
            .child(div().flex_none().truncate().child(card.machine.clone()))
            .child(
                h_flex()
                    .flex_none()
                    .gap(scaled(10.))
                    .children(count(card.blocked, "need you", color(p.blocked)))
                    .children(count(card.done, "done", color(p.done)))
                    .children(count(card.working, "working", color(p.working)))
                    .children(count(card.idle, "idle", color(p.muted)))
                    .children(empty.then_some("No sessions")),
            )
            .children(
                card.latest
                    .clone()
                    .map(|title| div().flex_none().truncate().text_color(color(p.muted)).child(title)),
            )
            .children(
                card.reply
                    .clone()
                    .map(|reply| div().flex_1().min_h_0().overflow_hidden().child(reply)),
            )
            .test_support()
            .into_any_element()
    }
}

impl Render for Switcher {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // Control can be let go before the first frame, when nothing here hears it yet.
        if !std::mem::replace(&mut self.drawn, true) && !window.modifiers().control {
            cx.defer_in(window, |this, window, cx| this.finish(true, window, cx));
        }
        let cards: Vec<AnyElement> = self
            .cards
            .iter()
            .enumerate()
            .map(|(at, card)| self.card(at, card, cx))
            .collect();
        h_flex()
            .id("switcher")
            .track_focus(&self.focus)
            .on_action(cx.listener(|this, _: &keys::SwitchProject, _, cx| this.step(1, cx)))
            .on_action(cx.listener(|this, _: &keys::SwitchProjectBack, _, cx| this.step(-1, cx)))
            .on_key_down(cx.listener(
                |this, pressed: &KeyDownEvent, window, cx| match pressed.keystroke.key.as_str() {
                    "escape" => this.finish(false, window, cx),
                    "enter" => this.finish(true, window, cx),
                    _ => {}
                },
            ))
            .on_modifiers_changed(cx.listener(|this, held: &ModifiersChangedEvent, window, cx| {
                if !held.modifiers.control {
                    this.finish(true, window, cx);
                }
            }))
            .w_full()
            .gap(scaled(GAP))
            .overflow_x_scroll()
            .track_scroll(&self.scroll)
            .children(cards)
    }
}
