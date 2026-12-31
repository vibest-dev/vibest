//! Remote `http://` / `https://` web page state and views inside Attention's standalone viewer: 10-second load
//! timeout, plain error view with Try again and Open in browser, and Linux developer-tools stand-in fetch/render.

use std::cell::{Cell, RefCell};
use std::collections::{HashSet, VecDeque};

use rune::{El, NativeView, Tx, WakeKey, col, row, text};
use rune_kit::Kit;
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
use vibest_client::exec::{Command, Exec, Output};
use vibest_client::store::{AskKey, STORE, attention_web_review_key};
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
use vibest_client::work::{Job, Work};
use vibest_kernel::App;
use vibest_page::Page;
use vibest_state::attention_links::canonical_web_url;
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
use vibest_state::attention_links::web_host;
use vibest_state::comments::Comment;
use vibest_ui::marks::Tool;
use vibest_ui::parts::pill;
use vibest_ui::prose::{open_url, selectable};
use vibest_ui::style::{SPACING_2, SPACING_3, SPACING_4, TEXT_SM};
use vibest_ui::theme::Palette;

use super::WEB;
use super::field::{self, Settle};
use super::marks;
use super::page::{Live, PAGE_SCRIPT, Phase, Problem, Source};
use crate::preview::Target;
use crate::standalone;

pub(super) const LOAD_TIMEOUT: f64 = 10.0;
pub(super) const LOAD_FAILED: &str = "This page did not open.";
const TIMEOUT_WAKE: WakeKey = WakeKey::new(0x7669_6265_7765_6274);
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
const PENDING_MARKER: &[u8] = b"__VIBEST_PENDING__";

#[derive(Clone, Copy, Debug, PartialEq)]
enum LoadClock {
    Pending,
    Started(f64),
    Idle,
}

#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
struct PendingFetch {
    id: u64,
    url: String,
    job: Job<Result<Output, String>>,
}

pub(super) struct WebSource {
    pub(super) ask: AskKey,
    pub(super) url: String,
    pub(super) canonical_url: String,
    pub(super) pending_url: Option<String>,
    clock: LoadClock,
    #[cfg(all(not(target_os = "macos"), feature = "tooling"))]
    fetches: Vec<PendingFetch>,
}

impl WebSource {
    pub(super) fn new(ask: AskKey, url: String) -> Self {
        let canonical_url = canonical_web_url(&url);
        Self {
            ask,
            url,
            canonical_url,
            pending_url: None,
            clock: LoadClock::Pending,
            #[cfg(all(not(target_os = "macos"), feature = "tooling"))]
            fetches: Vec::new(),
        }
    }

    pub(super) fn arm_timeout(&mut self) {
        self.clock = LoadClock::Pending;
    }

    pub(super) fn mark_done(&mut self) {
        self.clock = LoadClock::Idle;
        self.pending_url = None;
    }

    pub(super) fn on_started(&mut self, url: Option<String>, now: f64, tx: &mut Tx) {
        let same_url = url
            .as_deref()
            .is_some_and(|next| canonical_web_url(next) == self.canonical_url);
        if let Some(url) = url {
            self.pending_url = Some(url);
        }
        if !same_url || self.clock == LoadClock::Idle {
            self.clock = LoadClock::Started(now);
            tx.wake_at_key(TIMEOUT_WAKE, now + LOAD_TIMEOUT);
        }
    }

    pub(super) fn on_failed(&mut self) -> Option<String> {
        let pending = self.pending_url.take();
        if let Some(url) = &pending {
            self.url.clone_from(url);
        }
        self.mark_done();
        pending
    }

    pub(super) fn has_news(&self) -> bool {
        #[cfg(all(not(target_os = "macos"), feature = "tooling"))]
        {
            self.fetches.iter().any(|pending| pending.job.is_ready())
        }
        #[cfg(any(target_os = "macos", not(feature = "tooling")))]
        {
            false
        }
    }

    pub(super) fn drain_fetches(&mut self, page: &Page) {
        #[cfg(all(not(target_os = "macos"), feature = "tooling"))]
        {
            for (number, url, bytes) in self.take_fetches() {
                page.answer(number, bytes.as_deref().map(|b| (url.as_str(), b)));
            }
        }
        #[cfg(any(target_os = "macos", not(feature = "tooling")))]
        let _ = page;
    }

    pub(super) fn tick_timeout(&mut self, now: f64, tx: &mut Tx) -> bool {
        match self.clock {
            LoadClock::Idle => false,
            LoadClock::Pending => {
                self.clock = LoadClock::Started(now);
                tx.wake_at_key(TIMEOUT_WAKE, now + LOAD_TIMEOUT);
                false
            }
            LoadClock::Started(started) => {
                let due = started + LOAD_TIMEOUT;
                if now >= due {
                    self.clock = LoadClock::Idle;
                    true
                } else {
                    tx.wake_at_key(TIMEOUT_WAKE, due);
                    false
                }
            }
        }
    }

