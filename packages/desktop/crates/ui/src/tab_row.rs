//! From features/panes/src/tabs.rs at 052e32768; changed: for every row of tabs, and each tab as wide as its words.
//!
//! A row of tabs that may not all fit: it scrolls, keeps the chosen tab in view, and lists those out of sight in menus
//! beside it. What is dragged goes between two of its tabs.

use std::any::Any;
use std::collections::HashMap;
use std::f32::consts::FRAC_PI_2;
use std::iter::successors;

use rune::{
    Color, El, PayloadHover, PayloadHoverPhase, PointerEvent, ScrollPos, ScrollSnapAlign, ScrollSnapType, ScrollSource,
    TextStyle, Tx, el, row, text,
};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, over};
use vibest_kernel::{App, Slot};

use crate::parts::{icon_button, written};
use crate::style::{SPACING_1, SPACING_1_5, TAB_HEIGHT, TAB_MAX_WIDTH, TAB_MIN_WIDTH, TAB_PADDING, TAB_ROUNDED};
use crate::theme::Palette;
use crate::{icons, motion};

/// How thick the line is where a tab goes.
const LINE: f32 = 2.0;
/// Between two tabs.
const GAP: f32 = SPACING_1;
/// Between what stands in a tab.
const INSIDE: f32 = SPACING_1_5;
/// What the button that closes a tab takes of its end: it stands as far from the name as from three edges.
const CLOSES: f32 = TAB_HEIGHT;
/// A row with less room has the icons of its tabs alone.
pub const NAMED: f32 = 64.0;

/// A tab of a row.
pub struct Tab {
    pub key: String,
    /// What it says to a screen reader and does when it is pressed.
    pub card: El,
    /// Its icon, its name and what follows the name, each with how wide it is.
    pub parts: Vec<(f32, El)>,
    /// What follows these where nothing of the tab is cut.
    pub note: Option<(f32, El)>,
    /// The button that closes it.
    pub close: Option<El>,
    pub is_on: bool,
}

/// The name of a tab. Its end is cut where there is no room for it.
pub fn name(words: &str, style: TextStyle, color: Color, p: &Palette) -> (f32, El) {
    let drawn = text(words).font(style).color(color).group_color(p.foreground);
    (written(words, style), drawn.truncate().grow(1.0).shrink().min_w(0.0))
}

impl Tab {
    /// The chosen one keeps room for its button. On another, and in a row that is too short for one whole tab, the button
    /// lies over the end of the name under the pointer.
    fn closes(&self, room: f32) -> bool {
        self.is_on && self.close.is_some() && room >= TAB_MIN_WIDTH
    }

    /// How wide it is with nothing cut.
    fn whole(&self, room: f32) -> f32 {
        let parts = self.parts.iter().chain(&self.note);
        let parts: f32 = parts.map(|(width, _)| width + INSIDE).sum();
        TAB_PADDING + parts - INSIDE + if self.closes(room) { CLOSES } else { TAB_PADDING }
    }
}

/// Where the tabs of a row stand, one after the other.
#[derive(Clone, Debug, PartialEq)]
pub struct Places {
    widths: Vec<f32>,
    room: f32,
}

impl Places {
    pub fn new(room: f32, tabs: &[Tab]) -> Self {
        let whole: Vec<f32> = tabs.iter().map(|tab| tab.whole(room)).collect();
        Self::fit(room, &whole)
    }

    /// Each tab is as wide as it is whole. Where the row has no room for that the widest ones are cut first, down to the
    /// least width of a tab, and then the row scrolls.
    fn fit(room: f32, whole: &[f32]) -> Self {
        let cut = |most: f32| Self {
            widths: whole.iter().map(|width| width.min(most)).collect(),
            room,
        };
        if room < NAMED {
            return cut(TAB_HEIGHT);
        }
        let narrower = |most: &f32| (*most > TAB_MIN_WIDTH).then_some(most - 1.0);
        let fits = successors(Some(TAB_MAX_WIDTH), narrower).find(|most| cut(*most).wide() <= room);
        cut(fits.unwrap_or(TAB_MIN_WIDTH).min(room))
    }

