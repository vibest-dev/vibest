//! From features/panes/src/tabs.rs at 052e32768; changed: for every row of tabs, and each tab as wide as its words.
//!
//! A row of tabs that may not all fit: it scrolls, keeps the chosen tab in view, and lists those out of sight in menus
//! beside it. What is dragged goes between two of its tabs.

use std::any::Any;
use std::collections::HashMap;
use std::iter::successors;
use std::ops::{Range, RangeInclusive};

use rune::{
    Color, El, PayloadHover, PayloadHoverPhase, PointerEvent, ScrollPos, ScrollSnapAlign, ScrollSnapType, ScrollSource,
    TextStyle, Tx, el, row, text,
};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit};
use vibest_kernel::{App, Slot};

use crate::parts::{icon_button, written};
use crate::style::{
    SIZE_ICON, SPACING_1, SPACING_1_5, TAB_CLOSE_SIZE, TAB_HEIGHT, TAB_MAX_WIDTH, TAB_MIN_WIDTH, TAB_PADDING,
    TAB_ROUNDED, TEXT_XS,
};
use crate::theme::Palette;
use crate::{icons, motion};

/// How thick the line is where a tab goes.
const LINE: f32 = 2.0;
/// Between two tabs.
const GAP: f32 = SPACING_1;
/// Between what stands in a tab.
const INSIDE: f32 = SPACING_1_5;
/// The room at the end of a closeable tab, shared by its count and its close button.
const END: f32 = SIZE_ICON;
/// A row with less room has the icons of its tabs alone.
const NAMED: f32 = 64.0;
/// What a list of tabs out of sight takes of a row.
const LIST: f32 = TAB_HEIGHT + GAP;

/// A tab of a row.
pub struct Tab {
    pub key: String,
    /// What it says to a screen reader and does when it is pressed.
    pub card: El,
    /// Its icon, its name and what follows the name, each with how wide it is.
    pub parts: Vec<(f32, El)>,
    /// What follows these where nothing of the tab is cut.
    pub note: Option<(f32, El)>,
    /// The count at its end, replaced by the close button when chosen or under the pointer.
    pub count: Option<(f32, El)>,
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
    /// How wide the room at the end of the tab is: its count, or at least [`END`] where it can be closed.
    fn end_width(&self) -> Option<f32> {
        let count = self.count.as_ref().map(|(width, _)| *width);
        match self.close {
            Some(_) => Some(count.unwrap_or(0.0).max(END)),
            None => count,
        }
    }

    /// How wide it is with nothing cut.
    fn whole(&self) -> f32 {
        let parts = self.parts.iter().chain(&self.note).map(|(width, _)| *width);
        let parts: f32 = parts.chain(self.end_width()).map(|width| width + INSIDE).sum();
        let right = if self.close.is_some() { SPACING_1 } else { TAB_PADDING };
        TAB_PADDING + parts - INSIDE + right
    }

    /// The tab, this wide.
    pub fn draw(self, width: f32, p: &Palette) -> El {
        let is_whole = width >= self.whole();
        let end_width = self.end_width();
        let parts = self.parts.into_iter().chain(self.note.filter(|_| is_whole));
        let parts = parts.map(|(_, part)| part);
        let drawn = self
            .card
            .key(self.key)
            .role("tab")
            .focusable(true)
            .focus_selected(self.is_on)
            .preserve_focus_on_press(true)
            .w(width)
            .h(TAB_HEIGHT)
            .gap(INSIDE)
            .center_y()
            .radius(TAB_ROUNDED)
            .hover_group()
            .scroll_snap_align(ScrollSnapAlign::Start)
            .frame_motion(motion::glide(motion::MEDIUM));
        let drawn = if self.is_on { drawn } else { drawn.hover_fill(p.accent) };
        if width <= TAB_HEIGHT {
            return drawn.center().children(parts.take(1));
        }
        let Some(button) = self.close else {
            return drawn
                .px(TAB_PADDING)
                .children(parts)
                .children(self.count.map(|(_, count)| count));
        };
        let slot = end_width.unwrap_or(END);
        let count = self
            .count
            .filter(|_| !self.is_on)
            .map(|(_, c)| c.group_opacity(1.0, 0.0));
        let end = row().key("tab-end").size(slot, TAB_CLOSE_SIZE).shrink_by(0.0);
        let end = end.center().children(count);
        let close = row().key("tab-close").size(TAB_CLOSE_SIZE, TAB_CLOSE_SIZE).center();
        let close = close.pin(None, Some(SPACING_1), Some(SPACING_1), None).child(button);
        let close = if self.is_on {
            close
        } else {
            close.group_opacity(0.0, 1.0)
        };
        drawn
            .pl(TAB_PADDING)
            .pr(SPACING_1)
            .children(parts)
            .child(end)
            .child(close)
    }
}

