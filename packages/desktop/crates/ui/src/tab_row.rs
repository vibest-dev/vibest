//! From features/panes/src/tabs.rs at 052e32768; changed: for every row of tabs.
//!
//! A row of tabs that may not all fit: it scrolls, keeps the chosen tab in view, and lists those out of sight in menus
//! beside it. What is dragged goes between two of its tabs.

use std::any::Any;
use std::collections::HashMap;

use rune::{El, PayloadHover, PayloadHoverPhase, PointerEvent, ScrollPos, ScrollSource, Tx, el};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit};
use vibest_kernel::{App, Slot};
use vibest_state::panel_tabs::PANEL_TAB_GAP;
use vibest_state::project_tabs::out_of_sight;

use crate::style::TAB_HEIGHT;
use crate::theme::Palette;

/// How thick the line is where a tab goes.
const LINE: f32 = 2.0;

/// How wide each of these tabs is, and their row. As many show as fit at about their `usual` width, and share the room up
/// to that width. What they leave stays free, so that the others are out of sight whole.
pub fn short_tabs(room: f32, tabs: usize, usual: f32) -> (f32, f32) {
    let fit = ((room + PANEL_TAB_GAP) / (usual + PANEL_TAB_GAP)).round();
    let showing = fit.max(1.0).min(tabs as f32);
    let share = (room + PANEL_TAB_GAP) / showing - PANEL_TAB_GAP;
    let width = share.floor().clamp(TAB_HEIGHT, usual);
    let row = showing * (width + PANEL_TAB_GAP) - PANEL_TAB_GAP;
    (width, row.max(0.0))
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
    /// The place between the tabs that is nearest a point of the window: 0 before the first one.
    fn gap_at(&self, x: f32, tabs: usize, step: f32) -> usize {
        // The bar extends past the scrolled strip at both ends.
        if x < self.left {
            return 0;
        }
        if x > self.left + self.width {
            return tabs;
        }
        let at = (x - self.left + self.offset) / step;
        (at.round().max(0.0) as usize).min(tabs)
    }

    /// The line where the tab that is dragged now goes, in a row `wide` with one tab `step` after the other.
    pub fn line(&self, step: f32, wide: f32, p: &Palette) -> Option<El> {
        let x = self.gap? as f32 * step - (PANEL_TAB_GAP + LINE) / 2.0;
        let line = el().key("drop-line").absolute(x.clamp(0.0, wide - LINE), 0.0);
        Some(line.size(LINE, TAB_HEIGHT).radius(LINE / 2.0).fill(p.foreground))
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

/// Makes the row with this key scroll. Tab after tab stands `step` further. `chosen` is the key and the place of the tab
/// that stays in view.
pub fn scrolls(row: El, key: &str, tabs: usize, step: f32, chosen: Option<(String, usize)>) -> El {
    let (scrolled, laid_out) = (key.to_string(), key.to_string());
    let stays = chosen.clone();
    row.key(key)
        .scroll_x()
        .on_scroll_offset_state(move |app: &mut App, at: ScrollPos, tx: &mut Tx| {
            let now = out_of_sight(tabs, step, at.viewport[0], at.offset[0]);
            let row = app[&ROWS].entry(scrolled.clone()).or_default();
            row.offset = at.offset[0];
            // The row is about to be laid out with another width.
            if row.width != at.viewport[0] {
                return tx.live_only();
            }
            let passed = stays.as_ref().filter(|(_, tab)| *tab < now.0 || *tab + now.1 >= tabs);
            match at.source {
                ScrollSource::Direct | ScrollSource::Momentum => {
                    row.passed = passed.map(|(tab, _)| (tab.clone(), tabs, now.0))
                }
                ScrollSource::Programmatic if passed.is_none() => row.passed = None,
                _ => {}
            }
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
                    row.offset = *first as f32 * step;
                    tx.scroll_to_x(laid_out.as_str(), row.offset);
                }
                (_, Some(tab)) => tx.scroll_into_view_in(laid_out.as_str(), tab.as_str()),
                _ => {}
            }
            row.tabs = out_of_sight(tabs, step, width, row.offset);
        })
}

/// Lets `T` be dropped between the tabs of the row with this key, anywhere on the bar in which that stands. `offers` says
/// whether the row takes it, and `drop` gets the place: 0 before the first tab. The row draws [`Unseen::line`] until then.
pub fn takes_between<T: Any + Send + Sync>(
    bar: El,
    key: &str,
    tabs: usize,
    step: f32,
    offers: impl Fn(&App, &T) -> bool + 'static,
    drop: impl Fn(&mut App, &T, usize, &mut Tx) + 'static,
) -> El {
    let (hovered, dropped) = (key.to_string(), key.to_string());
    bar.accepts_payload(move |app: &App, moved| moved.downcast_ref::<T>().is_some_and(|moved| offers(app, moved)))
        .on_payload_hover(move |app: &mut App, hover: &PayloadHover, tx: &mut Tx| {
            let row = unseen(app, &hovered);
            let gap = hover.point().map(|at| row.gap_at(at.window_x, tabs, step));
            if row.gap != gap {
                app[&ROWS].entry(hovered.clone()).or_default().gap = gap;
            } else if hover.phase() == PayloadHoverPhase::Over {
                tx.live_only();
            }
        })
        .on_payload_drop_as(move |app: &mut App, moved: &T, at: PointerEvent, tx: &mut Tx| {
            let gap = unseen(app, &dropped).gap_at(at.window_x, tabs, step);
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
    fn as_many_tabs_as_fit_are_whole_and_leave_free_what_they_do_not_need() {
        assert_eq!(short_tabs(424.0, 2, 140.0), (140.0, 284.0));
        assert_eq!(short_tabs(424.0, 0, 140.0).1, 0.0);
        // Three of four and two of three that share the room, and two of four and one of two that leave some.
        assert_eq!(short_tabs(424.0, 4, 140.0), (138.0, 422.0));
        assert_eq!(short_tabs(270.0, 3, 140.0), (133.0, 270.0));
        assert_eq!(short_tabs(340.0, 4, 140.0), (140.0, 284.0));
        assert_eq!(short_tabs(190.0, 2, 140.0), (140.0, 140.0));
    }

    #[test]
    fn a_tab_goes_where_it_is_dropped_between_two_others() {
        let row = Unseen {
            left: 200.0,
            width: 150.0,
            offset: 50.0,
            ..Unseen::default()
        };
        // Three tabs of 100 points each, the first one half out of sight.
        assert_eq!(
            [0.0, 190.0, 210.0, 290.0, 310.0, 360.0, 900.0].map(|x| row.gap_at(x, 3, 100.0)),
            [0, 0, 1, 1, 2, 3, 3]
        );
    }
}
