//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/terminal.rs), Apache-2.0.
//! Changed by vibest: the terminal's own thread looks for its core and attaches, not the window's.
//!
//! A terminal's way to its core: looked for, attached, lost and found again, or ended.

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::cores::{Cores, Refusal};
use crate::hc::{self, Core, Stream, Unclaimed};
use crate::place::Place;
use crate::session::{Event, Fit, Message};
use crate::slide::Slide;
use crate::vt::{Rgb, Theme, Vt};
use crate::worker::Worker;

const UNREACHED: &str = "herdr-core does not reach this terminal yet. Trying again…";
/// How long to wait before the core is asked again.
const RETRY: Duration = Duration::from_secs(3);

/// Why a stream closes while the core may start the terminal's program again. If it does not, the next attach is told
/// that the terminal is finished.
const COMES_BACK: [&str; 6] = [
    "size_control_lost",
    "server_stop",
    "host_shutdown",
    "holder_lost",
    "stopped_by_restart",
    "signaled",
];

pub(crate) enum Connection {
    /// The core is asked for a view of this size.
    Attaching(u16, u16),
    Attached(Viewer),
    /// The core was not asked yet, or there is none, or it does not reach the terminal: it is asked at this time.
    Lost(Instant),
    Ended(String),
    /// There is no core: this is all its program ever writes.
    Played(Vec<u8>),
}

/// What the core knows this client as.
pub(crate) struct Viewer {
    pub(crate) core: Arc<Core>,
    pub(crate) channel: u32,
    /// The core decides the grid, by the viewer who leads.
    size_control: bool,
    leads: Option<bool>,
}

/// Why an attach failed.
pub(crate) enum Failure {
    Core(Refusal),
    Attach(anyhow::Error),
}

/// What the core tells programs of the screen they are on.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct Display {
    fg: Rgb,
    bg: Rgb,
    cursor: Rgb,
    /// In device pixels, what the core reports to programs (CSI 14t, 16t).
    cell: (u32, u32),
}

impl Display {
    fn new(theme: &Theme, cell: (u32, u32)) -> Self {
        Self {
            fg: theme.fg,
            bg: theme.bg,
            cursor: theme.cursor,
            cell,
        }
    }

    fn facts(self) -> Value {
        let hex = |c: Rgb| format!("#{:02x}{:02x}{:02x}", c.0, c.1, c.2);
        json!({
            "fg": hex(self.fg),
            "bg": hex(self.bg),
            "cursor": hex(self.cursor),
            "cell": [self.cell.0, self.cell.1],
        })
    }
}

fn reach(cores: &Cores, place: &Place, (cols, rows): (u16, u16), display: Display) -> Result<Unclaimed, Failure> {
    let core = cores.open(&place.socket).map_err(Failure::Core)?;
    let attached = core
        .attach(&place.address, cols, rows, display.facts(), true)
        .map_err(Failure::Attach)?;
    Ok(Unclaimed::new(core, attached))
}

impl Worker {
    /// When to ask the core for the terminal: a pane that is not laid out would give it a size nobody sees.
    pub(crate) fn attach_deadline(&self) -> Option<Instant> {
        if !self.shown || self.fit.is_none() {
            return None;
        }
        match self.connection {
            Connection::Lost(at) => Some(at),
            _ => None,
        }
    }

    pub(crate) fn attach(&mut self) {
        let Some(fit) = self.fit else { return };
        let display = Display::new(&self.look.theme, fit.device_cell());
        self.told = Some(display);
        self.attempt += 1;
        self.connection = Connection::Attaching(fit.cols, fit.rows);
        let (attempt, cores, place, queue) = (self.attempt, self.cores.clone(), self.place.clone(), self.queue.clone());
        let started = std::thread::Builder::new()
            .name("terminal-attach".into())
            .spawn(move || {
                let attached = reach(&cores, &place, (fit.cols, fit.rows), display);
                queue.send(Message::Attached(attempt, attached)).ok();
            });
        if started.is_err() {
            self.connection = Connection::Lost(Instant::now() + RETRY);
        }
    }

