//! From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
//! (packages/desktop/crates/terminal/src/pty_worker.rs), MIT.
//! Changed by vibest: the emulator is ours, and the queue also carries what herdr-core sends.
//!
//! The thread of one terminal. It owns the emulator, takes everything in the order it came, and hands the window finished
//! screens. It sleeps until there is something to do.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

use crate::connection::{Connection, Display};
use crate::cores::{Cores, Refusal};
use crate::drag_paths::{self, DraggedPaths};
use crate::files::{self, Sent};
use crate::keys::{Key, Mods, key_bytes};
use crate::padding::padding_background;
use crate::place::Place;
use crate::pointer::Pointer;
use crate::publish::{Event as Step, Publisher, Urgency};
use crate::session::{Command, Event, Fit, Image, Look, Message, Screen, Scrolled, Shared, Status};
use crate::slide::Slide;
use crate::title::shown_title;
use crate::vt::{Rgb, Vt};

/// The most output fed before the worker looks at its screen again.
const BURST: Duration = Duration::from_millis(2);
const BURST_BYTES: usize = 256 * 1024;
/// Copying a file is worth a word when it takes longer.
const SENDING_SHOWS: Duration = Duration::from_secs(1);

type ImageKey = (u32, u64, [u32; 4]);

struct Find {
    needle: String,
    /// To step once the search is complete: to an older match, or a newer one.
    step: Option<bool>,
    /// There is text it has not looked at.
    busy: bool,
}

struct Sending {
    id: u64,
    label: &'static str,
    since: Instant,
    shown: bool,
}

pub(crate) struct Worker {
    pub(crate) place: Place,
    pub(crate) cores: Cores,
    pub(crate) queue: Sender<Message>,
    pub(crate) shared: Arc<Shared>,
    pub(crate) vt: Vt,
    /// The device pixels of a cell the emulator works with.
    pub(crate) cell: (u32, u32),
    pub(crate) look: Look,
    pub(crate) fit: Option<Fit>,
    /// While it is there no screen is handed over.
    pub(crate) slide: Option<Slide>,
    pub(crate) shown: bool,
    pub(crate) connection: Connection,
    /// Counts the attaches, to tell an older one's messages from the present one's.
    pub(crate) attempt: u64,
    /// It was attached at least once; its last screen stays after the program ends or the core goes away.
    pub(crate) live: bool,
    pub(crate) refusal: Option<Refusal>,
    /// What was typed before it was attached the first time.
    pub(crate) early: Vec<Command>,
    pub(crate) told: Option<Display>,
    pub(crate) focused: bool,
    pub(crate) folder: Option<PathBuf>,
    pub(crate) others: Vec<String>,
    pub(crate) pointer: Pointer,
    title: String,
    find: Option<Find>,
    sending: Vec<Sending>,
    sends: u64,
    padding: Option<Option<Rgb>>,
    images: HashMap<ImageKey, Arc<Image>>,
    pub(crate) publisher: Publisher,
    /// What a person sees changed other than by output.
    pub(crate) changed: bool,
}

impl Worker {
    pub(crate) fn new(
        place: Place,
        cores: Cores,
        look: Look,
        connection: Connection,
        shared: Arc<Shared>,
        queue: Sender<Message>,
    ) -> Self {
        Self {
            title: place.address.clone(),
            place,
            cores,
            queue,
            shared,
            vt: Vt::new(80, 24, look.theme.clone()),
            cell: (0, 0),
            look,
            fit: None,
            slide: None,
            shown: false,
            connection,
            attempt: 0,
            live: false,
            refusal: None,
            early: Vec::new(),
            told: None,
            focused: false,
            folder: None,
            others: Vec::new(),
            pointer: Pointer::default(),
            find: None,
            sending: Vec::new(),
            sends: 0,
            padding: None,
            images: HashMap::new(),
            publisher: Publisher::default(),
            changed: false,
        }
    }