/// Whether a row has the icons of its tabs alone. `wide` is what the tabs and the lists beside them have together, and
/// `lists` is how many of these the row can have. All that can come count as if they were there: a list comes and goes
/// with what the tabs show, so what they show cannot depend on whether it does.
pub fn is_tight(wide: f32, lists: usize, tabs: usize) -> bool {
    let lists = lists.min(tabs.saturating_sub(1));
    // A sum of measured widths is not exact.
    wide - LIST * lists as f32 + 0.1 < NAMED
}

/// How wide a tab is with nothing cut, and what its note takes of that.
#[derive(Clone, Copy)]
struct Whole {
    width: f32,
    note: f32,
}

impl Whole {
    /// How wide the tab is where it may be no wider than this: its note goes before its name is cut.
    fn within(self, most: f32) -> f32 {
        if self.width <= most {
            return self.width;
        }
        (self.width - self.note).min(most)
    }
}

/// Where the tabs of a row stand, one after the other.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Places {
    /// What tells the tabs from each other.
    keys: Vec<String>,
    widths: Vec<f32>,
    room: f32,
}

impl Places {
    pub fn new(room: f32, is_tight: bool, tabs: &[Tab]) -> Self {
        let whole = |tab: &Tab| Whole {
            width: tab.whole(),
            note: tab.note.as_ref().map_or(0.0, |(width, _)| width + INSIDE),
        };
        let whole: Vec<Whole> = tabs.iter().map(whole).collect();
        Self {
            keys: tabs.iter().map(|tab| tab.key.clone()).collect(),
            ..Self::fit(room, is_tight, &whole, tabs.iter().position(|tab| tab.is_on))
        }
    }