    /// Where the tab at this place begins.
    fn start(&self, at: usize) -> f32 {
        self.widths.iter().take(at).map(|width| width + GAP).sum()
    }

    fn wide(&self) -> f32 {
        (self.start(self.widths.len()) - GAP).max(0.0)
    }

    /// How wide the row is.
    fn row(&self) -> f32 {
        self.wide().min(self.room.max(TAB_HEIGHT))
    }

    /// The tab at this place.
    pub fn tab(&self, at: usize, tab: Tab, p: &Palette) -> El {
        let closes = tab.closes(self.room);
        let is_whole = self.widths[at] >= tab.whole(self.room);
        let parts = tab.parts.into_iter().chain(tab.note.filter(|_| is_whole));
        let parts = parts.map(|(_, part)| part);
        let drawn = tab
            .card
            .key(tab.key)
            .role("tab")
            .focusable(true)
            .focus_selected(tab.is_on)
            .preserve_focus_on_press(true)
            .w(self.widths[at])
            .h(TAB_HEIGHT)
            .gap(INSIDE)
            .center_y()
            .radius(TAB_ROUNDED)
            .hover_group()
            .scroll_snap_align(ScrollSnapAlign::Start)
            .frame_motion(motion::glide(motion::MEDIUM));
        let drawn = if tab.is_on { drawn } else { drawn.hover_fill(p.accent) };
        if self.room < NAMED {
            return drawn.center().children(parts.take(1));
        }
        let ground = over(if tab.is_on { p.selected } else { p.accent }, p.background);
        let close = tab.close.map(|button| {
            let end = row().size(CLOSES, TAB_HEIGHT).center().radius(TAB_ROUNDED);
            let end = end.pin(None, Some(0.0), Some(0.0), None).child(button);
            if closes {
                return end;
            }
            end.linear_gradient(FRAC_PI_2, [(0.0, ground.alpha(0.0)), (0.25, ground)])
                .group_opacity(0.0, 1.0)
        });
        drawn
            .pl(TAB_PADDING)
            .pr(if closes { CLOSES } else { TAB_PADDING })
            .children(parts)
            .children(close)
    }

    /// The fill under the chosen tab. It slides to the tab that is chosen next.
    fn mark(&self, at: usize, p: &Palette) -> El {
        el().key("mark")
            .absolute(self.start(at), 0.0)
            .size(self.widths[at], TAB_HEIGHT)
            .radius(TAB_ROUNDED)
            .fill(p.selected)
            .frame_motion(motion::glide(motion::MEDIUM))
    }

    /// What stands after the last tab, so that the last tabs too can be scrolled until one begins where the row does.
    fn rest(&self) -> Option<El> {
        let fits = |at: &usize| self.wide() - self.start(*at) <= self.room;
        let first = (0..self.widths.len()).find(fits).filter(|first| *first > 0)?;
        let free = self.room - (self.wide() - self.start(first)) - GAP;
        (free > 0.0).then(|| el().size(free, TAB_HEIGHT).a11y_hidden())
    }

    /// How many of the first `tabs` do not show whole, before and after what shows of a row that is `room` wide and
    /// scrolled by `offset`. One that is wider than the row shows when it begins there.
    fn out_of_sight(&self, tabs: usize, room: f32, offset: f32) -> (usize, usize) {
        let before = (0..tabs).filter(|at| self.start(*at) - offset < -1.0).count();
        let is_after = |at: &usize| {
            let width = self.widths[*at];
            self.start(*at) + width - offset > room.max(width) + 1.0
        };
        (before, (before..tabs).filter(is_after).count())
    }
}

/// The button that closes a tab.
pub fn close_button(key: String, hint: &str, press: impl Fn(&mut App) + 'static, k: &Kit) -> El {
    let button = icon_button(&icons::X, hint, false).control_size(ControlSize::Small);
    button.on_press(press).build(k).key(key).focus_group_item(false)
}

