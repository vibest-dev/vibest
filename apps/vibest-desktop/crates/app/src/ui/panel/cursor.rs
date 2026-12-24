//! The keyboard in a list that its page draws: up and down go from row to row, enter and space do what a click does.

use gpui_kit::{App, BoxShadow, FocusHandle, KeyDownEvent, ScrollHandle, Styled, Window, px};

use crate::style::{color, palette};

pub struct Cursor<T> {
    /// Of the element that holds the list. A click in it brings the keyboard here.
    pub focus: FocusHandle,
    /// Follows the row in a list that scrolls by itself.
    pub scroll: ScrollHandle,
    /// The row the next key starts from.
    pub at: Option<T>,
}

/// What a key does.
pub enum Pressed<T> {
    /// It goes to the row at this place.
    Moved(usize),
    Chosen(T),
}

impl<T: Clone + PartialEq> Cursor<T> {
    pub fn new(cx: &App) -> Self {
        Cursor {
            focus: cx.focus_handle().tab_stop(true),
            scroll: ScrollHandle::new(),
            at: None,
        }
    }

    /// None for a key that is not about the list.
    pub fn press(&mut self, event: &KeyDownEvent, rows: &[T], window: &Window) -> Option<Pressed<T>> {
        let keystroke = &event.keystroke;
        if !self.focus.is_focused(window) || keystroke.modifiers.modified() || rows.is_empty() {
            return None;
        }
        let place = self.at.as_ref().and_then(|at| rows.iter().position(|row| row == at));
        let next = match (keystroke.key.as_str(), place) {
            ("enter" | "space", Some(place)) => return Some(Pressed::Chosen(rows[place].clone())),
            ("down", Some(place)) => (place + 1).min(rows.len() - 1),
            ("down", None) => 0,
            ("up", Some(place)) => place.saturating_sub(1),
            ("up", None) => rows.len() - 1,
            _ => return None,
        };
        self.at = Some(rows[next].clone());
        self.scroll.scroll_to_item(next);
        Some(Pressed::Moved(next))
    }

    /// Draws a ring in the row the keyboard is on.
    pub fn mark<E: Styled>(&self, row: E, at: &T, window: &Window, cx: &App) -> E {
        if self.at.as_ref() != Some(at) || !self.focus.is_focused(window) || !window.last_input_was_keyboard() {
            return row;
        }
        ring(row, cx)
    }
}

/// Says that the keyboard is on this row.
pub fn ring<E: Styled>(row: E, cx: &App) -> E {
    let ring = BoxShadow::new(px(0.), px(0.), color(palette(cx).accent)).spread_radius(px(2.));
    row.shadow(vec![ring.inset()])
}
