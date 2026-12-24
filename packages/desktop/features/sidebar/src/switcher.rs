//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/switcher.rs at 281337fb5; changed: Rune's
//! elements, and it is state that the kernel's layer draws.
//!
//! The project switcher: a card for each project while Control is held, the one opened last before this one chosen first.
//! Tab goes on to the next card, letting go of Control opens the chosen one, and Escape opens none.

use rune::{Color, Cursor, Cx, El, Key, KeyEvent, Tx, WakeKey, col, row, text};
use rune_kit::{Kit, KitCx as _, popover};
use vibest_client::store::{Page, STORE};
use vibest_kernel::{App, Builder, Command, Layer, Slot};
use vibest_state::switcher::{SwitcherCard, first_pick, step_pick, switcher_cards};
use vibest_ui::style::{BODY, INLINE_GAP, META, RADIUS};
use vibest_ui::theme::Palette;

use super::name;
use super::projects::{TILE, tile};

const CARD_WIDTH: f32 = 200.0;
const CARD_HEIGHT: f32 = 140.0;
const CARD_PAD: f32 = 10.0;
const CARD_GAP: f32 = 6.0;
const GAP: f32 = 12.0;
const PADDING: f32 = 16.0;
/// A short Ctrl-Tab goes to the project before this one, and shows no cards. In seconds.
const SHOW_DELAY: f64 = 0.3;
const WAKE: WakeKey = WakeKey::new(0x7669_6265_7377_6368);

struct Open {
    cards: Vec<SwitcherCard>,
    pick: usize,
    since: f64,
    is_shown: bool,
}

static SWITCHER: Slot<Option<Open>> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&SWITCHER)
        .layer(Layer::Switcher, draw)
        .on_poll(tick)
        .on_modifiers(|app, held, _| {
            if !held.ctrl && app[&SWITCHER].is_some() {
                finish(app, true);
            }
        })
        .command(Command::new("project.switch", "Switch project", |app, tx| go(app, false, tx)).keys(&["ctrl-tab"]))
        .command(
            Command::new("project.switch-back", "Switch project, going back", |app, tx| {
                go(app, true, tx)
            })
            .keys(&["ctrl-shift-tab"]),
        );
}

/// Opens the switcher, or goes on to its next card.
fn go(app: &mut App, back: bool, tx: &mut Tx) {
    if app[&SWITCHER].is_some() {
        if let Some(open) = &mut app[&SWITCHER] {
            open.pick = step_pick(open.pick, open.cards.len(), if back { -1 } else { 1 });
            open.is_shown = true;
            tx.scroll_into_view(key_of(&open.cards[open.pick]));
        }
        return;
    }
    let store = &app[&STORE];
    let cards = switcher_cards(store.groups(), store.recent(), &store.snapshot().state.replies);
    if cards.is_empty() {
        return;
    }
    let keys: Vec<String> = cards.iter().map(|card| card.key.clone()).collect();
    let pick = first_pick(&keys, store.group().map(|group| group.key.as_str()), back);
    let since = tx.clock();
    app[&SWITCHER] = Some(Open {
        cards,
        pick,
        since,
        is_shown: false,
    });
    tx.wake_at_key(WAKE, since + SHOW_DELAY);
    // From the palette Control is not held.
    if !tx.mods().ctrl {
        finish(app, true);
    }
}

fn tick(app: &mut App, now: f64, _: &mut Tx) -> bool {
    let is_due = |open: &&Open| !open.is_shown && now + 1e-3 >= open.since + SHOW_DELAY;
    if app[&SWITCHER].as_ref().filter(is_due).is_none() {
        return false;
    }
    if let Some(open) = &mut app[&SWITCHER] {
        open.is_shown = true;
    }
    true
}

/// Closes the switcher, and with `opens` opens the chosen project.
fn finish(app: &mut App, opens: bool) {
    let Some(mut open) = app[&SWITCHER].take() else { return };
    if opens {
        let project = open.cards.swap_remove(open.pick).key;
        app[&STORE].open(Page::Project(project));
    }
}

fn choose(app: &mut App, at: usize) {
    if let Some(open) = &mut app[&SWITCHER] {
        open.pick = at;
    }
    finish(app, true);
}

fn hear(app: &mut App, event: &KeyEvent, _: &mut Tx) -> bool {
    match event.key {
        Key::Escape => finish(app, false),
        Key::Enter => finish(app, true),
        _ => return false,
    }
    true
}

fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(open) = &app[&SWITCHER] else { return };
    let page = row()
        .key("switcher")
        .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
        .center()
        .px(PADDING)
        .key_layer(hear);
    if !open.is_shown {
        return over.push(page.inert());
    }
    let k = cx.kit();
    let cards = open.cards.iter().enumerate();
    let cards = cards.map(|(at, shown)| card(app, at, shown, at == open.pick, &k));
    let cards = row()
        .shrink()
        .min_w(0.0)
        .padding(PADDING)
        .gap(GAP)
        .children(cards)
        .scroll_x();
    over.push(page.child(popover::raised(&k, cards, RADIUS)));
}

fn key_of(card: &SwitcherCard) -> String {
    format!("switcher-{}", card.key)
}

fn card(app: &App, at: usize, card: &SwitcherCard, on: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let mark = app[&STORE].group_of(&card.key).map(|group| tile(app, group, TILE));
    let count = |count: usize, label: &str, tone: Color| {
        (count > 0).then(|| text(format!("{count} {label}")).font(META).color(tone))
    };
    let small = |words: &str, tone: Color| text(words).font(META).color(tone).truncate().w_full();
    let is_empty = card.blocked + card.done + card.working + card.idle == 0;
    let counts = row()
        .gap(CARD_PAD)
        .children(count(card.blocked, "need you", p.blocked))
        .children(count(card.done, "done", p.done))
        .children(count(card.working, "working", p.working))
        .children(count(card.idle, "idle", p.muted))
        .children(is_empty.then(|| text("No sessions").font(META).color(p.dim)));
    let title = row()
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .children(mark)
        .child(name(&card.label, &p).font(BODY));
    col()
        .key(key_of(card))
        .size(CARD_WIDTH, CARD_HEIGHT)
        .padding(CARD_PAD)
        .gap(CARD_GAP)
        .radius(RADIUS)
        .border(2.0, if on { p.accent } else { Color::TRANSPARENT })
        .fill(if on { p.selected } else { p.hover })
        .cursor(Cursor::Pointer)
        .focusable(true)
        .on_press(move |app: &mut App, _: &mut Tx| choose(app, at))
        // With Control held macOS sends a click as one of the right button.
        .on_secondary_press(move |app: &mut App, _, _| choose(app, at))
        .child(title)
        .child(small(&card.machine, p.dim))
        .child(counts)
        .children(card.latest.as_ref().map(|title| small(title, p.muted)))
        .children(card.reply.as_ref().map(|reply| small(reply, p.dim)))
}
