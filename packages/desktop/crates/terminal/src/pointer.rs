//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/terminal.rs), Apache-2.0.
//! Changed by vibest: a file of its own, and the terminal's thread decides who gets the mouse, not the window's.
//!
//! The mouse over a terminal: the program's, a selection, a link, or a way through the history.

use std::time::{Duration, Instant};

use ghostty_sys::*;

use crate::bidi::{bidi_row, bidi_shift_x};
use crate::connection::Connection;
use crate::files;
use crate::keys::{Mods, mouse_mods};
use crate::links::{self, Target};
use crate::session::{Event, Fit};
use crate::vt::{LinkScan, Select, Spans, Vt};
use crate::worker::Worker;

/// How often a selection held outside the screen scrolls it.
const SELECTION_SCROLLS: Duration = Duration::from_millis(50);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Button {
    Left,
    Middle,
    Right,
}

/// A place in points, from the corner of the first cell.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct At {
    pub x: f32,
    pub y: f32,
}

/// Movement of the wheel or of the fingers; up and to the left is more than zero.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Turn {
    Notches { x: f32, y: f32 },
    Points { x: f32, y: f32 },
}

/// A way through the history.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Scroll {
    Lines(isize),
    Pages(f64),
    Top,
    Bottom,
    /// To the row that is this many from the top of the history.
    Row(usize),
}

struct Selecting {
    at: At,
    /// It moves the end of the selection there was.
    extends: bool,
    scrolls: Instant,
}

#[derive(Default)]
pub(crate) struct Pointer {
    /// The buttons whose press this terminal took.
    down: Vec<Button>,
    selecting: Option<Selecting>,
    over: Option<At>,
    mods: Mods,
    /// Movement that was not enough for a line or a column yet.
    rest: (f32, f32),
}

impl Pointer {
    pub(crate) fn scrolls_at(&self) -> Option<Instant> {
        self.selecting.as_ref().map(|selecting| selecting.scrolls)
    }

    /// The terminal under it is a new one.
    pub(crate) fn let_go(&mut self) {
        self.down.clear();
        self.selecting = None;
    }

    /// Whether this terminal takes the event: a held button belongs to the terminal that got the press.
    fn track(&mut self, action: GhosttyMouseAction, button: Option<Button>) -> bool {
        let Some(button) = button else { return true };
        if action == GHOSTTY_MOUSE_ACTION_PRESS {
            if !self.down.contains(&button) {
                self.down.push(button);
            }
        } else if !self.down.contains(&button) {
            return false;
        } else if action == GHOSTTY_MOUSE_ACTION_RELEASE {
            self.down.retain(|down| *down != button);
        }
        true
    }
}

impl Worker {
    pub(crate) fn pressed(&mut self, button: Button, clicks: u32, at: At, mods: Mods) {
        self.pointer.mods = mods;
        if button != Button::Left {
            self.mouse(GHOSTTY_MOUSE_ACTION_PRESS, Some(button), at, mods);
            return;
        }
        self.request_fit();
        if mods.follows_links()
            && let Some((link, _)) = self.link_at(at)
        {
            self.shared.tell(link);
        } else if self.mouse(GHOSTTY_MOUSE_ACTION_PRESS, Some(button), at, mods) {
            // The program took the click: the old selection ends, so a copy can't repeat it.
            self.clear_selection();
        } else {
            self.start_selection(at, mods.shift && clicks <= 1);
        }
    }

    pub(crate) fn moved(&mut self, button: Option<Button>, at: At, mods: Mods) {
        self.pointer.over = Some(at);
        self.modifiers(mods);
        if mods.follows_links() {
            self.changed = true;
        }
        if self.pointer.selecting.is_none() {
            self.mouse(GHOSTTY_MOUSE_ACTION_MOTION, button, at, mods);
        } else if button == Some(Button::Left) {
            self.select(Select::Drag, at);
        } else {
            self.finish_selection(at);
        }
    }