/// The row with this key and these tabs. It keeps the chosen one in view, and the lists beside it have those of the first
/// `count` that do not show.
pub fn strip(app: &App, key: &str, places: &Places, tabs: Vec<Tab>, count: usize, p: &Palette) -> El {
    let unseen = unseen(app, key);
    let on = tabs.iter().position(|tab| tab.is_on);
    let chosen = on.map(|at| (tabs[at].key.clone(), at));
    let shown = |at, drawn: El| {
        if unseen.hides(at, count) {
            drawn.opacity(0.0)
        } else {
            drawn
        }
    };
    let drawn = tabs.into_iter().enumerate();
    let strip = row()
        .role("tablist")
        .focus_group()
        .no_focus_follows()
        .w(places.row())
        .shrink()
        .min_w(0.0)
        .h(TAB_HEIGHT)
        .gap(GAP)
        .children(on.map(|at| shown(at, places.mark(at, p))))
        .children(drawn.map(|(at, tab)| shown(at, places.tab(at, tab, p))))
        .children(unseen.line(places, p));
    scrolls(strip, key, places, count, chosen)
}

/// How a row is scrolled, and what of it is out of sight.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Unseen {
    /// How many tabs are out of sight before and after what shows of the row.
    tabs: (usize, usize),
    /// Where the row begins in the window and how wide it is, as it was last laid out.
    left: f32,
    width: f32,
    offset: f32,
    /// The chosen tab when the person has scrolled it out of sight, of how many tabs it was one, and the place of the
    /// first one that shows instead.
    passed: Option<(String, usize, usize)>,
    /// What is dragged now goes before the tab at this place.
    gap: Option<usize>,
}

/// Every row of tabs, by its key.
pub(crate) static ROWS: Slot<HashMap<String, Unseen>> = Slot::new();

/// How the row with this key is scrolled.
pub fn unseen(app: &App, key: &str) -> Unseen {
    app[&ROWS].get(key).cloned().unwrap_or_default()
}

impl Unseen {
    /// The place between the first `tabs` that is nearest a point of the window: 0 before the first one.
    fn gap_at(&self, x: f32, places: &Places, tabs: usize) -> usize {
        // The bar extends past the scrolled strip at both ends.
        if x < self.left {
            return 0;
        }
        if x > self.left + self.width {
            return tabs;
        }
        let x = x - self.left + self.offset;
        let is_before = |at: &usize| places.start(*at) + (places.widths[*at] + GAP) / 2.0 < x;
        (0..tabs).filter(is_before).count()
    }

    /// The line where the tab that is dragged now goes.
    fn line(&self, places: &Places, p: &Palette) -> Option<El> {
        let x = places.start(self.gap?) - (GAP + LINE) / 2.0;
        let x = x.min(places.wide() - LINE).max(0.0);
        let line = el().key("drop-line").absolute(x, 0.0);
        Some(line.size(LINE, TAB_HEIGHT).radius(LINE / 2.0).fill(p.foreground))
    }

    /// Whether the tab at this place, of so many, would show only in part. It does not show then; a list beside the row
    /// has it.
    fn hides(&self, at: usize, tabs: usize) -> bool {
        at < self.tabs.0 || (tabs.saturating_sub(self.tabs.1)..tabs).contains(&at)
    }

    pub fn before<'a, T>(&self, tabs: &'a [T]) -> &'a [T] {
        &tabs[..self.tabs.0.min(tabs.len())]
    }

    pub fn after<'a, T>(&self, tabs: &'a [T]) -> &'a [T] {
        &tabs[tabs.len().saturating_sub(self.tabs.1)..]
    }

    pub fn combined_button(&self, name: &str, k: &Kit) -> Option<El> {
        let count = self.tabs.0 + self.tabs.1;
        lists(Button::new(count.to_string()), name, "out of sight", count, k)
    }

    /// The buttons before and after the row, `name`-before and `name`-after; None where every tab shows.
    pub fn buttons(&self, name: &str, k: &Kit) -> [Option<El>; 2] {
        let (before, after) = self.tabs;
        let left = Button::new(format!("‹ {before}"));
        let right = Button::new(format!("{after} ›"));
        [
            lists(left, &format!("{name}-before"), "before these", before, k),
            lists(right, &format!("{name}-after"), "after these", after, k),
        ]
    }
}