    /// Each tab is as wide as it is whole. Where the row has no room for that the widest ones are cut first, down to the
    /// least width of a tab, and then the row scrolls. The chosen one, `on`, is whole again in a row that scrolls.
    fn fit(room: f32, is_tight: bool, whole: &[Whole], on: Option<usize>) -> Self {
        let cut = |most: f32| whole.iter().map(move |tab| tab.within(most));
        let fits = |most: &f32| cut(*most).map(|width| width + GAP).sum::<f32>() - GAP <= room;
        let narrower = |most: &f32| (*most > TAB_MIN_WIDTH).then_some(most - 1.0);
        let (most, chosen) = match successors(Some(TAB_MAX_WIDTH), narrower).find(fits) {
            _ if is_tight => (TAB_HEIGHT, TAB_HEIGHT),
            Some(most) => (most, most),
            None => (TAB_MIN_WIDTH.min(room), TAB_MAX_WIDTH.min(room)),
        };
        let width = |(at, tab): (usize, &Whole)| tab.within(if on == Some(at) { chosen } else { most });
        Self {
            keys: vec![],
            widths: whole.iter().enumerate().map(width).collect(),
            room,
        }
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

    /// The fill under the chosen tab. It slides to the tab that is chosen next.
    fn mark(&self, at: usize, p: &Palette) -> El {
        el().key("mark")
            .absolute(self.start(at), 0.0)
            .size(self.widths[at], TAB_HEIGHT)
            .radius(TAB_ROUNDED)
            .fill(p.selected)
            .frame_motion(motion::glide(motion::MEDIUM))
    }

    /// The first tab from which all to the last one fit. The row is scrolled no further than to this one.
    fn end(&self) -> usize {
        let last = self.widths.len().saturating_sub(1);
        let fits = |at: &usize| self.wide() - self.start(*at) <= self.room;
        (0..last).find(fits).unwrap_or(last)
    }

    /// The tabs that show whole when the row begins with this one. Another one does not show at all; a list beside the row
    /// has it. The first one shows also when it is wider than the row.
    fn seen(&self, first: usize) -> Range<usize> {
        let first = first.min(self.end());
        let is_whole = |at: &usize| {
            let width = self.widths[*at];
            self.start(*at) + width - self.start(first) <= self.row().max(width) + 1.0
        };
        first..first + (first..self.widths.len()).take_while(is_whole).count()
    }

    /// What stands after the last tab, so that the last tabs too can be scrolled until one begins where the row does.
    fn rest(&self) -> Option<El> {
        let free = self.room - (self.wide() - self.start(self.end())) - GAP;
        (self.end() > 0 && free > 0.0).then(|| el().size(free, TAB_HEIGHT).a11y_hidden())
    }

    /// The one of these places that begins nearest to a point of the row.
    fn nearest(&self, x: f32, among: RangeInclusive<usize>) -> usize {
        let away = |at: &usize| (self.start(*at) - x).abs();
        among.min_by(|a, b| away(a).total_cmp(&away(b))).unwrap_or(0)
    }
}

/// The button that closes a tab.
pub fn close_button(key: String, hint: &str, press: impl Fn(&mut App) + 'static, k: &Kit) -> El {
    let button = icon_button(&icons::X, hint, false).control_size(ControlSize::Mini);
    button.on_press(press).build(k).key(key).focus_group_item(false)
}

/// The row with this key and these tabs, and what of it is out of sight.
pub fn strip(app: &App, key: &str, places: Places, tabs: Vec<Tab>, p: &Palette) -> (El, Unseen) {
    let unseen = Unseen {
        places,
        ..unseen(app, key)
    };
    let (places, seen) = (&unseen.places, unseen.seen());
    let on = tabs.iter().position(|tab| tab.is_on);
    let chosen = on.map(|at| (tabs[at].key.clone(), at));
    let shown = |at: usize, drawn: El| {
        if seen.contains(&at) { drawn } else { drawn.opacity(0.0) }
    };
    let drawn = tabs.into_iter().enumerate();
    let drawn = drawn.map(|(at, tab)| shown(at, tab.draw(places.widths[at], p)));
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
        .children(drawn)
        .children(unseen.line(p));
    (scrolls(strip, key, places.clone(), chosen), unseen)
}

/// How a row is scrolled, and what of it is out of sight.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Unseen {
    /// Where its tabs stand, as they were last drawn.
    places: Places,
    /// Where the row begins in the window, as it was last laid out.
    left: f32,
    /// The place of the tab with which the view begins, or of the nearest one while the row moves. When the widths of the
    /// tabs change it still begins there.
    first: usize,
    /// The chosen tab when the person has scrolled it out of sight, and the place of the first one that shows instead.
    passed: Option<(String, usize)>,
    /// What is dragged now goes before the tab at this place.
    gap: Option<usize>,
}

/// Every row of tabs, by its key.
pub(crate) static ROWS: Slot<HashMap<String, Unseen>> = Slot::new();

/// How the row with this key is scrolled.
pub fn unseen(app: &App, key: &str) -> Unseen {
    app[&ROWS].get(key).cloned().unwrap_or_default()
}

/// Brings a tab of the row with this key into view, also after the person has scrolled it out of sight.
pub fn show(app: &mut App, key: &str, tab: &str, tx: &mut Tx) {
    if let Some(row) = app[&ROWS].get_mut(key) {
        row.passed = None;
    }
    tx.scroll_into_view_in(key, tab);
}