    pub(crate) fn released(&mut self, button: Button, at: At, mods: Mods) {
        if button == Button::Left && self.pointer.selecting.is_some() {
            self.finish_selection(at);
        } else if self.pointer.down.contains(&button) {
            self.mouse(GHOSTTY_MOUSE_ACTION_RELEASE, Some(button), at, mods);
        }
    }

    pub(crate) fn left(&mut self) {
        self.pointer.over = None;
        self.changed |= self.pointer.mods.follows_links();
    }

    pub(crate) fn modifiers(&mut self, mods: Mods) {
        let followed = std::mem::replace(&mut self.pointer.mods, mods).follows_links();
        self.changed |= self.pointer.over.is_some() && followed != mods.follows_links();
    }

    pub(crate) fn wheel(&mut self, turn: Turn, starts: bool, at: At, mods: Mods) {
        let Some(fit) = self.fit else { return };
        let (cols, rows) = (self.vt.cols, self.vt.rows);
        let steps = scroll_delta_steps(
            &mut self.pointer.rest,
            turn,
            starts,
            fit.cell,
            (cols, rows),
            self.look.scroll_speed,
        );
        if self.vt.mouse_tracking() {
            let ((x, y), size) = self.mouse_at(fit, at);
            let bytes = scroll_mouse_bytes(&mut self.vt, steps, mods, x, y, size);
            self.input(&bytes);
            return;
        }
        if steps.1 == 0 {
            return;
        }
        if self.vt.alt_screen() {
            let key = if steps.1 > 0 {
                GHOSTTY_KEY_ARROW_UP
            } else {
                GHOSTTY_KEY_ARROW_DOWN
            };
            let bytes = self.vt.encode_key(key, 0, 0, None, None);
            self.input(&bytes.repeat(steps.1.unsigned_abs() as usize));
        } else {
            self.scroll(Scroll::Lines(-(steps.1 as isize)));
        }
    }

    pub(crate) fn scroll(&mut self, to: Scroll) {
        match to {
            Scroll::Lines(lines) => self.vt.scroll_viewport(lines),
            Scroll::Pages(pages) => self.vt.scroll_viewport(pages_to_lines(pages, self.vt.rows)),
            Scroll::Top => self.vt.scroll_to_top(),
            Scroll::Bottom => self.vt.scroll_to_bottom(),
            Scroll::Row(row) => self.vt.scroll_to_row(row),
        }
        self.changed = true;
    }

    /// Sends a mouse event to a program that tracks the mouse. Returns whether it did
    /// (Shift keeps the mouse for selecting and the menu).
    fn mouse(&mut self, action: GhosttyMouseAction, button: Option<Button>, at: At, mods: Mods) -> bool {
        if !self.pointer.track(action, button) || !self.vt.mouse_tracking() || mods.shift {
            return false;
        }
        let Some(fit) = self.fit else { return false };
        let ((mut x, y), size) = self.mouse_at(fit, at);
        // The program reports cells as it laid them out, not as they show reordered.
        if self.look.right_to_left
            && let Some(cells) = self.vt.viewport_row((y / size.3) as u16)
        {
            x = bidi_shift_x(&cells, x, size.2, false);
        }
        let encoded = button.map(|button| match button {
            Button::Left => GHOSTTY_MOUSE_BUTTON_LEFT,
            Button::Middle => GHOSTTY_MOUSE_BUTTON_MIDDLE,
            Button::Right => GHOSTTY_MOUSE_BUTTON_RIGHT,
        });
        let any = !self.pointer.down.is_empty();
        let bytes = self.vt.encode_mouse(action, encoded, mouse_mods(mods), x, y, size, any);
        if action != GHOSTTY_MOUSE_ACTION_MOTION || button.is_some() {
            self.input(&bytes);
        } else if let Connection::Attached(viewer) = &self.connection {
            // Unpressed pointer motion keeps the normal output pacing.
            viewer.core.input(viewer.channel, &bytes);
        }
        true
    }

