//! From the Files page, features/files/src/lib.rs, whose tree this was; changed: a list of any page, on either side.
//!
//! A page with a list beside its content: no line stands between them, a drag on the edge makes the list wider or narrower,
//! and a button can hide it.

use rune::{Cx, Drag, El, Phase, PointerButton, PointerEvent, Tx, col, row};
use rune_kit::IconButton;
use vibest_kernel::{App, Slot};
use vibest_state::panel_tabs::{PanelFile, PanelTab};

use crate::icons;
use crate::parts::{divider, icon_button};
use crate::style::GAP;

const FIRST: f32 = 211.0;
const LEAST: f32 = 176.0;
const MOST: f32 = 420.0;
const SIDE_BY_SIDE: f32 = 400.0;
const CONTENT_MIN: f32 = SIDE_BY_SIDE - LEAST - GAP;
/// Below this width, Issues, PRs and Library let an opened item cover its list.
const NARROW_LIST: f32 = 720.0;
const DOUBLE_SLOP: f32 = 4.0;

#[derive(Default)]
pub(crate) struct RecentOpen(Option<Opened>);

struct Opened {
    tab: PanelTab,
    file: PanelFile,
    point: Option<[f32; 2]>,
    at: f64,
}

pub(crate) static OPENED: Slot<RecentOpen> = Slot::new();

/// Opens an item inside its list tab, or keeps it as a tab of its own when pressed again within the double-click
/// interval.
pub fn open_list_item(
    app: &mut App,
    tab: PanelTab,
    file: PanelFile,
    tx: &mut Tx,
    open: impl FnOnce(&mut App, PanelFile, bool, &mut Tx),
) {
    let now = tx.clock();
    let keep = app[&OPENED]
        .0
        .as_ref()
        .is_some_and(|last| last.tab == tab && last.file.same(&file) && (now - last.at) <= tx.double_click_interval());
    if keep {
        app[&OPENED].0 = None;
        open(app, file, true, tx);
        return;
    }
    let point = tx.press_point().map(|pt| [pt.window_x, pt.window_y]);
    app[&OPENED].0 = Some(Opened {
        tab,
        file: file.clone(),
        point,
        at: now,
    });
    open(app, file, false, tx);
}

/// Keeps the item just opened from a list when a second primary press lands in the same spot within the double-click
/// interval, even after the first press covered or moved its row.
pub fn keeps_on_double(page: El, tab: PanelTab, keep: impl Fn(&mut App, PanelFile, &mut Tx) -> bool + 'static) -> El {
    page.on_any_press(
        move |app: &mut App, button: PointerButton, pt: PointerEvent, tx: &mut Tx| {
            if button != PointerButton::Primary || pt.x < 0.0 || pt.y < 0.0 || pt.x > pt.w || pt.y > pt.h {
                return;
            }
            let now = tx.clock();
            let matches = app[&OPENED].0.as_ref().is_some_and(|last| {
                last.tab == tab
                    && (now - last.at) <= tx.double_click_interval()
                    && last.point.is_some_and(|[x, y]| {
                        (pt.window_x - x).abs() <= DOUBLE_SLOP && (pt.window_y - y).abs() <= DOUBLE_SLOP
                    })
            });
            if matches
                && let Some(opened) = app[&OPENED].0.take()
                && keep(app, opened.file, tx)
            {
                tx.cancel_pointer();
            }
        },
    )
}

/// What stands at the edges of an item's own header bar inside a list page.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum PageEdge {
    /// Narrow panel: a back arrow on the top left.
    Back,
    /// Wide panel: a button on the top right that hides and shows the list.
    ListToggle(bool),
}

/// Which side of its content the list stands on.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Left,
    Right,
}

/// How wide the person made the list.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ListWidth(f32);

impl Default for ListWidth {
    fn default() -> ListWidth {
        ListWidth(FIRST)
    }
}

/// The list and the file take turns when they cannot stand side by side.
pub fn narrow(cx: &Cx<App>, page: &str, has_content: bool) -> bool {
    let needed = if has_content { SIDE_BY_SIDE } else { 300. };
    cx.layout_size(page).is_some_and(|[width, _]| width < needed)
}