/// How many of `parts` have to go, the first ones first, until a row that is `wide` with all of them fits in `room`.
pub fn too_many(room: f32, mut wide: f32, parts: impl IntoIterator<Item = f32>) -> usize {
    let goes = |part: &f32| {
        let is_cut = wide > room;
        wide -= part;
        is_cut
    };
    parts.into_iter().take_while(goes).count()
}

/// A button that lists tabs which do not show in the row; None when there are none.
pub fn lists(button: Button, name: &str, which: &str, count: usize, k: &Kit) -> Option<El> {
    let named = format!("{count} {} {which}", if count == 1 { "tab" } else { "tabs" });
    let button = button.variant(ButtonVariant::GhostMuted);
    let button = button.control_size(ControlSize::Small).help(format!("Tabs {which}"));
    (count > 0).then(|| button.build(k).key(name).label(named))
}

/// Makes the row with this key scroll, from the beginning of one tab to that of another. `chosen` is the key and the place
/// of the tab that stays in view.
fn scrolls(row: El, key: &str, places: &Places, tabs: usize, chosen: Option<(String, usize)>) -> El {
    let (scrolled, laid_out) = (key.to_string(), key.to_string());
    let (stays, seen, lies) = (chosen.clone(), places.clone(), places.clone());
    row.children(places.rest())
        .key(key)
        .scroll_x()
        .scroll_snap_type(ScrollSnapType::x_mandatory())
        .on_scroll_offset_state(move |app: &mut App, at: ScrollPos, tx: &mut Tx| {
            let now = seen.out_of_sight(tabs, at.viewport[0], at.offset[0]);
            let row = app[&ROWS].entry(scrolled.clone()).or_default();
            row.offset = at.offset[0];
            // The row is about to be laid out with another width.
            if (row.width - at.viewport[0]).abs() > 0.5 {
                return tx.live_only();
            }
            let passed = stays.as_ref().filter(|(_, tab)| *tab < now.0 || *tab + now.1 >= tabs);
            // Where the row comes to rest after the person has let go is still their place.
            let is_theirs = matches!(at.source, ScrollSource::Direct | ScrollSource::Momentum) || row.passed.is_some();
            let passed = passed.filter(|_| is_theirs);
            row.passed = passed.map(|(tab, _)| (tab.clone(), tabs, now.0));
            match row.tabs == now {
                true => tx.live_only(),
                false => row.tabs = now,
            }
        })
        // The chosen tab stays in view when the row gets narrower. After the person has scrolled it out of sight the tabs
        // that show stay instead: the lists beside the row come and go then, and the room for it with them. What is
        // dragged along the row scrolls it on its own.
        .on_layout_tx(move |app: &mut App, [left, _, width, _], tx: &mut Tx| {
            let row = app[&ROWS].entry(laid_out.clone()).or_default();
            row.left = left;
            if row.width == width {
                return tx.live_only();
            }
            row.width = width;
            let chosen = chosen.as_ref().map(|(tab, _)| tab).filter(|_| row.gap.is_none());
            match (&row.passed, chosen) {
                (Some((passed, of, first)), Some(tab)) if passed == tab && *of == tabs => {
                    row.offset = lies.start(*first);
                    tx.scroll_to_x(laid_out.as_str(), row.offset);
                }
                (_, Some(tab)) => tx.scroll_into_view_in(laid_out.as_str(), tab.as_str()),
                _ => {}
            }
            row.tabs = lies.out_of_sight(tabs, width, row.offset);
        })
}

