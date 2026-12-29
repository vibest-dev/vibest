//! What stands over a live page: the numbers of its comments, the card a comment is written in, and the bar that sends them.

use rune::{Cursor, Cx, Drag, El, Key, KeyEvent, Phase, PointerEvent, Tx, WheelEvent, col, el, icon, row, text};
use rune_kit::{Kit, TextArea};
use vibest_client::panel_pages::PageId;
use vibest_client::settings::files::FILES;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::page_comments::Shape;
use vibest_ui::comments::host::ReviewStore as _;
use vibest_ui::comments::{agent_name, plural};
use vibest_ui::icons;
use vibest_ui::parts::{card, pill, working_mark_in};
use vibest_ui::style::{
    BORDER_FOCUS, BORDER_LINE, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, SIZE_ICON_SM, SIZE_POPOVER, TEXT_SM, TEXT_XS,
    TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;

use super::{Live, Mark, Stage, WEB, agent, keep_writing, put, send, stop_writing, toggle, write_on};

pub(super) const LAYER: &str = "page-marks";
pub(super) const WORDS: &str = "page-comment-words";
/// The room the page is in, whose size says what is seen of it.
const ROOM: &str = "page-room";
const NUMBER: f32 = 20.0;
const CARD_HEIGHT: f32 = 170.0;

/// The button in the head of the file.
pub(crate) fn button(app: &App, id: PageId, k: &Kit) -> Option<El> {
    let live = app[&WEB].live.get(&id)?;
    let button = pill("Comment", live.is_commenting);
    Some(
        button
            .on_press(move |app: &mut App, tx: &mut Tx| toggle(app, id, tx))
            .build(k)
            .key("page-comment"),
    )
}

/// The page with what stands over it; None when the file on screen has none.
pub(crate) fn view(app: &App, id: PageId, cx: &mut Cx<App>, k: &Kit, p: &Palette) -> Option<El> {
    let live = app[&WEB].live.get(&id)?;
    if let Some(why) = &live.problem {
        return Some(crate::said(why, p.muted_foreground));
    }
    let look = (k.dark, app[&FILES].settings().zoom as f32);
    if live.worn.replace(Some(look)) != Some(look) {
        live.page.wear(look.0, look.1);
    }
    let whole = || col().absolute(0.0, 0.0).w_full().h_full();
    let page = whole().key(id.key("page-host")).native_view_under(&live.slot);
    // While comments are written, the pointer is the layer's.
    let page = if live.is_commenting { page.inert() } else { page };
    let room = cx.layout_size(&id.key(ROOM)).unwrap_or_default();
    let stage = col()
        .key(id.key(ROOM))
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(page)
        .children(live.is_commenting.then(|| layer(whole(), id, live, p)))
        .children(marks(app, id, room, p))
        .children(field(app, id, room, k, p));
    Some(
        col()
            .key("file-page")
            .w_full()
            .h_full()
            .child(stage)
            .children(bar(app, id, live, k, p)),
    )
}

/// Hears the pointer over the page, and gives the wheel on to it.
fn layer(layer: El, id: PageId, live: &Live, p: &Palette) -> El {
    let outline = live.over.map(|[x, y, w, h]| {
        el().key("page-over")
            .absolute(x, y)
            .size(w, h)
            .border(BORDER_FOCUS, p.link)
            .fill(p.link.alpha(0.08))
    });
    layer
        .key(id.key(LAYER))
        .label("Comments on the page")
        .cursor(Cursor::Crosshair)
        .focusable(true)
        .focus_on_press()
        .no_focus_ring()
        .on_key(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            let leaves = event.key == Key::Escape;
            if leaves {
                toggle(app, id, tx);
            }
            leaves
        })
        .on_pointer_move_local(move |app: &mut App, event: PointerEvent, tx: &mut Tx| {
            if let Some(live) = app[&WEB].live.get(&id).filter(|_| !event.pressing) {
                live.page.run(&format!("vibest.over({}, {})", event.x, event.y));
            }
            tx.live_only();
        })
        .on_hover_change(move |app: &mut App, inside: bool, _: &mut Tx| {
            if let Some(live) = app[&WEB].live.get_mut(&id).filter(|_| !inside) {
                live.over = None;
            }
        })
        .on_drag(move |app: &mut App, drag: &mut Drag, tx: &mut Tx| {
            if drag.phase == Phase::Up && !drag.cancelled() {
                put(app, id, Shape::Point, vec![], &[drag.start_x, drag.start_y], tx);
            }
        })
        .on_wheel(move |app: &mut App, event: WheelEvent, tx: &mut Tx| {
            if let Some(live) = app[&WEB].live.get(&id) {
                let WheelEvent { x, y, dx, dy, .. } = event;
                live.page.run(&format!("vibest.wheel({x}, {y}, {}, {})", -dx, -dy));
            }
            tx.live_only();
            true
        })
        .children(outline)
}

/// A number at the corner of each element with a comment that is seen.
fn marks(app: &App, id: PageId, [width, height]: [f32; 2], p: &Palette) -> Vec<El> {
    let marks = app[&WEB].notes(id).map_or(&[][..], |notes| &notes.marks);
    let seen = marks.iter().filter_map(|mark| {
        let [x, y, w, h] = mark.rect?;
        let is_seen = x < width && y < height && x + w > 0.0 && y + h > 0.0;
        is_seen.then(|| number(id, mark, [(x + w).min(width) - NUMBER, y.max(0.0)], p))
    });
    seen.collect()
}

