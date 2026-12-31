//! Live HTML page lifecycle: mounting/unmounting the native web view (or Linux developer-tools stand-in), serving
//! confined files, watching for reloads, restoring scroll, and routing script messages.

use std::cell::RefCell;
use std::collections::{HashSet, VecDeque};

use rune::{Cx, El, NativeView, Tx, col, el, text};
use rune_kit::Kit;
use vibest_client::page_files::{PageFiles, ReadResult, folder_of, is_inside};
use vibest_client::settings::files::FILES;
use vibest_client::store::{Page as StorePage, STORE};
use vibest_kernel::App;
use vibest_page::{Event, Page};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{PanelFile, PanelTab, file_name};
use vibest_ui::marks::{HoverTarget, Tool};
use vibest_ui::parts::unread_tone;
use vibest_ui::prose::selectable;
use vibest_ui::style::{EDGE, TEXT_SM};
use vibest_ui::theme::Palette;

use super::bar;
use super::field::{self, Settle};
use super::marks::{self, PendingPicture};
use super::protocol::{MarkSnapshot, Said, parse_said};
use super::remote::{self, WebSource};
use super::{Key, WEB, key, shown};
use crate::preview::Target;
use crate::{PAGE, standalone};

/// Isolated-world script injected into live HTML pages. `textOf` with its two tag sets is adapted from Prototypie,
/// `apps/native/crates/proto-web/src/mac/annotate.js` at `fae719262` (MIT); changed to skip form fields, editable
/// elements, and hidden nodes and to treat non-inline computed display values as block boundaries.
pub(super) const PAGE_SCRIPT: &str = include_str!("page.js");

/// The room the page is in, whose size says what is seen of it.
pub(super) const ROOM: &str = "page-room";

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

/// Whether a live page serves confined local files or a remote web address.
pub(super) enum Source {
    File {
        file: PanelFile,
        entry: String,
        files: Box<PageFiles>,
    },
    Web(WebSource),
}

/// A live page currently mounted for one preview target.
pub(super) struct Live {
    pub(super) source: Source,
    pub(super) review_key: String,
    /// Per-target and per-review key for unfinished drag drafts in `vibest_ui::marks::DRAFTS`.
    pub(super) draft_key: String,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub(super) slot: NativeView,
    pub(super) page: Page,
    /// The look, palette, zoom, and viewport size last sent to the web view.
    pub(super) worn: RefCell<Option<Worn>>,
    /// True only once the current load's entry file succeeded, so an empty 404 `Event::Loaded` never clears an error.
    pub(super) entry_ok: bool,
    /// True once the page has finished loading at least once (preserved across in-place reloads to avoid flicker).
    pub(super) is_settled: bool,
    pub(super) phase: Phase,
    /// Visible page size reported by the script (excluding scrollbars).
    pub(super) view: Option<[f32; 2]>,
    /// True while marking mode is active on this page.
    pub(super) pointing: bool,
    /// Active marking tool (`Point`, `Arrow`, or `Pen`).
    pub(super) tool: Tool,
    /// Element currently under the pointer or keyboard focus while marking.
    pub(super) over: Option<HoverTarget>,
    /// `mark_id`s currently registered in the page script's `kept` map.
    pub(super) tracked: HashSet<u64>,
    /// Pending `page.picture()` snapshots in FIFO order.
    pub(super) pictured: VecDeque<PendingPicture>,
    /// `Asked` and `Loaded` events that arrived alongside a background picture drain and wait until the page is shown.
    pub(super) deferred: Vec<Event>,
}

impl Live {
    pub(super) fn file(&self) -> Option<&PanelFile> {
        match &self.source {
            Source::File { file, .. } => Some(file),
            Source::Web(_) => None,
        }
    }

    pub(super) fn is_web(&self) -> bool {
        matches!(self.source, Source::Web(_))
    }

    pub(super) fn web_url(&self) -> Option<&str> {
        match &self.source {
            Source::Web(web) => Some(&web.url),
            Source::File { .. } => None,
        }
    }

    pub(super) fn comment_label(&self) -> String {
        match &self.source {
            Source::File { file, .. } => file_name(&file.path).into(),
            Source::Web(web) => web.canonical_url.clone(),
        }
    }

    fn scroll_key(&self) -> Key {
        match &self.source {
            Source::File { file, .. } => key(file),
            Source::Web(web) => (None, web.canonical_url.clone()),
        }
    }