impl Unseen {
    fn seen(&self) -> Range<usize> {
        self.places.seen(self.first)
    }

    /// The tabs stand in other places now. The row still begins with the same one, also when others came or went before it.
    fn moved_to(&mut self, places: Places) {
        let begins = |first: usize| {
            let key = self.places.keys.get(first);
            key.and_then(|key| places.keys.iter().position(|each| each == key))
                .unwrap_or(first)
        };
        self.first = begins(self.first);
        let passed = self.passed.take();
        self.passed = passed.map(|(tab, first)| (tab, begins(first)));
        self.places = places;
    }

    /// The tab with which the row begins when the one at this place has to show. The row moves no further than it must.
    fn showing(&self, at: usize) -> usize {
        let shows = |first: &usize| self.places.seen(*first).contains(&at);
        (self.first.min(at)..at).find(shows).unwrap_or(at)
    }

    /// The place between the first `tabs` that is nearest a point of the window, among those that show.
    fn gap_at(&self, x: f32, tabs: usize) -> usize {
        let Range { start, end } = self.seen();
        let x = x - self.left + self.places.start(start);
        self.places.nearest(x, start.min(tabs)..=end.min(tabs))
    }

    /// Where the line begins that shows where the tab goes which is dragged now.
    fn line_at(&self) -> Option<f32> {
        let x = self.places.start(self.gap?) - (GAP + LINE) / 2.0;
        let begin = self.places.start(self.seen().start);
        Some(x.min(begin + self.places.row() - LINE).max(begin))
    }

    fn line(&self, p: &Palette) -> Option<El> {
        let line = el().key("drop-line").absolute(self.line_at()?, 0.0);
        Some(line.size(LINE, TAB_HEIGHT).radius(LINE / 2.0).fill(p.foreground))
    }

    /// After other places the chosen tab stays in view. When the person has scrolled it out of sight the tabs that show stay
    /// instead: the lists beside the row come and go then, and the room for it with them. What is dragged along the row
    /// scrolls it on its own.
    ///
    /// The row is told where to stand also when it stands there: it would follow the tab with which it began otherwise,
    /// out of view of the chosen one that has come before it.
    fn stays(&mut self, key: &str, chosen: Option<&(String, usize)>, tx: &mut Tx) {
        let Some((tab, at)) = chosen.filter(|_| self.gap.is_none()) else {
            return;
        };
        self.first = match &self.passed {
            Some((passed, first)) if passed == tab => *first,
            _ => self.showing(*at),
        };
        tx.scroll_to_x(key, self.places.start(self.first));
    }

    pub fn sees_named(&self, key: &str) -> bool {
        let (mut seen, keys) = (self.seen(), &self.places.keys);
        seen.any(|at| keys.get(at).is_some_and(|k| k == key) && self.places.widths[at] > TAB_HEIGHT)
    }