    pub(crate) fn run(mut self, queue: &Receiver<Message>) {
        let mut kept = None;
        loop {
            let first = match (kept.take(), self.deadline()) {
                (Some(message), _) => Some(message),
                (None, None) => match queue.recv() {
                    Ok(message) => Some(message),
                    Err(_) => return,
                },
                (None, Some(at)) => match queue.recv_timeout(at.saturating_duration_since(Instant::now())) {
                    Ok(message) => Some(message),
                    Err(RecvTimeoutError::Timeout) => None,
                    Err(RecvTimeoutError::Disconnected) => return,
                },
            };
            let (burst, mut fed, mut reader, mut next) = (Instant::now(), 0, None, first);
            while let Some(message) = next.take() {
                match message {
                    Message::Window(command) => {
                        let (command, after) = newest(command, queue);
                        kept = after;
                        self.obey(command);
                    }
                    Message::Core(attempt, item) if attempt == self.attempt => fed += self.hear(item),
                    Message::Core(..) => {}
                    Message::Attached(attempt, attached) if attempt == self.attempt => self.attached(attached),
                    Message::Attached(..) => {}
                    Message::Sent(id, sent) => self.sent(id, sent),
                    Message::Nudge => {}
                    Message::Show(shown) => reader = Some(shown),
                    Message::Stop => return,
                }
                if fed >= BURST_BYTES || burst.elapsed() >= BURST {
                    break;
                }
                next = kept.take().or_else(|| queue.try_recv().ok());
            }
            let now = Instant::now();
            let fits = self.fits();
            if let Some(slide) = self.slide.as_mut().filter(|_| fed > 0 && fits) {
                slide.drew = Some(now);
            }
            self.tick(now);
            self.publish(fed > 0);
            if let Some(shown) = reader {
                if self.publisher.behind() {
                    self.step(Step::Show);
                }
                shown.send(()).ok();
            }
        }
    }

    /// When there is something to do without a message.
    fn deadline(&self) -> Option<Instant> {
        let searching = self.shown && self.find.as_ref().is_some_and(|find| find.busy);
        [
            match &self.slide {
                Some(slide) => Some(slide.ends()),
                None => self.publisher.deadline(),
            },
            self.vt.render_hold_deadline(),
            self.attach_deadline(),
            self.pointer.scrolls_at(),
            searching.then(Instant::now),
            self.sending
                .iter()
                .find(|sending| !sending.shown)
                .map(|sending| sending.since + SENDING_SHOWS),
        ]
        .into_iter()
        .flatten()
        .min()
    }

    fn tick(&mut self, now: Instant) {
        if self.attach_deadline().is_some_and(|at| now >= at) {
            self.attach();
        }
        if self.vt.render_hold_deadline().is_some_and(|at| now >= at) {
            // Reading the frame ends the hold.
            self.vt.frame();
            self.changed = true;
        }
        if self.slide.as_ref().is_some_and(|slide| now >= slide.ends()) {
            self.slide = None;
            self.changed = true;
        }
        self.scroll_selection(now);
        self.search();
        for sending in &mut self.sending {
            if !sending.shown && now >= sending.since + SENDING_SHOWS {
                sending.shown = true;
                self.changed = true;
            }
        }
    }

    fn publish(&mut self, fed: bool) {
        if self.slide.is_some() {
            return;
        }
        let step = if std::mem::take(&mut self.changed) {
            Step::Changed(Urgency::Immediate)
        } else if fed && (self.publisher.behind() || self.vt.shows_change()) {
            Step::Changed(Urgency::Replaceable)
        } else {
            Step::Woke { immediate: false }
        };
        self.step(step);
    }

    fn step(&mut self, step: Step) {
        if self.publisher.step(step, Instant::now(), &self.shared.handoff) {
            let screen = self.screen();
            self.shared.publish(screen);
        }
    }

    fn status(&self) -> Status {
        match &self.connection {
            Connection::Attached(_) => Status::Live,
            Connection::Played(_) if self.live => Status::Live,
            Connection::Ended(why) => Status::Ended(why.clone()),
            _ if self.live => Status::Reconnecting,
            _ => self.refusal.clone().map_or(Status::Connecting, Status::Refused),
        }
    }

    fn screen(&mut self) -> Screen {
        let frame = self.vt.frame();
        self.padding = frame
            .alt_screen
            .then(|| padding_background(&frame, self.padding))
            .flatten();
        let scrolled = self.vt.scrollbar();
        Screen {
            status: self.status(),
            cols: self.vt.cols,
            rows: self.vt.rows,
            images: self.pictures(),
            padding: self.padding.flatten(),
            scrolled: Scrolled {
                total: scrolled.total,
                offset: scrolled.offset,
                len: scrolled.len,
            },
            search: self.vt.search_progress(),
            link: self.link_shown(),
            mouse: self.vt.mouse_tracking(),
            selected: self.vt.selection_positions().is_some(),
            other_size: self.other_size(),
            sending: self
                .sending
                .iter()
                .rfind(|sending| sending.shown)
                .map(|sending| sending.label),
            frame,
        }
    }