    fn set_visible(&mut self, visible: bool) {
        if let Source::File { files, .. } = &mut self.source {
            files.set_visible(visible);
        }
    }

    fn has_source_news(&self) -> bool {
        match &self.source {
            Source::File { files, .. } => files.has_news(),
            Source::Web(web) => web.has_news(),
        }
    }
}

/// How the page is drawn: its composited screenshots follow these too.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Worn {
    pub(super) palette: Palette,
    pub(super) is_dark: bool,
    pub(super) zoom: f32,
    pub(super) size: [f32; 2],
}

struct MarkUpdate {
    review_key: String,
    snap: MarkSnapshot,
    is_change: bool,
}

/// True only when this target's view is mounted in the live Rune tree, the window is visible, and the target still
/// belongs to the screen currently shown (never indexing `Pages` for a removed or other-project tab).
fn is_drawn(app: &App, id: Target) -> bool {
    if !app[&STORE].visible() || app[&WEB].mounted.get(&id).copied().unwrap_or(0) == 0 {
        return false;
    }
    match id {
        Target::Page(page_id) => app[&PAGE].visible().any(|visible| visible == page_id),
        Target::Slot => *app[&STORE].page() == StorePage::Attention || app[&STORE].shows(PanelTab::Overview),
    }
}

fn mount(app: &mut App, id: Target) {
    *app[&WEB].mounted.entry(id).or_default() += 1;
    sync_target(app, id);
}

fn unmount(app: &mut App, id: Target) {
    let empty = app[&WEB].mounted.get_mut(&id).is_some_and(|count| {
        *count = count.saturating_sub(1);
        *count == 0
    });
    if empty {
        field::settle(app, id, Settle::Leave);
        app[&WEB].mounted.remove(&id);
        if let Some(live) = app[&WEB].live.get_mut(&id) {
            live.set_visible(false);
        }
    }
}

pub(super) fn poll(app: &mut App, ids: &[Target], now: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    let stale: Vec<Target> = app[&WEB].live.keys().copied().filter(|id| !ids.contains(id)).collect();
    for id in stale {
        drop_live(app, id);
        changed = true;
    }
    app[&WEB].mounted.retain(|id, _| ids.contains(id));
    for id in ids.iter().copied() {
        changed |= sync_target(app, id);
        changed |= hear(app, id, is_drawn(app, id), now, tx);
    }
    changed
}

fn create_live(app: &App, id: Target, file: PanelFile) -> Option<Live> {
    let slot = NativeView::new();
    let page = Page::new(&slot, PAGE_SCRIPT, app[&WEB].waker.clone()?)?;
    let review_key = id.review_key_for(app, &file);
    let entry = folder_of(&file).1.to_owned();
    let draft_key = marks::draft_key(id, &review_key);
    let files = Box::new(PageFiles::new(&app[&STORE], &file));
    page.open(&entry);
    Some(Live {
        source: Source::File { file, entry, files },
        review_key,
        draft_key,
        slot,
        page,
        worn: RefCell::new(None),
        entry_ok: false,
        is_settled: false,
        phase: Phase::Loading,
        view: None,
        pointing: false,
        tool: Tool::Point,
        over: None,
        tracked: HashSet::new(),
        pictured: VecDeque::new(),
        deferred: Vec::new(),
    })
}

pub(super) fn drop_live(app: &mut App, id: Target) -> bool {
    field::settle(app, id, Settle::Leave);
    let Some(mut live) = app[&WEB].live.remove(&id) else {
        return false;
    };
    marks::fail_pending_pictures(&mut app[&WEB].marks, &mut live);
    app[&WEB].marks.hovered_badge.remove(&id);
    app[&WEB].marks.exit_sent.remove(&id);
    bar::drop_target(app, id);
    true
}

/// Aligns `live[id]` with `shown(app, id)` or `standalone::web_target(app)` only while drawn; an undrawn target is
/// paused without asking for its preview or panel place.
fn sync_target(app: &mut App, id: Target) -> bool {
    if !is_drawn(app, id) {
        if let Some(live) = app[&WEB].live.get_mut(&id) {
            live.set_visible(false);
        }
        return false;
    }
    if let Some(changed) = remote::sync_web(app, id) {
        return changed;
    }
    let wanted = shown(app, id);
    let matches_current = match (&wanted, app[&WEB].live.get(&id)) {
        (Some(wanted), Some(live)) => live.file().is_some_and(|file| {
            wanted.same(file) && wanted.project == file.project && live.review_key == id.review_key_for(app, wanted)
        }),
        (None, None) => true,
        _ => false,
    };
    let mut changed = false;
    if !matches_current {
        let next = wanted.and_then(|file| create_live(app, id, file));
        let had = drop_live(app, id);
        changed = match next {
            Some(live) => {
                app[&WEB].live.insert(id, live);
                true
            }
            None => had,
        };
    }
    if let Some(live) = app[&WEB].live.get_mut(&id) {
        live.set_visible(true);
    }
    changed
}

