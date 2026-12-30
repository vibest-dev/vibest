//! An HTML file shown live in place of its source, reloaded in place when its files change, keeping its scroll position.
//! The web view itself lives in `crates/page`; without one (non-macOS builds without developer tools) this module does
//! nothing and Source is shown directly.

mod view;

use std::cell::RefCell;
use std::collections::HashMap;

use rune::{NativeView, Tx, Waker};
use vibest_client::page_files::{PageFiles, ReadResult, folder_of, is_inside};
use vibest_client::preview::{Content, is_html};
use vibest_client::store::{Page as StorePage, STORE};
use vibest_kernel::{App, Slot};
use vibest_page::{Event, Page};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelFile;

pub(crate) use self::view::view;
use crate::preview::Target;
use crate::{PAGE, standalone};

/// Isolated-world script: reports/restores scroll position across reloads, and captures only trusted user clicks on
/// `a[href]` links (native navigation is otherwise cancelled, so page scripts can never trigger link opens).
const PAGE_SCRIPT: &str = r##"(() => {
  "use strict";
  if (globalThis.vibest) return;
  const tell = (msg) => webkit.messageHandlers.vibest.postMessage(JSON.stringify(msg));
  let last = "";
  let waits = false;
  const report = () => {
    waits = false;
    const words = JSON.stringify([scrollX, scrollY]);
    if (words === last) return;
    last = words;
    tell({ t: "scroll", at: [scrollX, scrollY] });
  };
  const soon = () => {
    if (waits) return;
    waits = true;
    requestAnimationFrame(report);
  };
  addEventListener("scroll", soon, { capture: true, passive: true });
  addEventListener("load", soon, { capture: true });
  addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted || event.button !== 0 || event.defaultPrevented) return;
      const path = typeof event.composedPath === "function" ? event.composedPath() : [];
      let link = null;
      for (const node of path) {
        if (node instanceof Element && node.matches("a[href]")) {
          link = node;
          break;
        }
      }
      if (!link && event.target instanceof Element) link = event.target.closest("a[href]");
      if (!link) return;
      const raw = (link.getAttribute("href") || "").trim();
      if (!raw || raw.startsWith("#")) return;
      const href = typeof link.href === "string" ? link.href : link.href?.baseVal || "";
      if (!href) return;
      try {
        const dest = new URL(href, location.href);
        if (
          dest.origin === location.origin &&
          dest.pathname === location.pathname &&
          dest.search === location.search &&
          dest.hash
        ) {
          return;
        }
      } catch {}
      event.preventDefault();
      tell({ t: "link", href });
    },
    { capture: true },
  );
  globalThis.vibest = {
    restore(x, y) {
      let left = 60;
      const stop = () => (left = 0);
      for (const name of ["wheel", "keydown", "mousedown"]) addEventListener(name, stop, { once: true, capture: true });
      const step = () => {
        if (left-- <= 0) return;
        scrollTo({ left: x, top: y, behavior: "instant" });
        if (Math.abs(scrollY - y) > 1 || Math.abs(scrollX - x) > 1) requestAnimationFrame(step);
      };
      step();
    },
  };
  soon();
})();"##;

/// Why the live page cannot be shown.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Problem {
    /// Quiet status message (such as over the 8 MB limit), drawn in muted text.
    Message(String),
    /// Unreadable or crashed page, drawn in `unread_tone`.
    Unread(String),
}

/// Lifecycle phase of the current load of a live page.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Phase {
    Loading,
    Loaded,
    Failed(Problem),
}

/// A live page currently mounted for one preview target.
pub(super) struct Live {
    pub(super) file: PanelFile,
    entry: String,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub(super) slot: NativeView,
    pub(super) page: Page,
    files: PageFiles,
    /// The look and zoom last sent to the web view.
    pub(super) worn: RefCell<Option<Worn>>,
    /// True only once the current load's entry file succeeded, so an empty 404 `Event::Loaded` never clears an error.
    entry_ok: bool,
    /// True once the page has finished loading at least once (preserved across in-place reloads to avoid flicker).
    pub(super) is_settled: bool,
    pub(super) phase: Phase,
}

/// How the page follows the app's theme and zoom.
#[derive(Clone, PartialEq)]
pub(super) struct Worn {
    pub(super) is_dark: bool,
    pub(super) zoom: f32,
}

/// Message posted by `PAGE_SCRIPT` from our isolated content world.
enum PageMessage {
    Scroll([f32; 2]),
    Link(String),
}