    /// A pointer position and the grid for mouse reports, in device pixels (SGR-pixels mode reports pixels, as in Ghostty).
    fn mouse_at(&self, fit: Fit, at: At) -> ((f32, f32), (u32, u32, f32, f32)) {
        let scale = fit.scale;
        (
            (at.x.max(0.0) * scale, at.y.max(0.0) * scale),
            (
                self.vt.cols.into(),
                self.vt.rows.into(),
                fit.cell.0 * scale,
                fit.cell.1 * scale,
            ),
        )
    }

    /// Where the link under the pointer shows, while the key that follows it is down.
    pub(crate) fn link_shown(&self) -> Spans {
        self.pointer
            .over
            .filter(|_| self.pointer.mods.follows_links())
            .and_then(|at| self.link_at(at))
            .map(|(_, spans)| spans)
            .unwrap_or_default()
    }

    /// The link there, as what following it tells the window, and where it shows.
    fn link_at(&self, at: At) -> Option<(Event, Spans)> {
        let (width, height) = self.fit?.cell;
        let (mut col, row) = ((at.x.max(0.0) / width) as u16, (at.y.max(0.0) / height) as u16);
        // The link is in logical columns, the pointer in visual ones.
        if self.look.right_to_left
            && let Some(cells) = self.vt.viewport_row(row)
            && let Some(visual) = bidi_row(&cells)
            && let Some(&logical) = visual.map.get(usize::from(col))
        {
            col = logical as u16;
        }
        let remote = files::remote(&self.place.address);
        let resolve = |text: &str| links::resolve(text, self.folder.as_deref(), remote);
        let leads = |text: &str, target| match target {
            Target::Url => Event::Url(text.into()),
            Target::File => Event::File(vec![text.into()]),
        };
        let mut link = None;
        // Every way a path reads, for its own machine to say which one is there.
        let mut readings: Vec<String> = Vec::new();
        let hit = self.vt.link_at(col, row, |text, at, scan| {
            let path = links::find(text, at);
            if let Some(range) = path.clone() {
                let found = resolve(&text[range.clone()]);
                if let Some(target) = found.filter(|target| scan == LinkScan::Plain || *target == Target::File) {
                    if target == Target::File {
                        readings.push(text[range.clone()].to_owned());
                    }
                    link = Some(leads(&text[range.clone()], target));
                    return Some(range);
                }
            }
            if scan == LinkScan::Plain
                && let Some(range) = links::word(text, at)
                && let Some(address) = links::terminal_address(
                    &text[range.clone()],
                    &self.place.address,
                    self.others.iter().map(String::as_str),
                )
            {
                link = Some(Event::Terminal(address));
                return Some(range);
            }
            // A file may be on another machine, or in the project's folder: what reads like a path is a link, and the
            // click says which file is there. A line that is a web or a terminal's address by itself stays that.
            if matches!(link, Some(Event::Url(_) | Event::Terminal(_))) {
                return None;
            }
            let range = path.filter(|range| resolve(&text[range.clone()]).is_none())?;
            readings.push(text[range.clone()].to_owned());
            link = Some(leads(&text[range.clone()], Target::File));
            Some(range)
        })?;
        // OSC 8 bypasses text detection. The URI is already the full destination, and one that is no address is a path,
        // whether or not it is found from here.
        let mut link = link.unwrap_or_else(|| leads(&hit.target, resolve(&hit.target).unwrap_or(Target::File)));
        if let Event::File(paths) = &mut link
            && !readings.is_empty()
        {
            readings.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
            readings.dedup();
            *paths = readings;
        }
        Some((link, hit.spans))
    }

    /// Starts a mouse selection. With `extends` (a single Shift+click) and a selection on
    /// screen, the press moves that selection's end instead, as in Terminal.app.
    fn start_selection(&mut self, at: At, extends: bool) {
        let extends = extends && self.vt.selection_positions().is_some();
        if extends {
            // This press bypasses the normal gesture, so end its click sequence.
            self.vt.reset_selection_gesture();
        }
        self.pointer.selecting = Some(Selecting {
            at,
            extends,
            scrolls: Instant::now() + SELECTION_SCROLLS,
        });
        self.select(Select::Press, at);
    }