/// Processes file and page callbacks when `drawn`, or drains only pending screenshot / mark-snapshot callbacks when
/// off-screen while deferring `Asked` and `Loaded` until the page is shown again.
fn hear(app: &mut App, id: Target, drawn: bool, now: f64, tx: &mut Tx) -> bool {
    let has_news = {
        let webs = &app[&WEB];
        webs.live.get(&id).is_some_and(|live| {
            if drawn {
                !live.deferred.is_empty() || live.page.has_events() || live.has_source_news()
            } else {
                marks::has_pending_pictures(&webs.marks, live) && live.page.has_events()
            }
        })
    };
    if !has_news {
        return remote::check_timeout(app, id, drawn, now, tx);
    }
    let mut links = vec![];
    let mut resolved_links = vec![];
    let mut reloaded_slot = false;
    let mut mark_updates: Vec<MarkUpdate> = vec![];
    let mut missed_marks: Vec<(String, u64)> = vec![];
    let mut web_navs: Vec<(String, Option<String>, bool)> = vec![];
    let mut web_asks: Vec<(u64, String)> = vec![];
    let mut places_changed = false;
    let mut loaded = false;
    let mut animate = false;

    {
        let webs = &mut app[&WEB];
        let Some(live) = webs.live.get_mut(&id) else {
            return false;
        };
        if drawn {
            let mut fail_pics = false;
            match &mut live.source {
                Source::File { entry, files, .. } => {
                    for (number, path, result) in files.take() {
                        let is_entry = path == *entry;
                        match result {
                            ReadResult::Ready(bytes) => {
                                if is_entry {
                                    live.entry_ok = true;
                                }
                                live.page.answer(number, Some((path.as_str(), &bytes)));
                            }
                            ReadResult::TooLarge | ReadResult::Missing | ReadResult::Unread(_) => {
                                if is_entry {
                                    let problem = match result {
                                        ReadResult::TooLarge => {
                                            Problem::Message("This page is too large to preview (8 MB or more)".into())
                                        }
                                        ReadResult::Missing => {
                                            Problem::Unread("Cannot preview this file (it cannot be read)".into())
                                        }
                                        ReadResult::Unread(why) => Problem::Unread(why),
                                        ReadResult::Ready(_) => unreachable!(),
                                    };
                                    live.entry_ok = false;
                                    live.phase = Phase::Failed(problem);
                                    fail_pics = true;
                                    files.loaded();
                                }
                                live.page.answer(number, None);
                            }
                        }
                    }
                    resolved_links.extend(files.take_links());
                    if files.have_changed() {
                        live.entry_ok = false;
                        live.phase = Phase::Loading;
                        live.over = None;
                        files.reloading();
                        if live.is_settled {
                            live.page.reload();
                        } else {
                            live.page.open(entry);
                        }
                        if id == Target::Slot {
                            reloaded_slot = true;
                        }
                    }
                }
                Source::Web(web) => web.drain_fetches(&live.page),
            }
            if fail_pics {
                marks::fail_pending_pictures(&mut webs.marks, live);
            }
        }
        let scroll = webs.scroll.entry(live.scroll_key()).or_default();
        let events = if drawn {
            std::mem::take(&mut live.deferred)
        } else {
            vec![]
        }
        .into_iter()
        .chain(live.page.take_events());
        for event in events {
            match event {
                Event::Asked { .. } | Event::Loaded if !drawn => live.deferred.push(event),
                Event::Asked { id: req_id, path } => match &mut live.source {
                    Source::File { files, .. } => files.read(req_id, path),
                    Source::Web(_) => web_asks.push((req_id, path)),
                },
                Event::Started(url) if drawn => {
                    if let Source::Web(web) = &mut live.source {
                        web.on_started(url, now, tx);
                    }
                }
                Event::Navigated { url, title } if drawn && live.is_web() => web_navs.push((url, title, false)),
                Event::Cancelled => {
                    if let Source::Web(web) = &mut live.source {
                        web.mark_done();
                    }
                }
                Event::Started(_) | Event::Navigated { .. } => {}
                Event::Loaded => {
                    match &mut live.source {
                        Source::File { files, .. } => {
                            if !live.entry_ok {
                                continue;
                            }
                            files.loaded();
                        }
                        Source::Web(web) => {
                            live.entry_ok = true;
                            web.mark_done();
                        }
                    }
                    live.phase = Phase::Loaded;
                    live.is_settled = true;
                    live.over = None;
                    loaded = true;
                    let [x, y] = *scroll;
                    // An anchor in the address wins over the place the reader had scrolled to.
                    if (x, y) != (0.0, 0.0) && !live.web_url().is_some_and(|url| url.contains('#')) {
                        live.page.run(&format!("vibest.restore({x}, {y})"));
                    }
                }
                Event::Pictured(bytes) => marks::on_pictured(&mut webs.marks, live, bytes),
                Event::Failed(why) => {
                    live.entry_ok = false;
                    live.phase = Phase::Failed(Problem::Unread(why));
                    marks::fail_pending_pictures(&mut webs.marks, live);
                    match &mut live.source {
                        Source::File { files, .. } => files.loaded(),
                        Source::Web(web) => {
                            live.is_settled = false;
                            if let Some(pending) = web.on_failed() {
                                web_navs.push((pending, None, false));
                            }
                        }
                    }
                }
                Event::Said(words) => match parse_said(&words) {
                    Some(Said::Kept(snap)) => {
                        live.view = snap.view.or(live.view);
                        mark_updates.push(MarkUpdate {
                            review_key: live.review_key.clone(),
                            snap,
                            is_change: false,
                        });
                        animate = true;
                    }
                    Some(Said::Changed(snap)) => {
                        live.view = snap.view.or(live.view);
                        mark_updates.push(MarkUpdate {
                            review_key: live.review_key.clone(),
                            snap,
                            is_change: true,
                        });
                        animate = true;
                    }
                    Some(Said::Missed { number }) => {
                        missed_marks.push((live.review_key.clone(), number));
                        animate = true;
                    }
                    Some(Said::Over { target }) if drawn => {
                        let next = if live.pointing { target } else { None };
                        if live.over != next {
                            live.over = next;
                            animate = true;
                        }
                    }
                    Some(Said::Places { at, view, marks }) if drawn => {
                        live.view = Some(view);
                        if live.phase == Phase::Loaded {
                            *scroll = at;
                        }
                        for placed in marks {
                            places_changed |=
                                marks::update_placed(&mut webs.marks, placed.number, placed.rect, placed.can_widen);
                        }
                    }
                    Some(Said::Link { href }) if drawn => links.push(href),
                    Some(Said::Meta { url, title }) if drawn && live.is_web() => {
                        web_navs.push((url, title, true));
                    }
                    _ => {}
                },
            }
        }
    }

    remote::start_fetches(app, id, web_asks);

    for (url, title, is_spa) in web_navs {
        if remote::apply_navigation(app, id, url, title, is_spa) {
            loaded = true;
        }
    }

    if loaded && let Some(review_key) = app[&WEB].live.get(&id).map(|live| live.review_key.clone()) {
        marks::find_on_load(app, id, &review_key);
    }
    for update in mark_updates {
        marks::on_mark_snapshot(app, id, &update.review_key, update.snap, update.is_change);
        places_changed = true;
    }
    for (review_key, mark_id) in missed_marks {
        if drawn {
            marks::on_missed(app, id, &review_key, mark_id, tx);
            places_changed = true;
        } else {
            marks::fail_picture(&mut app[&WEB].marks, mark_id);
        }
    }
    if !drawn {
        return true;
    }
    if animate {
        tx.animated();
    }
    if places_changed {
        crate::comments::sync_places_target(app, id);
    }
    if reloaded_slot {
        let mut preview = std::mem::take(&mut app[&standalone::SLOT].preview);
        preview.refresh(&app[&STORE]);
        app[&standalone::SLOT].preview = preview;
    }
    for url in links {
        follow_link(app, id, &url, tx);
    }
    for path in resolved_links {
        open_resolved_link(app, id, path);
    }
    let _ = remote::check_timeout(app, id, drawn, now, tx);
    true
}