fn parse_message(words: &str) -> Option<PageMessage> {
    let value: serde_json::Value = serde_json::from_str(words).ok()?;
    match value.get("t")?.as_str()? {
        "scroll" => {
            let at = value.get("at")?.as_array()?;
            let x = at.first()?.as_f64()? as f32;
            let y = at.get(1)?.as_f64()? as f32;
            (x.is_finite() && y.is_finite()).then_some(PageMessage::Scroll([x, y]))
        }
        "link" => Some(PageMessage::Link(value.get("href")?.as_str()?.to_owned())),
        _ => None,
    }
}

/// The machine and the path of a file.
type Key = (Option<String>, String);

#[derive(Default)]
pub(crate) struct Webs {
    waker: Option<Waker>,
    live: HashMap<Target, Live>,
    /// Live mount counts for drawn `file-page` elements; paired with `Store::visible()` as the single drawn test.
    mounted: HashMap<Target, usize>,
    scroll: HashMap<Key, [f32; 2]>,
}

pub(crate) static WEB: Slot<Webs> = Slot::new();

pub(crate) fn start(app: &mut App, waker: Waker) {
    app[&WEB].waker = Some(waker);
}

fn key(file: &PanelFile) -> Key {
    (file.on.clone(), file.path.clone())
}

/// Whether the file on screen has a live page view beside its source.
pub(crate) fn has_page(app: &App, id: Target) -> bool {
    if !vibest_page::is_available() {
        return false;
    }
    let preview = id.preview(app);
    let is_html = preview.file().is_some_and(|file| is_html(&file.path));
    is_html && matches!(preview.content(), Content::Text { .. })
}

pub(crate) fn is_shown(app: &App, id: Target) -> bool {
    shown(app, id).is_some()
}

/// The file whose live page should be shown here.
fn shown(app: &App, id: Target) -> Option<PanelFile> {
    let is_shown = has_page(app, id) && !id.md_source(app);
    id.preview(app).file().filter(|_| is_shown).cloned()
}

/// True only when this target's view is mounted in the live Rune tree, the window is visible, and the target still
/// belongs to the screen currently shown (never indexing `Pages` for a removed or other-project tab).
fn is_drawn(app: &App, id: Target) -> bool {
    if !app[&STORE].visible() || app[&WEB].mounted.get(&id).copied().unwrap_or(0) == 0 {
        return false;
    }
    match id {
        Target::Page(page_id) => app[&PAGE].visible().any(|visible| visible == page_id),
        Target::Slot(_) => *app[&STORE].page() == StorePage::Attention,
    }
}

pub(super) fn mount(app: &mut App, id: Target) {
    *app[&WEB].mounted.entry(id).or_default() += 1;
    sync_target(app, id);
}

pub(super) fn unmount(app: &mut App, id: Target) {
    let empty = app[&WEB].mounted.get_mut(&id).is_some_and(|count| {
        *count = count.saturating_sub(1);
        *count == 0
    });
    if empty {
        app[&WEB].mounted.remove(&id);
        if let Some(live) = app[&WEB].live.get_mut(&id) {
            live.files.set_visible(false);
        }
    }
}

/// Follows drawn HTML targets, pauses file reading/watching when off-screen, and handles page and file events.
pub(crate) fn poll(app: &mut App, ids: &[Target], tx: &mut Tx) -> bool {
    let mut changed = false;
    if app[&WEB].live.keys().any(|id| !ids.contains(id)) {
        app[&WEB].live.retain(|id, _| ids.contains(id));
        changed = true;
    }
    app[&WEB].mounted.retain(|id, _| ids.contains(id));
    for id in ids.iter().copied() {
        changed |= sync_target(app, id);
        if is_drawn(app, id) {
            changed |= hear(app, id, tx);
        }
    }
    changed
}

fn create_live(app: &App, file: PanelFile) -> Option<Live> {
    let slot = NativeView::new();
    let page = Page::new(&slot, PAGE_SCRIPT, app[&WEB].waker.clone()?)?;
    let entry = folder_of(&file).1.to_owned();
    page.open(&entry);
    Some(Live {
        files: PageFiles::new(&app[&STORE], &file),
        file,
        entry,
        slot,
        page,
        worn: RefCell::new(None),
        entry_ok: false,
        is_settled: false,
        phase: Phase::Loading,
    })
}

/// Aligns `live[id]` with `shown(app, id)` only while drawn; an undrawn target is paused without asking for its
/// preview or panel place.
fn sync_target(app: &mut App, id: Target) -> bool {
    if !is_drawn(app, id) {
        if let Some(live) = app[&WEB].live.get_mut(&id) {
            live.files.set_visible(false);
        }
        return false;
    }
    let wanted = shown(app, id);
    let matches_current = match (&wanted, app[&WEB].live.get(&id)) {
        (Some(wanted), Some(live)) => wanted.same(&live.file) && wanted.project == live.file.project,
        (None, None) => true,
        _ => false,
    };
    let mut changed = false;
    if !matches_current {
        let live = wanted.and_then(|file| create_live(app, file));
        let webs = &mut app[&WEB];
        changed = match live {
            Some(live) => {
                webs.live.insert(id, live);
                true
            }
            None => webs.live.remove(&id).is_some(),
        };
    }
    if let Some(live) = app[&WEB].live.get_mut(&id) {
        live.files.set_visible(true);
    }
    changed
}