    fn finish_selection(&mut self, at: At) {
        self.select(Select::Release, at);
        self.pointer.selecting = None;
        self.pointer.down.retain(|down| *down != Button::Left);
        if self.look.copy_on_select {
            self.copy();
        }
    }

    /// The terminal went out of sight with the button held.
    pub(crate) fn give_up_selecting(&mut self) {
        if self.pointer.selecting.is_some() {
            self.pointer.let_go();
            self.clear_selection();
        }
    }

    /// Scrolls towards a pointer that holds a selection outside the screen.
    pub(crate) fn scroll_selection(&mut self, now: Instant) {
        let Some(fit) = self.fit else { return };
        let Some(selecting) = self
            .pointer
            .selecting
            .as_mut()
            .filter(|selecting| now >= selecting.scrolls)
        else {
            return;
        };
        selecting.scrolls = now + SELECTION_SCROLLS;
        let at = selecting.at;
        let lines = selection_scroll_lines(at.y, fit.cell.1, self.vt.rows);
        if lines != 0 {
            self.vt.scroll_viewport(lines);
            self.select(Select::Drag, at);
        }
    }

    fn select(&mut self, step: Select, at: At) {
        let (Some(fit), Some(selecting)) = (self.fit, &mut self.pointer.selecting) else {
            return;
        };
        selecting.at = at;
        let extends = selecting.extends;
        let (width, height) = fit.cell;
        let (x, y) = (at.x.max(0.0), at.y.max(0.0));
        let row = (y / height) as u16;
        // A right-to-left row shows its cells reordered: the pointer is over a visual
        // column, the selection wants the logical cell shown there. The row is read
        // from the screen now, as the autoscroll tick has just moved it.
        let x = if self.look.right_to_left
            && let Some(cells) = self.vt.viewport_row(row.min(self.vt.rows.saturating_sub(1)))
        {
            bidi_shift_x(&cells, x, width, true)
        } else {
            x
        };
        let col = (x / width) as u16;
        if extends {
            self.vt.extend_selection(col, row);
        } else {
            let bottom = height * f32::from(self.vt.rows);
            self.vt.select(step, col, row, x, y, width, bottom);
        }
        self.changed = true;
    }
}

fn pages_to_lines(pages: f64, rows: u16) -> isize {
    (pages * f64::from(rows)).round() as isize
}

fn selection_scroll_lines(y: f32, cell_height: f32, rows: u16) -> isize {
    let height = cell_height * rows as f32;
    let outside = if y < 0.0 {
        y
    } else if y >= height {
        y - height + 1.0
    } else {
        return 0;
    };
    (outside / cell_height).abs().ceil().clamp(1.0, 5.0) as isize * if outside < 0.0 { -1 } else { 1 }
}

fn scroll_delta_steps(
    rest: &mut (f32, f32),
    turn: Turn,
    starts: bool,
    cell: (f32, f32),
    (cols, rows): (u16, u16),
    speed: f32,
) -> (i32, i32) {
    match turn {
        // As in Ghostty, a sideways notch moves one column; a vertical one, three lines.
        Turn::Notches { x, y } => {
            let sideways = macos_wheel_steps(x) / 3;
            if speed == 1.0 {
                return (sideways, macos_wheel_steps(y));
            }
            let lines = if y == 0.0 {
                0.0
            } else {
                y.signum() * y.abs().max(1.0) * 3.0 * speed
            };
            (sideways, scroll_steps(&mut rest.1, starts, lines, rows))
        }
        Turn::Points { x, y } => (
            scroll_steps(&mut rest.0, starts, x / cell.0, cols),
            scroll_steps(&mut rest.1, starts, y / cell.1 * speed, rows),
        ),
    }
}