    pub fn before<'a, T>(&self, tabs: &'a [T]) -> &'a [T] {
        &tabs[..self.seen().start.min(tabs.len())]
    }

    pub fn after<'a, T>(&self, tabs: &'a [T]) -> &'a [T] {
        &tabs[self.seen().end.min(tabs.len())..]
    }

    /// How many tabs are out of sight before and after what shows of the row.
    fn counts(&self) -> (usize, usize) {
        let seen = self.seen();
        (seen.start, self.places.widths.len() - seen.end)
    }

    pub fn combined_button(&self, name: &str, k: &Kit) -> Option<El> {
        let (before, after) = self.counts();
        let count = before + after;
        lists(count.to_string(), name, "out of sight", count, k)
    }

    /// The buttons before and after the row, `name`-before and `name`-after; None where every tab shows.
    pub fn buttons(&self, name: &str, k: &Kit) -> [Option<El>; 2] {
        let (before, after) = self.counts();
        let (left, right) = (format!("{name}-before"), format!("{name}-after"));
        [
            lists(format!("‹ {before}"), &left, "before these", before, k),
            lists(format!("{after} ›"), &right, "after these", after, k),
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
fn lists(says: String, name: &str, which: &str, count: usize, k: &Kit) -> Option<El> {
    let named = format!("{count} {} {which}", if count == 1 { "tab" } else { "tabs" });
    let button = Button::new(says.clone())
        .control_size(ControlSize::Small)
        .label_with(move |_, ink| text(says).font(TEXT_XS).color(ink));
    let button = button.variant(ButtonVariant::GhostMuted);
    let button = button.help(format!("Tabs {which}"));
    (count > 0).then(|| button.build(k).key(name).label(named))
}

/// Makes the row with this key scroll, from the beginning of one tab to that of another. `chosen` is the key and the place
/// of the tab that stays in view.
fn scrolls(row: El, key: &str, places: Places, chosen: Option<(String, usize)>) -> El {
    let (scrolled, laid_out, placed) = (key.to_string(), key.to_string(), key.to_string());
    let (passes, moved) = (chosen.clone(), chosen);
    let rest = places.rest();
    // There is another one of these for all other places, so that it is mounted when they change.
    let mark = el().key(format!("{places:?}")).absolute(0.0, 0.0);
    let mark = mark.a11y_hidden().on_mount(move |app: &mut App, tx| {
        let row = app[&ROWS].entry(placed.clone()).or_default();
        if row.places == places {
            // The row itself is drawn anew, and begins with its first tab.
            row.passed = None;
        }
        row.moved_to(places.clone());
        row.stays(&placed, moved.as_ref(), tx);
    });
    row.children(rest)
        .child(mark)
        .key(key)
        .scroll_x()
        .scroll_snap_type(ScrollSnapType::x_mandatory())
        .on_scroll_offset_state(move |app: &mut App, at: ScrollPos, tx: &mut Tx| {
            let row = app[&ROWS].entry(scrolled.clone()).or_default();
            let drawn = (row.seen(), row.line_at());
            let last = row.places.widths.len().saturating_sub(1);
            row.first = row.places.nearest(at.offset[0], 0..=last);
            // Else the row is about to be drawn with another width.
            if (row.places.row() - at.viewport[0]).abs() <= 0.5 {
                let seen = row.seen();
                let passed = passes.as_ref().filter(|(_, tab)| !seen.contains(tab));
                // Where the row comes to rest after the person has let go is still their place.
                let is_theirs =
                    matches!(at.source, ScrollSource::Direct | ScrollSource::Momentum) || row.passed.is_some();
                let passed = passed.filter(|_| is_theirs);
                row.passed = passed.map(|(tab, _)| (tab.clone(), seen.start));
            }
            if drawn == (row.seen(), row.line_at()) {
                tx.live_only();
            }
        })
        .on_layout_tx(move |app: &mut App, [left, ..], tx: &mut Tx| {
            app[&ROWS].entry(laid_out.clone()).or_default().left = left;
            tx.live_only();
        })
}

/// Lets `T` be dropped between the first `tabs` of the row with this key, anywhere on the bar in which that stands.
/// `offers` says whether the row takes it, and `drop` gets the place: 0 before the first tab. The row draws a line there
/// until then.
pub fn takes_between<T: Any + Send + Sync>(
    bar: El,
    key: &str,
    tabs: usize,
    offers: impl Fn(&App, &T) -> bool + 'static,
    drop: impl Fn(&mut App, &T, usize, &mut Tx) + 'static,
) -> El {
    let (hovered, dropped) = (key.to_string(), key.to_string());
    bar.accepts_payload(move |app: &App, moved| moved.downcast_ref::<T>().is_some_and(|moved| offers(app, moved)))
        .on_payload_hover(move |app: &mut App, hover: &PayloadHover, tx: &mut Tx| {
            let row = unseen(app, &hovered);
            let gap = hover.point().map(|at| row.gap_at(at.window_x, tabs));
            if row.gap != gap {
                app[&ROWS].entry(hovered.clone()).or_default().gap = gap;
            } else if hover.phase() == PayloadHoverPhase::Over {
                tx.live_only();
            }
        })
        .on_payload_drop_as(move |app: &mut App, moved: &T, at: PointerEvent, tx: &mut Tx| {
            let gap = unseen(app, &dropped).gap_at(at.window_x, tabs);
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

    /// These tabs where so much is left for them and no list can come.
    fn fit(room: f32, whole: &[f32], on: Option<usize>) -> Places {
        let whole: Vec<Whole> = whole
            .iter()
            .map(|width| Whole {
                width: *width,
                note: 0.0,
            })
            .collect();
        Places::fit(room, is_tight(room, 0, whole.len()), &whole, on)
    }

    #[test]
    fn the_note_of_a_tab_goes_before_its_name_is_cut() {
        let widths = |room, preview| {
            let preview = Whole {
                width: preview,
                note: 50.0,
            };
            let other = Whole {
                width: 160.0,
                note: 0.0,
            };
            Places::fit(room, false, &[preview, other], None).widths
        };
        assert_eq!(widths(f32::INFINITY, 196.0), [196.0, 160.0]);
        assert_eq!(widths(f32::INFINITY, 204.0), [154.0, 160.0]);
        // The room of the note is there for the others.
        assert_eq!(widths(300.0, 190.0), [140.0, 156.0]);
    }

    #[test]
    fn a_tab_is_as_wide_as_it_is_whole_until_the_row_is_full() {
        let chosen = |room, whole: &[f32], on| fit(room, whole, on).widths;
        let widths = |room, whole: &[f32]| chosen(room, whole, None);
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
        assert_eq!(
            chosen(300.0, &[190.0, 65.0, 180.0], Some(2)),
            [TAB_MIN_WIDTH, 65.0, 180.0]
        );
        assert_eq!(widths(100.0, &[190.0, 65.0]), [100.0, 65.0]);
        assert_eq!(chosen(150.0, &[190.0, 240.0], Some(1)), [TAB_MIN_WIDTH, 150.0]);
        assert_eq!(widths(40.0, &[190.0, 65.0]), [TAB_HEIGHT, TAB_HEIGHT]);
    }

    /// A row of these tabs with so much room that begins with the tab at a place.
    fn scrolled(whole: &[f32], room: f32, first: usize) -> Unseen {
        Unseen {
            places: fit(room, whole, None),
            first,
            ..Unseen::default()
        }
    }

    #[test]
    fn a_tab_that_shows_in_part_is_out_of_sight() {
        let row = |first| scrolled(&[86.0, 94.0, 65.0, 105.0], 200.0, first);
        assert_eq!([0, 1, 2].map(|first| row(first).seen()), [0..2, 1..3, 2..4]);
        assert_eq!(row(1).counts(), (1, 1));
        // The row is scrolled no further than until the last ones fit.
        assert_eq!(row(3).seen(), 2..4);
        assert_eq!(scrolled(&[86.0], 25.0, 0).seen(), 0..1);
        // While it moves it is on its way to the nearest one: these begin at 0, 90, 188 and 257.
        assert_eq!(
            [0.0, 40.0, 50.0, 140.0, 257.0].map(|x| row(0).places.nearest(x, 0..=3)),
            [0, 0, 1, 2, 3]
        );
    }

    #[test]
    fn choosing_a_tab_does_not_change_its_width() {
        let make = |on: usize| -> Vec<Tab> {
            [60.0, 70.0, 50.0]
                .into_iter()
                .enumerate()
                .map(|(at, width)| Tab {
                    key: format!("tab-{at}"),
                    card: el(),
                    parts: vec![(width, el())],
                    note: None,
                    count: None,
                    close: Some(el()),
                    is_on: at == on,
                })
                .collect()
        };
        let widths = |room: f32, on: usize| Places::new(room, false, &make(on)).widths;
        for room in [300.0, 180.0] {
            let first = widths(room, 0);
            assert_eq!(widths(room, 1), first);
            assert_eq!(widths(room, 2), first);
        }
    }

    #[test]
    fn what_shows_follows_the_places_of_the_tabs() {
        // A tab's width changes (for instance when a badge count grows or shrinks).
        let before = [80.0, 105.0, 100.0, 110.0, 90.0, 110.0];
        let after = [100.0, 105.0, 100.0, 90.0, 90.0, 110.0];
        assert_eq!(scrolled(&before, 200.0, 0).seen(), 0..2);
        assert_eq!(scrolled(&after, 200.0, 0).seen(), 0..1);
        assert_eq!(
            scrolled(&after, 200.0, 0).after(&["a", "b", "c", "d", "e", "f"]).len(),
            5
        );
        // Both are as wide as the row, which gets wider and narrower with the button beside it.
        assert_eq!(
            [100.0, 68.0].map(|room| scrolled(&[150.0, 150.0], room, 1).seen()),
            [1..2, 1..2]
        );
    }

    #[test]
    fn the_chosen_tab_shows_after_others_came_or_went() {
        let places = |room, keys: &[&str], whole: &[f32]| Places {
            keys: keys.iter().map(|key| (*key).to_string()).collect(),
            ..fit(room, whole, None)
        };
        let mut row = Unseen {
            places: places(104.0, &["agents"], &[85.0]),
            ..Unseen::default()
        };
        // Another one is dropped before the only one and chosen, where there is room for one.
        row.moved_to(places(70.0, &["issues", "agents"], &[81.0, 85.0]));
        assert_eq!((row.first, row.showing(0)), (1, 0));
        // One before those that show goes away.
        row.moved_to(places(70.0, &["agents"], &[85.0]));
        assert_eq!((row.first, row.showing(0)), (0, 0));
        let row = |first| scrolled(&[86.0, 94.0, 65.0, 105.0], 200.0, first);
        assert_eq!([0, 1, 2, 3].map(|at| row(0).showing(at)), [0, 0, 1, 2]);
        assert_eq!([0, 1, 2, 3].map(|at| row(2).showing(at)), [0, 1, 2, 2]);
    }

    #[test]
    fn a_row_that_is_drawn_twice_stays_the_same_at_every_width() {
        // The row after one more drawing, with what the lists that stood beside it have left of this width.
        let again = |row: &Unseen, wide: f32, lists: usize, names: &[f32], on: usize| {
            let tabs = names.iter().enumerate().map(|(at, width)| Tab {
                key: at.to_string(),
                card: el(),
                parts: vec![(*width, el())],
                note: None,
                count: None,
                close: Some(el()),
                is_on: at == on,
            });
            let tabs: Vec<Tab> = tabs.collect();
            let (before, after) = row.counts();
            let stood = (usize::from(before > 0) + usize::from(after > 0)).min(lists);
            let is_tight = is_tight(wide, lists, tabs.len());
            let mut next = row.clone();
            next.moved_to(Places::new(wide - LIST * stood as f32, is_tight, &tabs));
            next.first = next.showing(on);
            next
        };
        for names in [&[150.0, 150.0][..], &[30.0, 140.0, 60.0], &[20.0, 20.0, 90.0, 180.0]] {
            for (on, lists) in (0..names.len()).flat_map(|on| [(on, 1), (on, 2)]) {
                let mut row = Unseen::default();
                // Somebody drags the edge out and back.
                for wide in (60..=260_u16).chain((60..=260).rev()) {
                    let wide = f32::from(wide);
                    for _ in 0..3 {
                        row = again(&row, wide, lists, names, on);
                    }
                    let twice = again(&row, wide, lists, names, on);
                    assert_eq!(
                        twice, row,
                        "{names:?}, the one at {on} chosen, {lists} lists, {wide} wide"
                    );
                }
            }
        }
    }

    #[test]
    fn a_tab_goes_where_it_is_dropped_between_two_others() {
        let row = Unseen {
            left: 200.0,
            ..scrolled(&[100.0, 60.0, 140.0], 308.0, 0)
        };
        assert_eq!(
            [0.0, 240.0, 260.0, 320.0, 340.0, 450.0, 900.0].map(|x| row.gap_at(x, 3)),
            [0, 0, 1, 1, 2, 3, 3]
        );
        // The tab of the start page is the last one, and nothing goes after it.
        assert_eq!(row.gap_at(900.0, 2), 2);
    }

    #[test]
    fn a_tab_is_dropped_beside_one_that_shows() {
        let row = |first| scrolled(&[100.0, 110.0, 100.0], 200.0, first);
        let gaps = |first| [0.0, 60.0, 180.0].map(|x| row(first).gap_at(x, 3));
        let line = |first, gap| {
            let gap = Some(gap);
            Unseen { gap, ..row(first) }.line_at()
        };
        // The first one shows alone, then the second one.
        assert_eq!(gaps(0), [0, 1, 1]);
        assert_eq!([0, 1].map(|gap| line(0, gap)), [Some(0.0), Some(101.0)]);
        assert_eq!(gaps(1), [1, 2, 2]);
        assert_eq!([1, 2].map(|gap| line(1, gap)), [Some(104.0), Some(215.0)]);
    }

    #[test]
    fn close_button_shares_end_room_without_covering_name() {
        use rune::{Cx, icon};
        use rune_kit::KitCx as _;
        use vibest_kernel::{Builder, testing::Window};

        static SELECTED: Slot<usize> = Slot::new();
        fn register(app: &mut Builder) {
            app.slot(&crate::look::LOOK).slot(&ROWS).slot(&SELECTED);
        }
        fn view(app: &App, cx: &mut Cx<App>) -> El {
            crate::look::wear(app, cx, |cx| {
                let (k, on) = (cx.kit(), app[&SELECTED]);
                let p = k.ext::<Palette>();
                let tab = |at, key: &str, words: &str, count: Option<&str>| Tab {
                    key: key.into(),
                    card: row().on_press(move |app: &mut App| app[&SELECTED] = at),
                    parts: vec![
                        (SIZE_ICON, icon(&icons::PULL_REQUEST, SIZE_ICON)),
                        name(words, crate::style::TAB_TYPOGRAPHY, p.foreground, &p),
                    ],
                    note: None,
                    count: count.map(|n| (written(n, TEXT_XS), text(n).key("count").font(TEXT_XS))),
                    close: Some(close_button(format!("{key}-close"), "Close tab", |_| {}, &k)),
                    is_on: on == at,
                };
                let tabs = vec![tab(0, "prs", "PRs", None), tab(1, "issues", "Issues", Some("3"))];
                strip(app, "strip", Places::new(400.0, false, &tabs), tabs, &p).0
            })
        }

        let mut rt = Window::new(App::new(&[register]), view, (420.0, 60.0));
        rt.settle();
        let w = |rt: &Window<App>, k| rt.element(k).unwrap().rect[2];
        let op = |rt: &Window<App>, k| rt.element(k).unwrap().opacity;
        let (prs_w, issues_w) = (w(&rt, "prs"), w(&rt, "issues"));
        let prs_name = rt
            .elements()
            .into_iter()
            .find(|e| e.text.as_deref() == Some("PRs"))
            .unwrap()
            .rect;
        let prs_close = rt.element("prs-close").unwrap();
        assert_eq!(prs_close.opacity, 1.0);
        assert!(prs_name[0] + prs_name[2] <= prs_close.rect[0]);
        assert_eq!((op(&rt, "count"), op(&rt, "issues-close")), (1.0, 0.0));

        let r = rt.element("issues").unwrap().rect;
        let (x, y) = (r[0] + r[2] / 2.0, r[1] + r[3] / 2.0);
        rt.pointer_move(x, y);
        rt.settle();
        assert_eq!((op(&rt, "count"), op(&rt, "issues-close")), (0.0, 1.0));

        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.pointer_move(400.0, 50.0);
        rt.settle();
        assert_eq!((w(&rt, "prs"), w(&rt, "issues")), (prs_w, issues_w));
        assert_eq!(op(&rt, "issues-close"), 1.0);
        assert!(!rt.has_element("count"));
    }
}