fn hear(app: &mut App, id: Target, tx: &mut Tx) -> bool {
    let has_news = |live: &Live| live.page.has_events() || live.files.has_news();
    if !app[&WEB].live.get(&id).is_some_and(has_news) {
        return false;
    }
    let mut links = vec![];
    let mut resolved_links = vec![];
    let mut reloaded_slot = None;
    {
        let webs = &mut app[&WEB];
        let Some(live) = webs.live.get_mut(&id) else {
            return false;
        };
        for (number, path, result) in live.files.take() {
            let is_entry = path == live.entry;
            match result {
                ReadResult::Ready(bytes) => {
                    if is_entry {
                        live.entry_ok = true;
                    }
                    live.page.answer(number, Some((path.as_str(), &bytes)));
                }
                ReadResult::TooLarge => {
                    if is_entry {
                        live.entry_ok = false;
                        live.phase = Phase::Failed(Problem::Message(
                            "This page is too large to preview (8 MB or more)".into(),
                        ));
                        live.files.loaded();
                    }
                    live.page.answer(number, None);
                }
                ReadResult::Missing => {
                    if is_entry {
                        live.entry_ok = false;
                        live.phase =
                            Phase::Failed(Problem::Unread("Cannot preview this file (it cannot be read)".into()));
                        live.files.loaded();
                    }
                    live.page.answer(number, None);
                }
                ReadResult::Unread(why) => {
                    if is_entry {
                        live.entry_ok = false;
                        live.phase = Phase::Failed(Problem::Unread(why));
                        live.files.loaded();
                    }
                    live.page.answer(number, None);
                }
            }
        }
        resolved_links.extend(live.files.take_links());
        if live.files.have_changed() {
            live.entry_ok = false;
            live.phase = Phase::Loading;
            live.files.reloading();
            if live.is_settled {
                live.page.reload();
            } else {
                live.page.open(&live.entry);
            }
            if let Target::Slot(slot) = id {
                reloaded_slot = Some(slot);
            }
        }
        let scroll = webs.scroll.entry(key(&live.file)).or_default();
        for event in live.page.take_events() {
            match event {
                Event::Asked { id, path } => live.files.read(id, path),
                Event::Loaded => {
                    if !live.entry_ok {
                        continue;
                    }
                    live.phase = Phase::Loaded;
                    live.is_settled = true;
                    live.files.loaded();
                    let [x, y] = *scroll;
                    if (x, y) != (0.0, 0.0) {
                        live.page.run(&format!("vibest.restore({x}, {y})"));
                    }
                }
                Event::Said(words) => match parse_message(&words) {
                    Some(PageMessage::Scroll(at)) if live.phase == Phase::Loaded => *scroll = at,
                    Some(PageMessage::Link(href)) => links.push(href),
                    _ => {}
                },
                Event::Failed(why) => {
                    live.entry_ok = false;
                    live.phase = Phase::Failed(Problem::Unread(why));
                    live.files.loaded();
                }
            }
        }
    }
    if let Some(slot) = reloaded_slot {
        let mut preview = std::mem::take(&mut app[&standalone::SLOTS][slot].preview);
        preview.refresh(&app[&STORE]);
        app[&standalone::SLOTS][slot].preview = preview;
    }
    for url in links {
        follow_link(app, id, &url, tx);
    }
    for path in resolved_links {
        open_resolved_link(app, id, path);
    }
    true
}

/// External links open in the default browser; internal folder links are checked with the same confinement check as
/// reading and watching before opening.
fn follow_link(app: &mut App, id: Target, url: &str, tx: &mut Tx) {
    if url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:") {
        return vibest_ui::prose::open_url(app, url, tx);
    }
    let Some(path) = vibest_page::path_of(url).filter(|path| is_inside(path)) else {
        return;
    };
    if let Some(live) = app[&WEB].live.get_mut(&id) {
        live.files.resolve_link(path);
    }
}

fn open_resolved_link(app: &mut App, id: Target, path: String) {
    let Some(file) = app[&WEB].live.get(&id).map(|live| live.file.clone()) else {
        return;
    };
    let next = PanelFile { path, ..file };
    match id {
        Target::Page(_) => app[&STORE].open_item(PanelItem::File(next), false),
        Target::Slot(slot) => standalone::navigate(app, slot, next),
    }
}