fn scroll_mouse_bytes(
    vt: &mut Vt,
    steps: (i32, i32),
    mods: Mods,
    x: f32,
    y: f32,
    size: (u32, u32, f32, f32),
) -> Vec<u8> {
    let mut out = Vec::new();
    for (steps, positive, negative) in [
        (steps.1, GHOSTTY_MOUSE_BUTTON_FOUR, GHOSTTY_MOUSE_BUTTON_FIVE),
        (steps.0, GHOSTTY_MOUSE_BUTTON_SIX, GHOSTTY_MOUSE_BUTTON_SEVEN),
    ] {
        let button = if steps > 0 { positive } else { negative };
        for _ in 0..steps.unsigned_abs() {
            out.extend(vt.encode_mouse(
                GHOSTTY_MOUSE_ACTION_PRESS,
                Some(button),
                mouse_mods(mods),
                x,
                y,
                size,
                false,
            ));
        }
    }
    out
}

/// Whole lines to scroll for one scroll event. A touchpad sends many small
/// moves: they add up to a line before one scrolls (as in Zed), and each
/// gesture starts from nothing. Kept under a screen, so turning back is quick.
fn scroll_steps(rest: &mut f32, starts: bool, lines: f32, screen: u16) -> i32 {
    if starts {
        *rest = 0.0;
    }
    let before = rest.trunc() as i32;
    *rest += lines;
    let after = rest.trunc() as i32;
    *rest %= f32::from(screen.max(1));
    after - before
}