    pub(crate) fn attached(&mut self, attached: Result<Unclaimed, Failure>) {
        let (Connection::Attaching(cols, rows), Some(fit)) = (&self.connection, self.fit) else {
            return;
        };
        let (cols, rows) = (*cols, *rows);
        let (core, attached) = match attached {
            Ok(attached) => attached.claim(),
            Err(why) => return self.unattached(why),
        };
        let outdated = (fit.cols, fit.rows) != (cols, rows);
        if !attached.size_control && outdated {
            // The replay has the size the attach asked for, not the pane's newer one.
            core.detach(attached.channel);
            return self.attach();
        }
        // The core repaints the whole screen (and history) on attach. Until it does, the window keeps the last screen.
        self.cell = fit.device_cell();
        self.vt = Vt::new(cols, rows, self.look.theme.clone());
        self.vt.resize(cols, rows, self.cell.0, self.cell.1);
        self.vt.set_core_size_reports(attached.size_control);
        self.vt.allow_clipboard_write(self.look.clipboard_write);
        self.pointer.let_go();
        self.search_again(true);
        self.live = true;
        self.refusal = None;
        if let Some(title) = attached.terminal["title"].as_str().filter(|title| !title.is_empty()) {
            self.set_title(title);
        }
        self.connection = Connection::Attached(Viewer {
            core: core.clone(),
            channel: attached.channel,
            size_control: attached.size_control,
            leads: None,
        });
        self.tell_core(outdated.then_some(fit));
        if self.focused {
            core.focus(attached.channel, true);
        }
        let (attempt, queue) = (self.attempt, self.queue.clone());
        core.follow(
            attached.channel,
            Box::new(move |item| {
                queue.send(Message::Core(attempt, item)).ok();
            }),
        );
        for command in std::mem::take(&mut self.early) {
            self.obey(command);
        }
    }

    fn unattached(&mut self, why: Failure) {
        self.changed = true;
        self.early.clear();
        let refusal = match why {
            Failure::Core(refusal) => refusal,
            Failure::Attach(why) => {
                let text = format!("{why:#}");
                let kind = hc::error_kind(&why);
                if kind == Some("unavailable") || text.contains("lost the core") || text.contains("no reply") {
                    UNREACHED.to_owned().into()
                } else if self.live {
                    // It ended while the core was away, or the core does not know it any more.
                    let finished = kind == Some("finished");
                    self.connection = Connection::Ended(if finished { "finished".into() } else { text });
                    return;
                } else {
                    let text = if kind == Some("finished") { "finished" } else { &text };
                    format!("herdr-core does not show this terminal: {text}.").into()
                }
            }
        };
        self.refusal = Some(refusal);
        self.connection = Connection::Lost(Instant::now() + RETRY);
    }

    /// Takes one item of the core's stream in; the number of output bytes in it.
    pub(crate) fn hear(&mut self, item: Stream) -> usize {
        let Connection::Attached(viewer) = &mut self.connection else {
            return 0;
        };
        match item {
            Stream::Data(bytes) => {
                self.vt.write(&bytes);
                viewer.core.credit(viewer.channel, bytes.len());
                // What the core leaves to viewers (e.g. kitty graphics replies).
                viewer.core.automatic_input(viewer.channel, &self.vt.take_replies());
                let [clipboard, _] = self.vt.take_clipboard();
                if let Some(text) = clipboard {
                    self.shared.tell(Event::Clipboard(text));
                }
                if let Some(title) = self.vt.take_title() {
                    self.set_title(&title);
                }
                self.search_again(false);
                bytes.len()
            }
            Stream::SizeControl { cols, rows, leads } => {
                if viewer.size_control && cols > 0 && rows > 0 {
                    viewer.leads = Some(leads);
                    self.resize_vt(cols, rows);
                    self.changed = true;
                }
                0
            }
            Stream::Closed(why) => {
                let reason = why["reason"].as_str().unwrap_or("ended");
                if COMES_BACK.contains(&reason) {
                    self.lost();
                } else {
                    self.connection = Connection::Ended(reason.to_owned());
                    self.changed = true;
                }
                0
            }
            Stream::Lost => {
                self.lost();
                0
            }
        }
    }

    fn lost(&mut self) {
        self.connection = Connection::Lost(Instant::now());
        self.changed = true;
    }

