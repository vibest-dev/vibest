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

/// Tiny script injected in our isolated content world to report and restore scroll position across reloads and tab flips.
const SCROLL_SCRIPT: &str = r#"(() => {
  "use strict";
  if (globalThis.vibest) return;
  const tell = (at) => webkit.messageHandlers.vibest.postMessage(JSON.stringify(at));
  let last = "";
  let waits = false;
  const report = () => {
    waits = false;
    const words = JSON.stringify([scrollX, scrollY]);
    if (words === last) return;
    last = words;
    tell([scrollX, scrollY]);
  };
  const soon = () => {
    if (waits) return;
    waits = true;
    requestAnimationFrame(report);
  };
  addEventListener("scroll", soon, { capture: true, passive: true });
  addEventListener("load", soon, { capture: true });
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
})();"#;

/// Why the live page cannot be shown.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Problem {
    /// Quiet status message (such as over the 8 MB limit), drawn in muted text.
    Message(String),
    /// Unreadable or crashed page, drawn in `unread_tone`.
    Unread(String),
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
    /// True once the current load has settled, so scroll updates belong to the person rather than a reset.
    is_loaded: bool,
    /// True once the page has finished loading at least once.
    pub(super) is_settled: bool,
    pub(super) problem: Option<Problem>,
}

/// How the page follows the app's theme and zoom.
#[derive(Clone, PartialEq)]
pub(super) struct Worn {
    pub(super) is_dark: bool,
    pub(super) zoom: f32,
}

/// The machine and the path of a file.
type Key = (Option<String>, String);

#[derive(Default)]
pub(crate) struct Webs {
    waker: Option<Waker>,
    live: HashMap<Target, Live>,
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
    app[&WEB].live.contains_key(&id)
}

/// The file whose live page should be shown here.
fn shown(app: &App, id: Target) -> Option<PanelFile> {
    let is_shown = has_page(app, id) && !id.md_source(app);
    id.preview(app).file().filter(|_| is_shown).cloned()
}

fn is_target_visible(app: &App, id: Target) -> bool {
    match id {
        Target::Page(page_id) => app[&PAGE].shown(page_id).is_some(),
        Target::Slot(slot) => {
            *app[&STORE].page() == StorePage::Attention
                && app[&standalone::SLOTS]
                    .get(slot)
                    .is_some_and(standalone::Standalone::is_open)
        }
    }
}

/// Follows the HTML files on screen, toggles file watching by visibility, and handles page and file events.
pub(crate) fn poll(app: &mut App, ids: &[Target], tx: &mut Tx) -> bool {
    let mut changed = false;
    if app[&WEB].live.keys().any(|id| !ids.contains(id)) {
        app[&WEB].live.retain(|id, _| ids.contains(id));
        changed = true;
    }
    for id in ids.iter().copied() {
        let visible = is_target_visible(app, id);
        if visible {
            changed |= follow(app, id);
        }
        if let Some(live) = app[&WEB].live.get_mut(&id) {
            live.files.set_visible(visible);
        }
        changed |= hear(app, id, tx);
    }
    changed
}

/// Opens the live page for the file on screen, or drops it when switched to Source or another file.
fn follow(app: &mut App, id: Target) -> bool {
    let wanted = shown(app, id);
    let has = app[&WEB].live.get(&id).map(|live| &live.file);
    if match (&wanted, has) {
        (Some(wanted), Some(has)) => wanted.same(has) && wanted.project == has.project,
        (None, None) => true,
        _ => false,
    } {
        return false;
    }
    let live = wanted.and_then(|file| {
        let slot = NativeView::new();
        let page = Page::new(&slot, SCROLL_SCRIPT, app[&WEB].waker.clone()?)?;
        let entry = folder_of(&file).1.to_owned();
        page.open(&entry);
        Some(Live {
            files: PageFiles::new(&app[&STORE], &file),
            file,
            entry,
            slot,
            page,
            worn: RefCell::new(None),
            is_loaded: false,
            is_settled: false,
            problem: None,
        })
    });
    let webs = &mut app[&WEB];
    match live {
        Some(live) => webs.live.insert(id, live),
        None => webs.live.remove(&id),
    };
    true
}

fn hear(app: &mut App, id: Target, tx: &mut Tx) -> bool {
    let has_news = |live: &Live| live.page.has_events() || live.files.has_news();
    if !app[&WEB].live.get(&id).is_some_and(has_news) {
        return false;
    }
    let mut links = vec![];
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
                    live.page.answer(number, Some((path.as_str(), &bytes)));
                }
                ReadResult::TooLarge => {
                    live.page.answer(number, None);
                    if is_entry {
                        live.problem = Some(Problem::Message(
                            "This page is too large to preview (8 MB or more)".into(),
                        ));
                        live.files.loaded();
                    }
                }
                ReadResult::Missing => {
                    live.page.answer(number, None);
                    if is_entry {
                        live.problem = Some(Problem::Unread("Cannot preview this file (it cannot be read)".into()));
                        live.files.loaded();
                    }
                }
                ReadResult::Unread(why) => {
                    live.page.answer(number, None);
                    if is_entry {
                        live.problem = Some(Problem::Unread(why));
                        live.files.loaded();
                    }
                }
            }
        }
        if live.files.have_changed() {
            live.is_loaded = false;
            live.problem = None;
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
                    live.is_loaded = true;
                    live.is_settled = true;
                    live.problem = None;
                    live.files.loaded();
                    let [x, y] = *scroll;
                    if (x, y) != (0.0, 0.0) {
                        live.page.run(&format!("vibest.restore({x}, {y})"));
                    }
                }
                Event::Said(words) => {
                    if live.is_loaded
                        && let Ok(at) = serde_json::from_str::<[f32; 2]>(&words)
                    {
                        *scroll = at;
                    }
                }
                Event::Link(url) => links.push(url),
                Event::Failed(why) => {
                    live.is_loaded = false;
                    live.problem = Some(Problem::Unread(why));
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
    true
}

/// A link to another file inside the page's allowed folder opens that file; one to the web opens in the browser.
fn follow_link(app: &mut App, id: Target, url: &str, tx: &mut Tx) {
    if url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:") {
        return vibest_ui::prose::open_url(app, url, tx);
    }
    let Some(path) = vibest_page::path_of(url).filter(|path| is_inside(path)) else {
        return;
    };
    let Some(file) = app[&WEB].live.get(&id).map(|live| live.file.clone()) else {
        return;
    };
    let root = folder_of(&file).0.to_owned();
    let file = PanelFile {
        path: format!("{root}{path}"),
        ..file
    };
    app[&STORE].open_item(PanelItem::File(file), false);
}