/// Lines for a macOS mouse wheel event, as Ghostty scrolls them. macOS reports
/// wheel ticks, a slow notch as a fraction of one (often 0.1), so an event counts
/// as at least one tick, times Ghostty's default wheel multiplier of 3, with the
/// fraction dropped.
fn macos_wheel_steps(ticks: f32) -> i32 {
    if ticks == 0.0 {
        return 0;
    }
    (ticks.signum() * ticks.abs().max(1.0) * 3.0).trunc() as i32
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vt::tests::engine;

    #[test]
    fn mouse_buttons_only_follow_the_pane_that_took_each_press() {
        let mut pointer = Pointer::default();
        let left = Some(Button::Left);
        let right = Some(Button::Right);
        assert!(pointer.track(GHOSTTY_MOUSE_ACTION_MOTION, None));
        assert!(!pointer.track(GHOSTTY_MOUSE_ACTION_MOTION, left));
        assert!(!pointer.track(GHOSTTY_MOUSE_ACTION_RELEASE, left));
        assert!(pointer.track(GHOSTTY_MOUSE_ACTION_PRESS, left));
        assert!(pointer.track(GHOSTTY_MOUSE_ACTION_MOTION, left));
        assert!(!pointer.track(GHOSTTY_MOUSE_ACTION_RELEASE, right));
        assert_eq!(pointer.down, [Button::Left]);
        assert!(pointer.track(GHOSTTY_MOUSE_ACTION_PRESS, right));
        assert!(pointer.track(GHOSTTY_MOUSE_ACTION_RELEASE, right));
        assert_eq!(pointer.down, [Button::Left]);
        assert!(!pointer.track(GHOSTTY_MOUSE_ACTION_MOTION, right));
        assert!(pointer.track(GHOSTTY_MOUSE_ACTION_RELEASE, left));
        assert!(pointer.down.is_empty());
        assert!(!pointer.track(GHOSTTY_MOUSE_ACTION_MOTION, left));
        assert!(!pointer.track(GHOSTTY_MOUSE_ACTION_RELEASE, left));
        assert!(pointer.track(GHOSTTY_MOUSE_ACTION_MOTION, None));
    }

    #[test]
    fn selection_autoscroll_only_runs_outside_the_grid_and_caps_speed() {
        use super::selection_scroll_lines as lines;
        assert_eq!(lines(0.0, 20.0, 40), 0);
        assert_eq!(lines(799.0, 20.0, 40), 0);
        assert_eq!(lines(-1.0, 20.0, 40), -1);
        assert_eq!(lines(800.0, 20.0, 40), 1);
        assert_eq!(lines(-41.0, 20.0, 40), -3);
        assert_eq!(lines(841.0, 20.0, 40), 3);
        assert_eq!(lines(-10_000.0, 20.0, 40), -5);
        assert_eq!(lines(10_000.0, 20.0, 40), 5);
    }

    #[test]
    fn mouse_modifiers_reach_clicks_drags_and_wheels_in_each_encoding() {
        let size = (80, 24, 10.0, 20.0);
        for mode in [0, 1005, 1006, 1015, 1016] {
            for (mods, bits) in [
                (Mods::default(), 0),
                (
                    Mods {
                        shift: true,
                        ..Mods::default()
                    },
                    4,
                ),
                (
                    Mods {
                        alt: true,
                        ..Mods::default()
                    },
                    8,
                ),
                (
                    Mods {
                        ctrl: true,
                        ..Mods::default()
                    },
                    16,
                ),
                (
                    Mods {
                        shift: true,
                        alt: true,
                        ctrl: true,
                        cmd: false,
                    },
                    28,
                ),
            ] {
                let mut vt = engine(80, 24);
                vt.write(b"\x1b[?1002h");
                if mode != 0 {
                    vt.write(format!("\x1b[?{mode}h").as_bytes());
                }
                let expected = |button: u8, release, x: u8| match mode {
                    1006 => format!(
                        "\x1b[<{};{};2{}",
                        button + bits,
                        x / 10 + 1,
                        if release { 'm' } else { 'M' }
                    )
                    .into_bytes(),
                    1016 => format!("\x1b[<{};{x};25{}", button + bits, if release { 'm' } else { 'M' }).into_bytes(),
                    1015 => format!(
                        "\x1b[{};{};2M",
                        if release { 3 } else { button } + bits + 32,
                        x / 10 + 1
                    )
                    .into_bytes(),
                    _ => vec![
                        0x1b,
                        b'[',
                        b'M',
                        if release { 3 } else { button } + bits + 32,
                        x / 10 + 33,
                        34,
                    ],
                };
                for (action, button, release, x) in [
                    (GHOSTTY_MOUSE_ACTION_PRESS, 0, false, 15),
                    (GHOSTTY_MOUSE_ACTION_MOTION, 32, false, 25),
                    (GHOSTTY_MOUSE_ACTION_RELEASE, 0, true, 25),
                ] {
                    assert_eq!(
                        vt.encode_mouse(
                            action,
                            Some(GHOSTTY_MOUSE_BUTTON_LEFT),
                            mouse_mods(mods),
                            x as f32,
                            25.0,
                            size,
                            true
                        ),
                        expected(button, release, x),
                        "mode {mode}, modifiers {bits}, action {action}",
                    );
                }
                let wheels = scroll_mouse_bytes(&mut vt, (1, 1), mods, 15.0, 25.0, size);
                assert_eq!(
                    wheels,
                    [expected(64, false, 15), expected(66, false, 15)].concat(),
                    "mode {mode}, modifiers {bits}"
                );
            }
        }
    }

    #[test]
    fn scroll_speed_accumulates_wheel_and_trackpad_remainders_in_mouse_reports() {
        let cell = (10.0, 20.0);
        for (turn, expected) in [
            (Turn::Notches { x: 0.0, y: 1.0 }, vec![1, 2, 1, 2]),
            (Turn::Points { x: 0.0, y: 10.0 }, vec![0, 0, 0, 1]),
        ] {
            let mut rest = (0.0, 0.0);
            let mut vt = engine(80, 24);
            vt.write(b"\x1b[?1000h\x1b[?1006h");
            for count in expected {
                let steps = scroll_delta_steps(&mut rest, turn, false, cell, (80, 24), 0.5);
                assert_eq!(steps, (0, count));
                assert_eq!(
                    scroll_mouse_bytes(&mut vt, steps, Mods::default(), 15.0, 25.0, (80, 24, 10.0, 20.0)),
                    b"\x1b[<64;2;2M".repeat(count as usize)
                );
            }
        }
        // Ghostty's multiplier affects the vertical axis only.
        let mut rest = (0.0, 0.0);
        let mut steps = |turn| scroll_delta_steps(&mut rest, turn, false, cell, (80, 24), 0.5);
        assert_eq!(steps(Turn::Notches { x: 1.0, y: 0.0 }), (1, 0));
        assert_eq!(steps(Turn::Points { x: 10.0, y: -40.0 }), (1, -1));
    }

    #[test]
    fn touchpad_moves_add_up_to_whole_lines() {
        let mut s = 0.0;
        assert_eq!(scroll_steps(&mut s, true, 0.0, 40), 0);
        let total: i32 = (0..12).map(|_| scroll_steps(&mut s, false, 0.25, 40)).sum();
        assert_eq!(total, 3, "twelve quarter lines: not twelve lines");
        assert_eq!(scroll_steps(&mut s, true, 0.0, 40), 0);
        assert_eq!(
            scroll_steps(&mut s, false, -0.5, 40),
            0,
            "a new gesture forgets the last one's leftover"
        );
        assert_eq!(scroll_steps(&mut s, false, -0.6, 40), -1);
    }

    #[test]
    fn horizontal_and_vertical_scroll_report_sgr_wheel_buttons() {
        let mut vt = engine(80, 24);
        vt.write(b"\x1b[?1000h\x1b[?1006h");
        let cell = (10.0, 20.0);
        let mut rest = (0.0, 0.0);
        for ((x, y), expected) in [
            ((10.0, 0.0), b"\x1b[<66;2;2M".as_slice()),
            ((-10.0, 0.0), b"\x1b[<67;2;2M".as_slice()),
            ((0.0, 20.0), b"\x1b[<64;2;2M".as_slice()),
            ((0.0, -20.0), b"\x1b[<65;2;2M".as_slice()),
            ((-10.0, 20.0), b"\x1b[<64;2;2M\x1b[<67;2;2M".as_slice()),
        ] {
            let steps = scroll_delta_steps(&mut rest, Turn::Points { x, y }, false, cell, (80, 24), 1.0);
            assert_eq!(
                scroll_mouse_bytes(&mut vt, steps, Mods::default(), 15.0, 25.0, (80, 24, 10.0, 20.0)),
                expected
            );
        }
        let steps = scroll_delta_steps(&mut rest, Turn::Notches { x: 1.0, y: -1.0 }, false, cell, (80, 24), 1.0);
        assert_eq!(steps, (1, -3));
        assert_eq!(
            scroll_mouse_bytes(&mut vt, steps, Mods::default(), 15.0, 25.0, (80, 24, 10.0, 20.0)),
            [b"\x1b[<65;2;2M".repeat(3), b"\x1b[<66;2;2M".to_vec()].concat()
        );
    }

    #[test]
    fn scroll_axes_accumulate_independently_and_reset_together() {
        let mut rest = (0.0, 0.0);
        let mut steps =
            |starts, x, y| scroll_delta_steps(&mut rest, Turn::Points { x, y }, starts, (10.0, 20.0), (80, 24), 1.0);
        assert_eq!(steps(false, 6.0, 8.0), (0, 0));
        assert_eq!(steps(false, 5.0, 8.0), (1, 0));
        assert_eq!(steps(false, 0.0, 8.0), (0, 1));
        assert_eq!(steps(true, 0.0, 0.0), (0, 0));
        assert_eq!(steps(false, -9.0, -19.0), (0, 0));
        assert_eq!(steps(false, -2.0, -2.0), (-1, -1));
    }

    #[test]
    fn macos_wheel_events_scroll_as_in_ghostty() {
        use super::macos_wheel_steps as steps;
        assert_eq!(steps(0.1), 3, "a slow notch");
        assert_eq!(steps(-0.1), -3);
        assert_eq!(steps(1.5), 4, "a fast spin's tick, its half line dropped");
        assert_eq!(steps(0.0), 0);
    }

    #[test]
    fn pages_become_whole_lines_of_the_terminals_rows() {
        assert_eq!(pages_to_lines(1.0, 24), 24);
        assert_eq!(pages_to_lines(-1.0, 24), -24);
        assert_eq!(pages_to_lines(-0.5, 24), -12);
        assert_eq!(
            pages_to_lines(-0.5, 25),
            -13,
            "half of an odd row count rounds away from zero"
        );
        assert_eq!(pages_to_lines(0.02, 24), 0);
    }
}