/// External links open in the default browser; internal folder links are checked with the same confinement check as
/// reading and watching before opening.
fn follow_link(app: &mut App, id: Target, url: &str, tx: &mut Tx) {
    // A web page has no folder: nothing it links to is read from the project.
    if app[&WEB].live.get(&id).is_some_and(Live::is_web) {
        if vibest_page::opens_outside(url) {
            vibest_ui::prose::open_url(app, url, tx);
        }
        return;
    }
    if url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:") {
        return vibest_ui::prose::open_url(app, url, tx);
    }
    let Some(path) = vibest_page::path_of(url).filter(|path| is_inside(path)) else {
        return;
    };
    if let Some(live) = app[&WEB].live.get_mut(&id)
        && let Source::File { files, .. } = &mut live.source
    {
        files.resolve_link(path);
    }
}

fn open_resolved_link(app: &mut App, id: Target, path: String) {
    let Some(file) = app[&WEB].live.get(&id).and_then(Live::file).cloned() else {
        return;
    };
    let next = PanelFile { path, ..file };
    match id {
        Target::Page(_) => app[&STORE].open_item(PanelItem::File(next), false),
        Target::Slot => standalone::navigate(app, next),
    }
}

/// The live page with its marks overlay and floating comment card, or a short status line while loading or failed;
/// None when Source or another file is shown.
pub(crate) fn view(
    app: &App,
    id: Target,
    round_bottom_right: bool,
    bottom_inset: f32,
    cx: &mut Cx<App>,
    k: &Kit,
    p: &Palette,
) -> Option<El> {
    if !super::is_shown(app, id) {
        return None;
    }
    let is_web = id == Target::Slot && standalone::is_web(app);
    let inner = match app[&WEB].live.get(&id) {
        None => loading_message(is_web, p),
        Some(live) => match &live.phase {
            Phase::Failed(problem) => match live.web_url() {
                Some(url) => remote::error_view(url.to_owned(), p, k),
                None => problem_message(app, live, problem, p),
            },
            Phase::Loading | Phase::Loaded => {
                let size = cx.layout_size(&id.key(ROOM)).unwrap_or_default();
                let worn = Worn {
                    palette: p.clone(),
                    is_dark: k.dark,
                    zoom: app[&FILES].settings().zoom as f32,
                    size,
                };
                if live.worn.borrow().as_ref() != Some(&worn) {
                    live.page.wear(worn.is_dark, worn.zoom);
                    #[cfg(all(not(target_os = "macos"), feature = "tooling"))]
                    live.page.set_size(worn.size);
                    live.worn.replace(Some(worn));
                }
                let overlay = live
                    .is_settled
                    .then(|| marks::layer(app, id, live, size, round_bottom_right, cx, k));
                let floating_bar = live.is_settled.then(|| bar::view(app, id, live, size, k));
                let field = live.is_settled.then(|| field::view(app, id, live, size, cx, k));
                let mut room = col()
                    .key(id.key(ROOM))
                    .role("group")
                    .label("Page")
                    .w_full()
                    .grow(1.0)
                    .shrink()
                    .min_h(0.0)
                    .child(body(id, live, size, p))
                    .children(overlay)
                    .children(floating_bar)
                    .children(field);
                if id != Target::Slot {
                    room = room.on_escape(move |app: &mut App, tx: &mut Tx| field::escape_layer(app, id, tx));
                }
                room
            }
        },
    };
    Some(
        col()
            .key("file-page")
            .w_full()
            .h_full()
            .on_mount(move |app: &mut App, _| mount(app, id))
            .on_unmount(move |app: &mut App, _| unmount(app, id))
            .child(inner)
            .children((bottom_inset > 0.0).then(|| el().key("page-bottom-inset").w_full().h(bottom_inset))),
    )
}