    fn pictures(&mut self) -> Vec<(crate::vt::Placement, Option<Arc<Image>>)> {
        let placements = self.vt.placements_for_paint().to_vec();
        let mut last = std::mem::take(&mut self.images);
        let mut pictures = Vec::with_capacity(placements.len());
        for placement in placements {
            let Some(generation) = placement.generation else {
                pictures.push((placement, None));
                continue;
            };
            let key = (placement.image, generation, placement.source);
            let image = match self.images.get(&key).cloned().or_else(|| last.remove(&key)) {
                Some(image) => image,
                None => match self.vt.image_rgba(placement.image, placement.source) {
                    Some((width, height, rgba)) => Arc::new(Image { width, height, rgba }),
                    None => continue,
                },
            };
            self.images.insert(key, image.clone());
            pictures.push((placement, Some(image)));
        }
        pictures
    }

    pub(crate) fn obey(&mut self, command: Command) {
        let attaches = matches!(self.connection, Connection::Lost(_) | Connection::Attaching(..));
        if attaches && !self.live && self.refusal.is_none() && command.is_typed() {
            return self.early.push(command);
        }
        match command {
            Command::Look(look) => {
                self.vt.set_theme(look.theme.clone());
                self.look = look;
                self.tell_core(None);
                self.changed = true;
            }
            Command::Fit(fit, slides) => self.resize(fit, slides),
            Command::TakeSize => self.request_fit(),
            Command::Shown(shown) => {
                self.shown = shown;
                if !shown {
                    self.give_up_selecting();
                    self.focus(false);
                }
            }
            Command::Focus(on) => self.focus(on),
            Command::Folder(folder) => self.folder = folder,
            Command::Others(addresses) => self.others = addresses,
            Command::Key(key) => {
                self.clear_selection();
                if let Some(bytes) = key_bytes(&mut self.vt, &key) {
                    self.type_bytes(&bytes);
                }
            }
            Command::Text(text) => {
                self.clear_selection();
                self.type_bytes(text.as_bytes());
            }
            Command::Paste(text) => {
                let bytes = self.vt.paste_bytes(&text);
                self.type_bytes(&bytes);
            }
            Command::PasteImage(png) => self.paste_image(png),
            Command::Drop(paths) => self.dropped(paths),
            Command::Press {
                button,
                clicks,
                at,
                mods,
            } => self.pressed(button, clicks, at, mods),
            Command::Move { button, at, mods } => self.moved(button, at, mods),
            Command::Release { button, at, mods } => self.released(button, at, mods),
            Command::Leave => self.left(),
            Command::Mods(mods) => self.modifiers(mods),
            Command::Wheel { turn, starts, at, mods } => self.wheel(turn, starts, at, mods),
            Command::Scroll(to) => self.scroll(to),
            Command::Copy => {
                self.copy();
                self.clear_selection();
            }
            Command::SelectAll => {
                self.vt.select_all();
                self.changed = true;
            }
            Command::SelectAt(unit) => {
                self.vt.select_at(None, unit).ok();
                self.changed = true;
            }
            Command::ClearSelection => self.clear_selection(),
            Command::Find(needle) => {
                match &needle {
                    Some(needle) => self.vt.start_search(needle),
                    None => self.vt.clear_search(),
                }
                self.find = needle.map(|needle| Find {
                    busy: !needle.is_empty(),
                    needle,
                    step: None,
                });
                self.changed = true;
            }
            Command::FindStep { older } => {
                if let Some(find) = self.find.as_mut().filter(|find| !find.needle.is_empty()) {
                    (find.step, find.busy) = (Some(older), true);
                }
            }
        }
    }

    /// Goes on with a search, a part at a time.
    fn search(&mut self) {
        let Some(find) = self.find.as_mut().filter(|find| find.busy && self.shown) else {
            return;
        };
        self.changed |= self.vt.progress_search();
        if self.vt.search_progress().complete {
            find.busy = false;
            if let Some(older) = find.step.take() {
                self.changed |= self.vt.search_navigate(!older);
            }
        }
    }

    /// Output came, or a whole new screen: a search looks at it too.
    pub(crate) fn search_again(&mut self, new_screen: bool) {
        if let Some(find) = &mut self.find {
            if new_screen {
                self.vt.start_search(&find.needle);
            }
            find.busy = !find.needle.is_empty();
        }
    }

    /// Its title as shown; news only when that changed.
    pub(crate) fn set_title(&mut self, title: &str) {
        let title = shown_title(if title.is_empty() { &self.place.address } else { title });
        if title != self.title {
            self.title = title.into_owned();
            self.shared.tell(Event::Title(self.title.clone()));
        }
    }

    /// Sends what a person typed, and goes back to the last lines.
    fn type_bytes(&mut self, bytes: &[u8]) {
        if self.input(bytes) {
            let scrolled = self.vt.scrollbar();
            if scrolled.offset + scrolled.len < scrolled.total {
                self.vt.scroll_to_bottom();
                self.changed = true;
            }
        }
    }