/// An opened item covers its list when the panel is too narrow for both side by side.
pub fn narrow_list(cx: &Cx<App>, page: &str) -> bool {
    cx.layout_size(page).is_some_and(|[width, _]| width < NARROW_LIST)
}

impl ListWidth {
    pub fn of(width: f32) -> Self {
        Self(width.clamp(LEAST, MOST))
    }

    pub fn reaches(self, width: f32) -> bool {
        self.0 >= width
    }

    /// What fits beside the content in a room of `room` points, without changing what the person chose.
    pub fn drawn(self, room: Option<f32>) -> f32 {
        self.0.min(max_width(room))
    }
}

fn max_width(room: Option<f32>) -> f32 {
    room.map_or(MOST, |room| (room - GAP - CONTENT_MIN).clamp(LEAST, MOST))
}

fn both_key(edge: &str) -> String {
    format!("{edge}-both")
}

/// The width the list is drawn at right now, after leaving its content room to stay readable.
pub fn drawn_width(cx: &Cx<App>, edge: &str, width: ListWidth) -> f32 {
    let room = cx.layout_size(&both_key(edge)).map(|[width, _]| width);
    width.drawn(room)
}

/// What a page shows, with the list beside it on `side` unless that is hidden. `edge` is the key of what is dragged, and
/// `kept` where the page keeps the width.
pub fn beside(
    cx: &Cx<App>,
    side: Side,
    shown: El,
    list: Option<El>,
    edge: &'static str,
    width: ListWidth,
    kept: impl Fn(&mut App) -> &mut ListWidth + 'static,
) -> El {
    let container = both_key(edge);
    let room = cx.layout_size(&container).map(|[width, _]| width);
    let limit = max_width(room);
    let drawn = width.drawn(room);
    let list = list.map(|list| {
        let edge = divider(edge).on_drag(move |app: &mut App, drag: &mut Drag, _: &mut Tx| {
            let wanted = match drag.phase {
                Phase::Down => {
                    drag.data = drawn;
                    return;
                }
                Phase::Move => match side {
                    Side::Left => drag.data + drag.dx,
                    Side::Right => drag.data - drag.dx,
                },
                Phase::Up if drag.cancelled() => drag.data,
                Phase::Up => return,
            };
            *kept(app) = ListWidth::of(wanted.min(limit));
        });
        let column = col().w(drawn).h_full().child(list);
        match side {
            Side::Left => row().key("beside").h_full().child(column).child(edge),
            Side::Right => row().key("beside").h_full().child(edge).child(column),
        }
    });
    let room = col().grow(1.0).shrink().min_w(0.0).h_full().child(shown);
    let both = row().key(container).w_full().grow(1.0).shrink().min_h(0.0);
    match side {
        Side::Left => both.children(list).child(room),
        Side::Right => both.child(room).children(list),
    }
}

/// The arrow at the top left of an item's header bar that goes back to its list.
pub fn back_button() -> IconButton {
    icon_button(&icons::CHEVRON_LEFT, "Back to the list", false)
}

/// The button that hides and shows the list.
pub fn list_button(is_shown: bool, what: &str) -> IconButton {
    let label = match is_shown {
        true => format!("Hide {what}"),
        false => format!("Show {what}"),
    };
    icon_button(&icons::PANEL_RIGHT, &label, is_shown)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drawn_width_yields_to_keep_content_readable_and_returns_when_wide() {
        let chosen = ListWidth::of(MOST);
        assert_eq!(chosen.drawn(None), MOST);
        assert_eq!(chosen.drawn(Some(920.0)), MOST);
        assert_eq!(chosen.drawn(Some(500.0)), 500.0 - GAP - CONTENT_MIN);
        assert_eq!(chosen.drawn(Some(400.0)), LEAST);
        assert_eq!(chosen.drawn(Some(300.0)), LEAST);
        assert_eq!(chosen.drawn(Some(920.0)), MOST);
    }

    #[test]
    fn default_width_fits_beside_readable_content_in_a_split_panel() {
        let chosen = ListWidth::default();
        assert_eq!(chosen.drawn(Some(460.0)), FIRST);
    }
}