fn number(id: PageId, mark: &Mark, [x, y]: [f32; 2], p: &Palette) -> El {
    let number = mark.number;
    let ink = p.primary_foreground;
    let (says, sign) = match mark.stage {
        Stage::Open => ("", text(number.to_string()).font(TEXT_XS_MEDIUM).color(ink)),
        Stage::Sending | Stage::Working { .. } => (", the agent is at it", working_mark_in(ink)),
        Stage::Answered => (", answered", icon(&icons::CHECK, SIZE_ICON_SM).color(ink)),
    };
    row()
        .key(format!("page-mark-{number}"))
        .label(format!("Comment {number}{says}"))
        .role("button")
        .absolute(x.max(0.0), y)
        .size(NUMBER, NUMBER)
        .radius(NUMBER / 2.0)
        .center()
        .fill(p.primary)
        .cursor(Cursor::Pointer)
        .focusable(true)
        .on_press(move |app: &mut App, tx: &mut Tx| write_on(app, id, number, tx))
        .child(sign)
}

/// The card of the comment that is open, beside its element.
fn field(app: &App, id: PageId, [width, height]: [f32; 2], k: &Kit, p: &Palette) -> Option<El> {
    let webs = &app[&WEB];
    let (_, number) = webs.writing.filter(|(at, _)| *at == id)?;
    let mark = webs.notes(id)?.marks.iter().find(|mark| mark.number == number)?;
    let [x, y, _, h] = mark.rect?;
    let left = x.min(width - SIZE_POPOVER - EDGE).max(EDGE);
    let below = y + h + EDGE;
    let top = if below + CARD_HEIGHT <= height {
        below
    } else {
        y - CARD_HEIGHT - EDGE
    };
    let top = top.min(height - CARD_HEIGHT - EDGE).max(EDGE);
    let about = mark.about.as_ref().map_or("", |about| about.path.as_str());
    let head = text(format!("{number} · {about}"))
        .font(TEXT_XS)
        .color(p.muted_foreground)
        .truncate();
    let card = card(p)
        .key("page-comment-card")
        .absolute(left, top)
        .w(SIZE_POPOVER)
        .gap(INLINE_GAP_TIGHT)
        .child(head);
    if mark.stage != Stage::Open {
        let state = match mark.stage {
            Stage::Answered => "Answered",
            _ => "The agent is at it…",
        };
        let close = pill("Close", false).on_press(|app: &mut App| stop_writing(app));
        let foot = row()
            .w_full()
            .gap(INLINE_GAP)
            .center_y()
            .child(text(state).font(TEXT_XS).color(p.muted_foreground).grow(1.0))
            .child(close.build(k).key("page-comment-close"));
        return Some(
            card.child(
                text(mark.words.as_str())
                    .font(TEXT_SM)
                    .color(p.foreground)
                    .wrap()
                    .w_full(),
            )
            .child(foot),
        );
    }
    let words = TextArea::new(&webs.words)
        .label("Comment")
        .placeholder("What should change here?")
        .auto_grow(2, 6)
        .plain()
        .width(None)
        .on_edit(|app: &mut App| &mut app[&WEB].words)
        .on_submit(move |app: &mut App, tx: &mut Tx| keep(app, id, tx))
        .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            let leaves = event.key == Key::Escape;
            if leaves {
                stop_writing(app);
                tx.focus_when_shown(id.key(LAYER), false);
            }
            leaves
        })
        .build(k);
    let remove = pill("Remove", false).on_press(move |app: &mut App, tx: &mut Tx| {
        app[&WEB].writing = None;
        app[&WEB].remove(id, number);
        tx.focus_when_shown(id.key(LAYER), false);
    });
    let done = pill("Comment", true).on_press(move |app: &mut App, tx: &mut Tx| keep(app, id, tx));
    let foot = row()
        .w_full()
        .justify_end()
        .gap(INLINE_GAP)
        .child(remove.build(k).key("page-comment-remove"))
        .child(done.build(k).key("page-comment-keep"));
    Some(card.child(words.key(WORDS).w_full()).child(foot))
}

fn keep(app: &mut App, id: PageId, tx: &mut Tx) {
    keep_writing(app);
    tx.focus_when_shown(id.key(LAYER), false);
}

/// How many comments wait, whose elements are gone, and the button that sends them.
fn bar(app: &App, id: PageId, live: &Live, k: &Kit, p: &Palette) -> Option<El> {
    let marks = app[&WEB].notes(id).map_or(&[][..], |notes| &notes.marks);
    let open = marks.iter().filter(|mark| mark.stage == Stage::Open).count();
    let gone: Vec<&Mark> = marks
        .iter()
        .filter(|mark| mark.about.is_some() && mark.rect.is_none())
        .collect();
    if !live.is_commenting && open == 0 && gone.is_empty() {
        return None;
    }
    let said = match open {
        0 => "Press a part of the page to comment on it".to_string(),
        open => plural(open),
    };
    let store = &app[&STORE];
    let to = agent(app, id).map(|agent| agent_name(store.sessions(), store.watched(), agent).0);
    let label = to.as_ref().map_or("Send".into(), |to| format!("Send to {to}"));
    let send = pill(label, true)
        .disabled(open == 0 || to.is_none())
        .on_press(move |app: &mut App| send(app, id));
    let gone = gone.into_iter().map(|mark| {
        let words = format!("{} · this part has changed since · {}", mark.number, mark.words);
        text(words).font(TEXT_XS).color(p.muted_foreground).truncate()
    });
    let foot = row()
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .child(text(said).font(TEXT_XS).color(p.muted_foreground).truncate().grow(1.0))
        .child(send.build(k).key("page-send"));
    Some(
        col()
            .key("page-bar")
            .w_full()
            .padding(EDGE)
            .gap(INLINE_GAP_TIGHT)
            .border_sides([BORDER_LINE, 0.0, 0.0, 0.0], p.border)
            .children(gone)
            .child(foot),
    )
}