    #[cfg(all(not(target_os = "macos"), feature = "tooling"))]
    pub(super) fn fetch(&mut self, exec: &Exec, work: &Work, id: u64, url: String) {
        let canonical = canonical_web_url(&url);
        let job = work.start(exec.run(Command::new(None, None, &["web-page", &canonical])));
        self.fetches.push(PendingFetch { id, url, job });
    }

    #[cfg(all(not(target_os = "macos"), feature = "tooling"))]
    fn take_fetches(&mut self) -> Vec<(u64, String, Option<Vec<u8>>)> {
        let mut ready = Vec::new();
        let mut i = 0;
        while i < self.fetches.len() {
            if self.fetches[i].job.is_ready() {
                let mut pending = self.fetches.remove(i);
                if let Some(res) = pending.job.take() {
                    match res {
                        Ok(out) if out.ok() && out.stdout == PENDING_MARKER => {}
                        Ok(out) if out.ok() => ready.push((pending.id, pending.url, Some(out.stdout))),
                        _ => ready.push((pending.id, pending.url, None)),
                    }
                }
            } else {
                i += 1;
            }
        }
        ready
    }

    #[cfg(all(not(target_os = "macos"), feature = "tooling"))]
    pub(super) fn clear_fetches(&mut self) {
        self.fetches.clear();
    }
}

pub(super) fn sync_web(app: &mut App, id: Target) -> Option<bool> {
    if id != Target::Slot {
        return None;
    }
    let (ask, url) = standalone::web_target(app)?;
    // The whole address moves the page; without its anchor it is only the key of the comments.
    let matches = app[&WEB]
        .live
        .get(&id)
        .is_some_and(|live| matches!(&live.source, Source::Web(web) if web.ask == ask && web.url == url));
    if matches {
        return Some(false);
    }
    let next = create_live(app, id, ask, url);
    let had = super::page::drop_live(app, id);
    Some(match next {
        Some(live) => {
            app[&WEB].live.insert(id, live);
            true
        }
        None => had,
    })
}

pub(super) fn start_fetches(app: &mut App, id: Target, asks: Vec<(u64, String)>) {
    #[cfg(all(not(target_os = "macos"), feature = "tooling"))]
    if !asks.is_empty() {
        let exec = app[&STORE].exec().clone();
        let work = app[&STORE].work().clone();
        if let Some(live) = app[&WEB].live.get_mut(&id)
            && let Source::Web(web) = &mut live.source
        {
            for (req_id, url) in asks {
                web.fetch(&exec, &work, req_id, url);
            }
        }
    }
    #[cfg(any(target_os = "macos", not(feature = "tooling")))]
    let _ = (app, id, asks);
}