    /// Sends what a person did. False when there is no program to hear it.
    pub(crate) fn input(&mut self, bytes: &[u8]) -> bool {
        let Connection::Attached(viewer) = &self.connection else {
            return false;
        };
        if bytes.is_empty() {
            return false;
        }
        self.publisher.note_user_input(Instant::now());
        viewer.core.input(viewer.channel, bytes);
        true
    }

    pub(crate) fn copy(&self) {
        if let Some(text) = self.vt.selection_text() {
            self.shared.tell(Event::Clipboard(text));
        }
    }

    pub(crate) fn clear_selection(&mut self) {
        if self.vt.selection_positions().is_some() {
            self.vt.clear_selection();
            self.changed = true;
        }
    }

    fn cannot_drop(&self, why: &str) {
        self.shared.tell(Event::Notice {
            title: "File drop unavailable".into(),
            body: why.into(),
        });
    }

    fn paste_paths(&mut self, paths: impl IntoIterator<Item = String>) {
        match drag_paths::quote_paths(paths, &self.place.address, false) {
            Ok(text) => {
                let bytes = self.vt.paste_bytes(&text);
                self.type_bytes(&bytes);
            }
            Err(why) => self.cannot_drop(why),
        }
    }

    /// Files dropped on the terminal: their paths typed in, quoted, as a paste (agents read a dropped image that way). A
    /// terminal on another machine gets each file copied there first, and its path there.
    fn dropped(&mut self, paths: DraggedPaths) {
        match drag_paths::same_machine(&paths, &self.place.address) {
            Ok(true) => self.paste_paths(paths.paths),
            Ok(false) => {
                let paths: Vec<PathBuf> = paths.paths.iter().map(PathBuf::from).collect();
                if files::remote(&self.place.address) {
                    self.send_files(paths, false);
                } else {
                    let paths = files::stage_temporary_screenshot(&paths).unwrap_or(paths);
                    self.paste_paths(paths.iter().map(|path| path.to_string_lossy().into_owned()));
                }
            }
            Err(why) => self.cannot_drop(why),
        }
    }

    /// An agent on another machine reads that machine's clipboard, so this one's image goes there as a file, and its path is
    /// pasted. A local program reads the clipboard itself, when it hears Ctrl+V.
    fn paste_image(&mut self, png: Option<Vec<u8>>) {
        let file = png
            .filter(|_| files::remote(&self.place.address))
            .and_then(|png| files::image_file(&png));
        if let Some(file) = file {
            return self.send_files(vec![file], true);
        }
        let ctrl = Mods {
            ctrl: true,
            ..Mods::default()
        };
        let bytes = Key::named("v", ctrl).and_then(|key| key_bytes(&mut self.vt, &key));
        self.type_bytes(&bytes.unwrap_or_default());
    }

    /// Copies files to this terminal's machine and pastes their paths there; `copies`: the local files were only for sending.
    fn send_files(&mut self, paths: Vec<PathBuf>, copies: bool) {
        if let Err(why) = drag_paths::validate_upload(&paths) {
            return self.cannot_drop(why);
        }
        let Connection::Attached(viewer) = &self.connection else {
            return;
        };
        self.sends += 1;
        let label = match (copies, paths.len()) {
            (true, _) => "Sending image…",
            (false, 1) => "Sending file…",
            _ => "Sending files…",
        };
        let (id, core, address, queue) = (
            self.sends,
            viewer.core.clone(),
            self.place.address.clone(),
            self.queue.clone(),
        );
        let started = std::thread::Builder::new()
            .name("terminal-files".into())
            .spawn(move || {
                let sent = files::send(&core, &address, &paths, copies);
                queue.send(Message::Sent(id, sent)).ok();
            });
        if started.is_ok() {
            self.sending.push(Sending {
                id,
                label,
                since: Instant::now(),
                shown: false,
            });
        }
    }

    fn sent(&mut self, id: u64, sent: Sent) {
        self.changed |= self.sending.iter().any(|sending| sending.id == id && sending.shown);
        self.sending.retain(|sending| sending.id != id);
        if !sent.there.is_empty() {
            self.paste_paths(sent.there);
        }
        if let Some((title, body)) = files::refusal_notice(&sent.refused) {
            self.shared.tell(Event::Notice { title, body });
        }
    }
}

/// Of moves of the pointer that wait one after another, or sizes of the pane, only the last one counts.
fn newest(mut command: Command, queue: &Receiver<Message>) -> (Command, Option<Message>) {
    while matches!(command, Command::Move { .. } | Command::Fit(..)) {
        match queue.try_recv() {
            Ok(Message::Window(later)) if std::mem::discriminant(&later) == std::mem::discriminant(&command) => {
                command = later;
            }
            Ok(other) => return (command, Some(other)),
            Err(_) => break,
        }
    }
    (command, None)
}