fn loading_message(is_web: bool, p: &Palette) -> El {
    let words = if is_web { "Loading page…" } else { "Loading file…" };
    col()
        .key("file-message")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(EDGE)
        .child(selectable(
            text(words).font(TEXT_SM).color(p.muted_foreground).wrap().w_full(),
        ))
}

fn problem_message(app: &App, live: &Live, problem: &Problem, p: &Palette) -> El {
    let on = live.file().and_then(|file| file.on.as_deref());
    let tone = match problem {
        Problem::Message(_) => p.muted_foreground,
        Problem::Unread(_) => unread_tone(app[&STORE].is_away(on), p),
    };
    let words = match problem {
        Problem::Message(words) | Problem::Unread(words) => words.as_str(),
    };
    let line = selectable(text(words).font(TEXT_SM).color(tone).wrap().w_full()).key("page-problem");
    col()
        .key("file-message")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .padding(EDGE)
        .child(line)
}

#[cfg(target_os = "macos")]
fn body(id: Target, live: &Live, size: [f32; 2], p: &Palette) -> El {
    // Work around Rune's `rune-shell/src/native_view/apple_mask.rs` (`install_shape_layer`): on a newly mounted flipped
    // `ClipView`, `CALayer.contentsAreFlipped` can still be false until AppKit lays out the view, flipping the rounded
    // bottom-corner mask to the top until `clip_frame` changes size and triggers `mask_changed`. Remove this 1 pt height
    // nudge once Rune uses `NSView.isFlipped` or reapplies the mask after layout.
    let short = if live.is_settled { 0.0 } else { 1.0 };
    let host = col()
        .key(id.key("page-host"))
        .absolute(0.0, 0.0)
        .size(size[0], (size[1] - short).max(0.0))
        .native_view_under(&live.slot);
    let host = if live.pointing { host.inert() } else { host };
    let loading = (!live.is_settled).then(|| {
        let words = if live.is_web() {
            "Loading page…"
        } else {
            "Loading file…"
        };
        col()
            .key("file-message")
            .absolute(0.0, 0.0)
            .size(size[0], size[1])
            .fill(p.background)
            .padding(EDGE)
            .child(selectable(
                text(words).font(TEXT_SM).color(p.muted_foreground).wrap().w_full(),
            ))
    });
    col().w_full().h_full().child(host).children(loading)
}