    pub(crate) fn resize(&mut self, fit: Fit, slides: Option<Duration>) {
        let last = self.fit.map(|last| (last.cols, last.rows));
        let changed = last != Some((fit.cols, fit.rows));
        self.fit = Some(fit);
        self.changed = true;
        if let (Connection::Attached(_), Some((cols, _)), Some(slides)) = (&self.connection, last, slides)
            && cols != fit.cols
        {
            self.slide = Some(Slide::new(fit.cols < cols, Instant::now() + slides));
        }
        if let Connection::Played(output) = &self.connection
            && (changed || fit.device_cell() != self.cell)
        {
            self.cell = fit.device_cell();
            self.vt = Vt::new(fit.cols, fit.rows, self.look.theme.clone());
            self.vt.resize(fit.cols, fit.rows, self.cell.0, self.cell.1);
            self.vt.write(output);
            self.live = true;
        }
        let Connection::Attached(viewer) = &self.connection else {
            return;
        };
        if viewer.size_control {
            self.tell_core(changed.then_some(fit));
            if fit.device_cell() != self.cell {
                self.cell = fit.device_cell();
                self.vt.set_cell_size(self.cell.0, self.cell.1);
            }
        } else {
            self.tell_core(None);
            if self.resize_vt(fit.cols, fit.rows) {
                self.request_fit();
            }
        }
        if let Connection::Attached(viewer) = &self.connection {
            viewer.core.automatic_input(viewer.channel, &self.vt.take_replies());
        }
    }

    fn resize_vt(&mut self, cols: u16, rows: u16) -> bool {
        let cell = self.fit.map_or(self.cell, Fit::device_cell);
        if (cols, rows, cell) == (self.vt.cols, self.vt.rows, self.cell) {
            return false;
        }
        self.cell = cell;
        self.vt.resize(cols, rows, cell.0, cell.1);
        true
    }

    /// Asks for the pane's size, which makes this window the one that leads.
    pub(crate) fn request_fit(&self) {
        if let (Connection::Attached(viewer), Some(fit)) = (&self.connection, self.fit) {
            viewer.core.resize(viewer.channel, fit.cols, fit.rows);
        }
    }

    /// Whether another window decides the size, and it is not the pane's.
    pub(crate) fn other_size(&self) -> bool {
        let follows = matches!(&self.connection, Connection::Attached(viewer) if viewer.leads == Some(false));
        follows && self.fit.is_some() && !self.fits()
    }

    /// Whether what the program writes now is for the pane's size.
    pub(crate) fn fits(&self) -> bool {
        self.fit
            .is_some_and(|fit| (fit.cols, fit.rows) == (self.vt.cols, self.vt.rows))
    }

    /// Tells the core what changed of the display, and the size this window would like.
    pub(crate) fn tell_core(&mut self, size: Option<Fit>) {
        let (Connection::Attached(viewer), Some(fit)) = (&self.connection, self.fit) else {
            return;
        };
        let display = Display::new(&self.look.theme, fit.device_cell());
        let mut facts = (self.told != Some(display)).then(|| display.facts());
        self.told = Some(display);
        if let Some(Fit { cols, rows, .. }) = size {
            facts.get_or_insert_with(|| json!({}))["size"] = json!({"cols": cols, "rows": rows});
        }
        if let Some(facts) = facts {
            viewer.core.facts(viewer.channel, &facts);
        }
    }

    /// Tells the core whether the person types here.
    pub(crate) fn focus(&mut self, on: bool) {
        if std::mem::replace(&mut self.focused, on) != on
            && let Connection::Attached(viewer) = &self.connection
        {
            viewer.core.focus(viewer.channel, on);
        }
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        if let Connection::Attached(viewer) = &self.connection {
            viewer.core.detach(viewer.channel);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vt::tests::theme;

    #[test]
    fn programs_are_told_the_cell_in_device_pixels() {
        let cell = |width, height, scale| {
            Fit {
                cols: 80,
                rows: 24,
                cell: (width, height),
                scale,
            }
            .device_cell()
        };
        assert_eq!(cell(8.4, 21.5, 1.0), (8, 22));
        assert_eq!(cell(8.4, 21.5, 2.0), (17, 43));
        assert_eq!(cell(0.0, 0.0, 2.0), (1, 1));
        assert_eq!(Display::new(&theme(), (17, 43)).facts()["cell"], json!([17, 43]));
    }

    #[test]
    fn the_core_hears_the_colours_of_the_theme() {
        let theme = Theme {
            fg: Rgb(1, 2, 3),
            bg: Rgb(23, 25, 29),
            cursor: Rgb(4, 5, 6),
            ..theme()
        };
        let facts = Display::new(&theme, (9, 18)).facts();
        assert_eq!(
            facts,
            json!({"fg": "#010203", "bg": "#17191d", "cursor": "#040506", "cell": [9, 18]})
        );
    }
}