pub(super) fn create_live(app: &App, id: Target, ask: AskKey, url: String) -> Option<Live> {
    let slot = NativeView::new();
    let page = Page::new_web(&slot, PAGE_SCRIPT, app[&WEB].waker.clone()?)?;
    let review_key = attention_web_review_key(&ask, &url);
    let draft_key = marks::draft_key(id, &review_key);
    page.open_url(&url);
    Some(Live {
        source: Source::Web(WebSource::new(ask, url)),
        review_key,
        draft_key,
        slot,
        page,
        worn: RefCell::new(None),
        bottom_inset: Cell::new(0.0),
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

pub(super) fn check_timeout(app: &mut App, id: Target, drawn: bool, now: f64, tx: &mut Tx) -> bool {
    if !drawn {
        return false;
    }
    let mut timed_out_nav = None;
    let timed_out = if let Some(live) = app[&WEB].live.get_mut(&id)
        && let Source::Web(web) = &mut live.source
        && web.tick_timeout(now, tx)
    {
        live.page.stop();
        #[cfg(all(not(target_os = "macos"), feature = "tooling"))]
        web.clear_fetches();
        live.entry_ok = false;
        live.is_settled = false;
        live.phase = Phase::Failed(Problem::Unread(LOAD_FAILED.into()));
        if let Some(pending) = web.pending_url.take() {
            web.url = pending.clone();
            timed_out_nav = Some(pending);
        }
        true
    } else {
        false
    };
    if let Some(url) = timed_out_nav {
        apply_navigation(app, id, url, None, false);
    }
    timed_out
}

/// The elements of the marks left behind are not gone, only not shown: the answer still names them.
fn forget_places(app: &mut App, id: Target) {
    let Some(review) = app[&WEB]
        .live
        .get(&id)
        .and_then(|live| app[&STORE].review(&live.review_key))
    else {
        return;
    };
    let marks: Vec<u64> = review
        .all()
        .filter_map(Comment::page)
        .map(|page| page.mark_id)
        .collect();
    for mark_id in marks {
        app[&WEB].marks.rects.remove(&mark_id);
    }
}

/// Applies a web URL/title update; returns `true` when an SPA navigation switched canonical URL on an already-settled
/// page so `marks::find_on_load` restores marks for the new address.
pub(super) fn apply_navigation(app: &mut App, id: Target, url: String, title: Option<String>, is_spa: bool) -> bool {
    let next_canon = canonical_web_url(&url);
    let old_canon = app[&WEB].live.get(&id).and_then(|live| match &live.source {
        Source::Web(web) => Some(web.canonical_url.clone()),
        Source::File { .. } => None,
    });
    let Some(old_canon) = old_canon else {
        return false;
    };
    if old_canon != next_canon {
        field::settle(app, id, Settle::Leave);
        forget_places(app, id);
        let settled = if let Some(live) = app[&WEB].live.get_mut(&id)
            && let Source::Web(web) = &mut live.source
        {
            let next_key = attention_web_review_key(&web.ask, &url);
            web.url = url.clone();
            web.canonical_url = next_canon;
            web.pending_url = None;
            live.review_key = next_key;
            live.draft_key = marks::draft_key(id, &live.review_key);
            live.tracked.clear();
            live.is_settled
        } else {
            false
        };
        standalone::update_web(app, url, title);
        crate::comments::sync_target(app, id);
        return is_spa && settled;
    }
    if let Some(live) = app[&WEB].live.get_mut(&id)
        && let Source::Web(web) = &mut live.source
    {
        web.url = url.clone();
    }
    standalone::update_web(app, url, title);
    false
}

pub(super) fn retry_web(app: &mut App) {
    let Some(live) = app[&WEB].live.get_mut(&Target::Slot) else {
        return;
    };
    let Source::Web(web) = &mut live.source else {
        return;
    };
    let url = web.url.clone();
    web.pending_url = None;
    web.arm_timeout();
    #[cfg(all(not(target_os = "macos"), feature = "tooling"))]
    web.clear_fetches();
    live.phase = Phase::Loading;
    live.is_settled = false;
    live.over = None;
    live.page.open_url(&url);
}

pub(super) fn error_view(url: String, p: &Palette, k: &Kit) -> El {
    let retry = pill("Try again", true)
        .on_press(|app: &mut App| retry_web(app))
        .build(k)
        .key("web-try-again");
    let open = pill("Open in browser", false)
        .on_press(move |app: &mut App, tx: &mut Tx| open_url(app, &url, tx))
        .build(k)
        .key("web-open-browser");
    col()
        .key("web-error")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .center()
        .padding(SPACING_4)
        .gap(SPACING_3)
        .child(selectable(text(LOAD_FAILED).font(TEXT_SM).color(p.foreground)).key("web-error-message"))
        .child(row().center_y().gap(SPACING_2).child(retry).child(open))
}

pub(crate) fn unavailable_view(url: String, k: &Kit, p: &Palette) -> El {
    let open = pill("Open in browser", false)
        .on_press(move |app: &mut App, tx: &mut Tx| open_url(app, &url, tx))
        .build(k)
        .key("web-open-browser");
    col()
        .key("web-error")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .center()
        .padding(SPACING_4)
        .gap(SPACING_3)
        .child(selectable(text(LOAD_FAILED).font(TEXT_SM).color(p.foreground)).key("web-error-message"))
        .child(open)
}

#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
pub(super) fn stand_in_body(id: Target, live: &Live, p: &Palette) -> El {
    use rune::WheelEvent;
    use vibest_ui::parts::card;
    use vibest_ui::style::{EDGE, INLINE_GAP, TEXT_XS};

    if !live.is_settled {
        return col()
            .key("file-message")
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .padding(EDGE)
            .child(selectable(
                text("Loading page…")
                    .font(TEXT_SM)
                    .color(p.muted_foreground)
                    .wrap()
                    .w_full(),
            ));
    }
    let snap = live.page.stand_in();
    let heading = snap
        .title
        .clone()
        .or_else(|| web_host(&snap.path))
        .unwrap_or_else(|| snap.path.clone());
    let scroll = format!("Scroll: {}, {}", snap.scroll[0] as i32, snap.scroll[1] as i32);
    let links = snap
        .web_links
        .into_iter()
        .enumerate()
        .map(|(i, (label, href, new_win))| {
            row()
                .key(format!("page-link-{i}"))
                .role("link")
                .label(label.clone())
                .focusable(true)
                .on_press(move |app: &mut App| {
                    if let Some(live) = app[&WEB].live.get(&id) {
                        live.page.click_web_link(&href, new_win);
                    }
                })
                .child(text(label).font(TEXT_XS).color(p.foreground))
        });
    let box_el = card(p)
        .key("page-standin")
        .role("region")
        .label("Live web page stand-in")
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
        .child(selectable(
            text(snap.path).font(TEXT_XS).color(p.muted_foreground).wrap().w_full(),
        ))
        .child(selectable(
            text("Loaded").font(TEXT_XS).color(p.muted_foreground).wrap().w_full(),
        ))
        .child(selectable(
            text(scroll).font(TEXT_XS).color(p.muted_foreground).wrap().w_full(),
        ))
        .children(links);
    col().w_full().h_full().padding(EDGE).child(box_el)
}