#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
fn body(id: Target, live: &Live, _size: [f32; 2], p: &Palette) -> El {
    use rune::{WheelEvent, row};
    use vibest_ui::parts::card;
    use vibest_ui::style::{INLINE_GAP, TEXT_XS};

    if live.is_web() {
        return remote::stand_in_body(id, live, p);
    }
    if !live.is_settled {
        return loading_message(false, p);
    }
    let snap = live.page.stand_in();
    let heading = snap.title.as_deref().unwrap_or(snap.path.as_str()).to_owned();
    let status = if snap.reloads > 0 {
        format!("Loaded · reloaded {}", snap.reloads)
    } else {
        "Loaded".into()
    };
    let files = format!("Files: {}", snap.files.join(", "));
    let scroll = format!("Scroll: {}, {}", snap.scroll[0] as i32, snap.scroll[1] as i32);
    let status_el = selectable(text(status).font(TEXT_XS).color(p.muted_foreground).wrap().w_full());
    let status_el = if snap.reloads > 0 {
        status_el.key(format!("page-reloaded-{}", snap.reloads))
    } else {
        status_el
    };
    let links = snap.links.into_iter().enumerate().map(|(i, (label, href))| {
        row()
            .key(format!("page-link-{i}"))
            .role("link")
            .label(label.clone())
            .focusable(true)
            .on_press(move |app: &mut App| {
                if let Some(live) = app[&WEB].live.get(&id) {
                    live.page.click_link(&href);
                }
            })
            .child(text(label).font(TEXT_XS).color(p.foreground))
    });
    let files_el = selectable(text(files).font(TEXT_XS).color(p.muted_foreground).wrap().w_full());
    let files_el = if snap.pictures > 0 {
        files_el.key(format!("page-pictured-{}", snap.pictures))
    } else {
        files_el
    };
    let box_el = card(p)
        .key("page-standin")
        .role("region")
        .label("Live page stand-in")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .min_h(0.0)
        .gap(INLINE_GAP)
        .on_wheel(move |app: &mut App, event: WheelEvent, _| {
            if let Some(live) = app[&WEB].live.get(&id) {
                live.page.scroll_by(-event.dx, -event.dy);
            }
            true
        })
        .child(
            selectable(text(heading).font(TEXT_SM).color(p.foreground).wrap().w_full())
                .key(format!("page-path-{}", snap.path)),
        )
        .child(status_el)
        .child(files_el)
        .child(selectable(
            text(scroll).font(TEXT_XS).color(p.muted_foreground).wrap().w_full(),
        ))
        .children(links);
    col().w_full().h_full().padding(EDGE).child(box_el)
}

#[cfg(all(not(target_os = "macos"), not(feature = "tooling")))]
fn body(_id: Target, _live: &Live, _size: [f32; 2], _p: &Palette) -> El {
    col()
}