/// Lets `T` be dropped between the tabs of the row with this key, anywhere on the bar in which that stands. `offers` says
/// whether the row takes it, and `drop` gets the place: 0 before the first tab. The row draws [`Unseen::line`] until then.
pub fn takes_between<T: Any + Send + Sync>(
    bar: El,
    key: &str,
    places: &Places,
    tabs: usize,
    offers: impl Fn(&App, &T) -> bool + 'static,
    drop: impl Fn(&mut App, &T, usize, &mut Tx) + 'static,
) -> El {
    let (hovered, dropped) = (key.to_string(), key.to_string());
    let (along, onto) = (places.clone(), places.clone());
    bar.accepts_payload(move |app: &App, moved| moved.downcast_ref::<T>().is_some_and(|moved| offers(app, moved)))
        .on_payload_hover(move |app: &mut App, hover: &PayloadHover, tx: &mut Tx| {
            let row = unseen(app, &hovered);
            let gap = hover.point().map(|at| row.gap_at(at.window_x, &along, tabs));
            if row.gap != gap {
                app[&ROWS].entry(hovered.clone()).or_default().gap = gap;
            } else if hover.phase() == PayloadHoverPhase::Over {
                tx.live_only();
            }
        })
        .on_payload_drop_as(move |app: &mut App, moved: &T, at: PointerEvent, tx: &mut Tx| {
            let gap = unseen(app, &dropped).gap_at(at.window_x, &onto, tabs);
            drop(app, moved, gap, tx);
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_does_not_fit_goes() {
        let counts = [15.0, 12.0, 50.0, 27.0];
        assert_eq!(too_many(500.0, 478.0, counts), 0);
        assert_eq!(too_many(448.0, 478.0, counts), 3);
        // Without any of them the row scrolls.
        assert_eq!(too_many(346.0, 478.0, counts), 4);
    }

    #[test]
    fn a_tab_is_as_wide_as_it_is_whole_until_the_row_is_full() {
        let widths = |room, whole: &[f32]| Places::fit(room, whole).widths;
        assert_eq!(widths(424.0, &[86.0, 94.0, 65.0]), [86.0, 94.0, 65.0]);
        assert_eq!(widths(f32::INFINITY, &[86.0, 420.0]), [86.0, TAB_MAX_WIDTH]);
        // The widest one gives way, then the two widest.
        assert_eq!(widths(300.0, &[86.0, 65.0, 190.0]), [86.0, 65.0, 141.0]);
        assert_eq!(widths(424.0, &[86.0, 190.0, 180.0]), [86.0, 165.0, 165.0]);
        // The row scrolls.
        assert_eq!(
            widths(300.0, &[190.0, 65.0, 180.0]),
            [TAB_MIN_WIDTH, 65.0, TAB_MIN_WIDTH]
        );
        assert_eq!(widths(100.0, &[190.0, 65.0]), [100.0, 65.0]);
        assert_eq!(widths(40.0, &[190.0, 65.0]), [TAB_HEIGHT, TAB_HEIGHT]);
    }

    #[test]
    fn a_tab_that_shows_in_part_is_out_of_sight() {
        let places = Places::fit(200.0, &[86.0, 94.0, 65.0, 105.0]);
        assert_eq!(places.row(), 200.0);
        assert_eq!(places.out_of_sight(4, 200.0, 0.0), (0, 2));
        assert_eq!(places.out_of_sight(4, 200.0, places.start(1)), (1, 1));
        assert_eq!(places.out_of_sight(4, 200.0, places.start(2)), (2, 0));
        assert_eq!(places.out_of_sight(4, 200.0, 40.0), (1, 2));
        assert_eq!(Places::fit(25.0, &[86.0]).out_of_sight(1, 25.0, 0.0), (0, 0));
    }

    #[test]
    fn a_tab_goes_where_it_is_dropped_between_two_others() {
        let row = Unseen {
            left: 200.0,
            width: 150.0,
            offset: 50.0,
            ..Unseen::default()
        };
        // The first one is half out of sight.
        let places = Places::fit(f32::INFINITY, &[100.0, 60.0, 140.0]);
        assert_eq!(
            [0.0, 190.0, 210.0, 270.0, 290.0, 350.0, 900.0].map(|x| row.gap_at(x, &places, 3)),
            [0, 0, 1, 1, 2, 2, 3]
        );
    }
}
