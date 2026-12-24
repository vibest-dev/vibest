//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/vt.rs), Apache-2.0.
//! Changed by vibest: a file of its own.
//!
//! Selecting with the pointer and with keys.

use super::{CellPosition, SelectionPositions, Vt};
use ghostty_sys::*;
use std::ffi::c_void;

/// Units per pixel for selection gestures (see `select`).
const SUBPIXEL: f32 = 64.0;

#[derive(Clone, Copy)]
pub enum Select {
    Press,
    Drag,
    Release,
}

impl Vt {
    /// Feeds one mouse step of a selection gesture (cell + pixel position in the grid).
    /// Applies the resulting selection; a plain click clears it.
    pub fn select(&mut self, step: Select, col: u16, row: u16, x: f32, y: f32, cell_w: f32, height: f32) {
        unsafe {
            let mut r = GhosttyGridRef {
                size: std::mem::size_of::<GhosttyGridRef>(),
                ..Default::default()
            };
            let mut p = GhosttyPoint {
                tag: GHOSTTY_POINT_TAG_VIEWPORT,
                ..Default::default()
            };
            p.value.coordinate = GhosttyPointCoordinate {
                x: col.min(self.cols.saturating_sub(1)),
                y: row.min(self.rows.saturating_sub(1)) as u32,
            };
            if ghostty_terminal_grid_ref(self.term, p, &mut r) != GHOSTTY_SUCCESS {
                return;
            }
            // Ghostty takes the cell width as a whole number: at zoom a cell is
            // 9.75 px, and 9 put "the middle of a cell" in the wrong place, so
            // the highlight jumped between cells while dragging. Positions and
            // geometry go in 1/64 px, where the width stays exact.
            let pos = GhosttySurfacePosition {
                x: (x * SUBPIXEL) as f64,
                y: (y * SUBPIXEL) as f64,
            };
            let e = match step {
                Select::Press => self.press,
                Select::Drag => self.drag,
                Select::Release => self.release,
            };
            ghostty_selection_gesture_event_set(
                e,
                GHOSTTY_SELECTION_GESTURE_EVENT_OPT_REF,
                &r as *const _ as *const c_void,
            );
            ghostty_selection_gesture_event_set(
                e,
                GHOSTTY_SELECTION_GESTURE_EVENT_OPT_POSITION,
                &pos as *const _ as *const c_void,
            );
            match step {
                Select::Press => {
                    let now = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_nanos() as u64)
                        .unwrap_or(0);
                    ghostty_selection_gesture_event_set(
                        e,
                        GHOSTTY_SELECTION_GESTURE_EVENT_OPT_TIME_NS,
                        &now as *const _ as *const c_void,
                    );
                    // The platform's own double-click interval is not known here.
                    let interval = 500_000_000u64;
                    let distance = f64::from(4.0 * SUBPIXEL);
                    ghostty_selection_gesture_event_set(
                        e,
                        GHOSTTY_SELECTION_GESTURE_EVENT_OPT_REPEAT_INTERVAL_NS,
                        &interval as *const _ as *const c_void,
                    );
                    ghostty_selection_gesture_event_set(
                        e,
                        GHOSTTY_SELECTION_GESTURE_EVENT_OPT_REPEAT_DISTANCE,
                        &distance as *const _ as *const c_void,
                    );
                }
                Select::Drag => {
                    let g = GhosttySelectionGestureGeometry {
                        columns: self.cols as u32,
                        cell_width: (cell_w.max(1.0) * SUBPIXEL).round() as u32,
                        padding_left: 0,
                        screen_height: (height.max(1.0) * SUBPIXEL).round() as u32,
                    };
                    ghostty_selection_gesture_event_set(
                        e,
                        GHOSTTY_SELECTION_GESTURE_EVENT_OPT_GEOMETRY,
                        &g as *const _ as *const c_void,
                    );
                }
                Select::Release => {}
            }
            let mut sel = GhosttySelection {
                size: std::mem::size_of::<GhosttySelection>(),
                ..Default::default()
            };
            match ghostty_selection_gesture_event(self.gesture, self.term, e, &mut sel) {
                GHOSTTY_SUCCESS => {
                    ghostty_terminal_set(
                        self.term,
                        GHOSTTY_TERMINAL_OPT_SELECTION,
                        &sel as *const _ as *const c_void,
                    );
                }
                _ if matches!(step, Select::Press) => {
                    ghostty_terminal_set(self.term, GHOSTTY_TERMINAL_OPT_SELECTION, std::ptr::null());
                }
                _ => {}
            }
        }
    }

    pub(super) fn cursor_position(&self) -> Option<CellPosition> {
        let (mut col, mut row) = (0u16, 0u16);
        unsafe {
            ghostty_terminal_get(
                self.term,
                GHOSTTY_TERMINAL_DATA_CURSOR_X,
                &mut col as *mut _ as *mut c_void,
            );
            ghostty_terminal_get(
                self.term,
                GHOSTTY_TERMINAL_DATA_CURSOR_Y,
                &mut row as *mut _ as *mut c_void,
            );
        }
        let reference = self.grid_ref(GHOSTTY_POINT_TAG_ACTIVE, col, row as u32)?;
        self.cell_position(&reference)
    }

    fn cell_position(&self, reference: &GhosttyGridRef) -> Option<CellPosition> {
        let mut point = GhosttyPointCoordinate::default();
        (unsafe { ghostty_terminal_point_from_grid_ref(self.term, reference, GHOSTTY_POINT_TAG_SCREEN, &mut point) }
            == GHOSTTY_SUCCESS)
            .then_some(CellPosition {
                row: point.y,
                col: point.x,
            })
    }

    fn selection(&self) -> Option<GhosttySelection> {
        let mut selection = GhosttySelection {
            size: std::mem::size_of::<GhosttySelection>(),
            ..Default::default()
        };
        (unsafe {
            ghostty_terminal_get(
                self.term,
                GHOSTTY_TERMINAL_DATA_SELECTION,
                &mut selection as *mut _ as *mut c_void,
            )
        } == GHOSTTY_SUCCESS)
            .then_some(selection)
    }

    pub fn selection_positions(&self) -> Option<SelectionPositions> {
        let selection = self.selection()?;
        Some(SelectionPositions {
            start: self.cell_position(&selection.start)?,
            end: self.cell_position(&selection.end)?,
        })
    }

    /// Selects the cell, word or line at `at`, or at the cursor.
    pub fn select_at(&mut self, at: Option<CellPosition>, mode: &str) -> Result<(), String> {
        let at = at
            .or_else(|| self.cursor_position())
            .ok_or("The cursor is nowhere on the screen")?;
        let reference = self
            .grid_ref(GHOSTTY_POINT_TAG_SCREEN, at.col, at.row)
            .ok_or("That cell is outside the screen and history")?;
        let mut selection = GhosttySelection {
            size: std::mem::size_of::<GhosttySelection>(),
            start: reference,
            end: reference,
            ..Default::default()
        };
        let result = match mode {
            "cell" => GHOSTTY_SUCCESS,
            "word" => {
                let options = GhosttyTerminalSelectWordOptions {
                    size: std::mem::size_of::<GhosttyTerminalSelectWordOptions>(),
                    ref_: reference,
                    ..Default::default()
                };
                unsafe { ghostty_terminal_select_word(self.term, &options, &mut selection) }
            }
            "line" => {
                let options = GhosttyTerminalSelectLineOptions {
                    size: std::mem::size_of::<GhosttyTerminalSelectLineOptions>(),
                    ref_: reference,
                    semantic_prompt_boundary: true,
                    ..Default::default()
                };
                unsafe { ghostty_terminal_select_line(self.term, &options, &mut selection) }
            }
            _ => return Err("The selection is a cell, word or line".into()),
        };
        if result == GHOSTTY_NO_VALUE {
            self.clear_selection();
            return Ok(());
        }
        if result != GHOSTTY_SUCCESS {
            return Err("That cell could not be selected".into());
        }
        unsafe {
            ghostty_terminal_set(
                self.term,
                GHOSTTY_TERMINAL_OPT_SELECTION,
                &selection as *const _ as *const c_void,
            );
        }
        Ok(())
    }

    pub fn reset_selection_gesture(&mut self) {
        unsafe { ghostty_selection_gesture_reset(self.gesture, self.term) };
    }

    /// Moves the selection's end to a viewport cell, keeping its start (Shift+click).
    /// Returns false when there is no selection to extend.
    pub fn extend_selection(&mut self, col: u16, row: u16) -> bool {
        let Some(mut selection) = self.selection() else {
            return false;
        };
        let mut p = GhosttyPoint {
            tag: GHOSTTY_POINT_TAG_VIEWPORT,
            ..Default::default()
        };
        p.value.coordinate = GhosttyPointCoordinate {
            x: col.min(self.cols.saturating_sub(1)),
            y: row.min(self.rows.saturating_sub(1)) as u32,
        };
        let mut end = GhosttyGridRef {
            size: std::mem::size_of::<GhosttyGridRef>(),
            ..Default::default()
        };
        if unsafe { ghostty_terminal_grid_ref(self.term, p, &mut end) } != GHOSTTY_SUCCESS {
            return false;
        }
        selection.end = end;
        unsafe {
            ghostty_terminal_set(
                self.term,
                GHOSTTY_TERMINAL_OPT_SELECTION,
                &selection as *const _ as *const c_void,
            )
        };
        true
    }

    pub fn adjust_selection(&mut self, direction: &str) -> Result<(), String> {
        let adjustment =
            match direction {
                "left" => GHOSTTY_SELECTION_ADJUST_LEFT,
                "right" => GHOSTTY_SELECTION_ADJUST_RIGHT,
                "up" => GHOSTTY_SELECTION_ADJUST_UP,
                "down" => GHOSTTY_SELECTION_ADJUST_DOWN,
                "page_up" => GHOSTTY_SELECTION_ADJUST_PAGE_UP,
                "page_down" => GHOSTTY_SELECTION_ADJUST_PAGE_DOWN,
                "home" => GHOSTTY_SELECTION_ADJUST_HOME,
                "end" => GHOSTTY_SELECTION_ADJUST_END,
                "line_start" => GHOSTTY_SELECTION_ADJUST_BEGINNING_OF_LINE,
                "line_end" => GHOSTTY_SELECTION_ADJUST_END_OF_LINE,
                _ => return Err(
                    "The selection moves left, right, up, down, page_up, page_down, home, end, line_start or line_end"
                        .into(),
                ),
            };
        let mut selection = self.selection().ok_or("Nothing is selected")?;
        if unsafe { ghostty_terminal_selection_adjust(self.term, &mut selection, adjustment) } != GHOSTTY_SUCCESS {
            return Err("The selection could not move".into());
        }
        // Convert before installing the snapshot: any mutating call invalidates its refs.
        let end = self
            .cell_position(&selection.end)
            .ok_or("selection end is outside the screen")?;
        unsafe {
            ghostty_terminal_set(
                self.term,
                GHOSTTY_TERMINAL_OPT_SELECTION,
                &selection as *const _ as *const c_void,
            );
        }
        self.follow_selection_row(end.row);
        Ok(())
    }

    fn follow_selection_row(&mut self, row: u32) {
        let scrollbar = self.scrollbar();
        let row = u64::from(row);
        if row < scrollbar.offset {
            self.scroll_to_row(row as usize);
        } else if row >= scrollbar.offset.saturating_add(scrollbar.len) {
            self.scroll_to_row(row.saturating_sub(scrollbar.len.saturating_sub(1)) as usize);
        }
    }

    /// Select the active screen and its history without formatting or copying text.
    pub fn select_all(&mut self) {
        let mut selection = GhosttySelection {
            size: std::mem::size_of::<GhosttySelection>(),
            ..Default::default()
        };
        unsafe {
            if ghostty_terminal_select_all(self.term, &mut selection) == GHOSTTY_SUCCESS {
                ghostty_terminal_set(
                    self.term,
                    GHOSTTY_TERMINAL_OPT_SELECTION,
                    &selection as *const _ as *const c_void,
                );
            } else {
                self.clear_selection();
            }
        }
    }

    /// The selected text, if anything is selected.
    pub fn selection_text(&self) -> Option<String> {
        unsafe {
            let opts = GhosttyTerminalSelectionFormatOptions {
                size: std::mem::size_of::<GhosttyTerminalSelectionFormatOptions>(),
                emit: GHOSTTY_FORMATTER_FORMAT_PLAIN,
                unwrap: true,
                trim: true,
                ..Default::default()
            };
            let mut ptr: *mut u8 = std::ptr::null_mut();
            let mut len = 0usize;
            if ghostty_terminal_selection_format_alloc(self.term, std::ptr::null(), opts, &mut ptr, &mut len)
                != GHOSTTY_SUCCESS
            {
                return None;
            }
            if ptr.is_null() {
                return None;
            }
            let text = String::from_utf8_lossy(std::slice::from_raw_parts(ptr, len)).into_owned();
            ghostty_free(std::ptr::null(), ptr, len);
            (!text.is_empty()).then_some(text)
        }
    }

    pub fn clear_selection(&mut self) {
        unsafe { ghostty_terminal_set(self.term, GHOSTTY_TERMINAL_OPT_SELECTION, std::ptr::null()) };
    }
}
