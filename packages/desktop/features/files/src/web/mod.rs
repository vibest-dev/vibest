//! An HTML file shown live in place of its source, reloaded in place when its files change, keeping its scroll
//! position, with numbered point comments kept in `ReviewStore` and sent with per-comment page screenshots (or
//! collected into the Attention answer when opened from a question).

mod bar;
mod feedback;
#[cfg(test)]
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
mod feedback_tests;
mod feedback_view;
mod field;
mod marks;
mod page;
mod protocol;
mod sending;
#[cfg(test)]
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
mod tests;

use std::collections::HashMap;

use rune::{Tx, Waker};
use vibest_client::preview::{Content, is_html};
use vibest_client::store::{AskKey, parse_attention_review_key};
use vibest_kernel::{App, Slot};
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::marks::is_drawing;

pub(crate) use self::field::{button, captures_keys, on_key};
pub(crate) use self::marks::{is_gone as is_mark_gone, place_of, reconcile, reveal_mark};
pub(crate) use self::page::view;
pub(crate) use self::sending::send_comments;
use crate::preview::Target;

/// Machine and file path identifying one open HTML file across tabs and reloads.
pub(super) type Key = (Option<String>, String);

#[derive(Default)]
pub(crate) struct Webs {
    waker: Option<Waker>,
    live: HashMap<Target, page::Live>,
    /// Live mount counts for drawn `file-page` elements; paired with `Store::visible()` as the single drawn test.
    mounted: HashMap<Target, usize>,
    scroll: HashMap<Key, [f32; 2]>,
    marks: marks::PageMarks,
    bars: bar::Bars,
    feedback: feedback::Feedback,
}

pub(crate) static WEB: Slot<Webs> = Slot::new();

pub(crate) fn start(app: &mut App, waker: Waker) {
    app[&WEB].waker = Some(waker);
}

pub(super) fn key(file: &PanelFile) -> Key {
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
pub(super) fn shown(app: &App, id: Target) -> Option<PanelFile> {
    let is_shown = has_page(app, id) && !id.md_source(app);
    id.preview(app).file().filter(|_| is_shown).cloned()
}

/// Settles any in-progress page comment and clears marking overlays when leaving `id`.
pub(crate) fn settle_leave(app: &mut App, id: Target) {
    field::settle(app, id, field::Settle::Leave);
}

/// Keeps any in-progress page comment on Attention's standalone viewer.
pub(crate) fn flush_slot(app: &mut App) {
    field::settle(app, Target::Slot, field::Settle::Keep);
}

/// Clears any active mid-drag drawing draft on Attention's standalone viewer only if it belongs to `ask`.
pub(crate) fn clear_slot_draft_for(app: &mut App, ask: &AskKey) {
    if slot_drawing_ask(app).as_ref() == Some(ask) {
        field::clear_target_draft(app, Target::Slot);
    }
}

/// Question whose page in Attention's standalone viewer currently has an active mid-drag drawing.
pub(crate) fn slot_drawing_ask(app: &App) -> Option<AskKey> {
    let live = app[&WEB].live.get(&Target::Slot)?;
    if !is_drawing(app, &live.draft_key) {
        return None;
    }
    let (env_id, ask_id, _, _) = parse_attention_review_key(&live.review_key)?;
    Some((env_id.to_owned(), ask_id.to_owned()))
}

/// Handles Escape for an active page comment list, field, or marking mode on Attention's standalone viewer.
pub(crate) fn escape_slot(app: &mut App, tx: &mut Tx) -> bool {
    field::escape_if_active(app, Target::Slot, tx)
}

/// Reveals and edits `comment_id` on Attention's standalone viewer if its live page is settled on `review_key`.
pub(crate) fn reveal_slot_comment(app: &mut App, review_key: &str, comment_id: u64, tx: &mut Tx) -> bool {
    let ready = app[&WEB]
        .live
        .get(&Target::Slot)
        .is_some_and(|live| live.is_settled && live.review_key == review_key);
    if !ready {
        return false;
    }
    marks::open_comment(app, Target::Slot, comment_id, tx);
    true
}

/// Flushes locally typed edits on live HTML pages before `Pages::sync_tabs` can remove a closed tab's view.
pub(crate) fn flush_live(app: &mut App) {
    let ids: Vec<Target> = app[&WEB].live.keys().copied().collect();
    for id in ids {
        if id.exists(app) {
            crate::comments::flush_target(app, id);
        }
    }
}

/// Reveals and flashes the HTML element matching `selector` on `path` (called when clicking a line in Chat).
pub(crate) fn peek_selector(app: &mut App, id: Target, path: String, selector: String) {
    feedback_view::peek_selector(app, id, path, selector);
}

/// Turns off any `Before` overlay and clears answered state when switching to HTML source view.
pub(crate) fn on_switch_to_source(app: &mut App, id: Target) {
    if let Some(key) = app[&WEB].live.get(&id).map(|live| live.review_key.clone()) {
        feedback::turn_off_before(app, &key);
        feedback::finish_answered(app, &key);
    }
}

/// Follows drawn HTML targets, pauses file reading/watching when off-screen, reconciles marks with `ReviewStore`, and
/// handles page, file, and snapshot events.
pub(crate) fn poll(app: &mut App, ids: &[Target], now: f64, tx: &mut Tx) -> bool {
    let mut changed = feedback::poll(app, now, tx);
    changed |= bar::poll(app, now, tx);
    changed |= page::poll(app, ids, tx);
    for id in ids.iter().copied() {
        changed |= marks::reconcile(app, id);
    }
    marks::gc_unused(app);
    changed
}

#[cfg(all(test, not(target_os = "macos"), feature = "tooling"))]
mod slot_tests {
    use std::sync::Arc;
    use std::time::Duration;

    use rune::{Cx, El, Env, Runtime};
    use serde_json::{Value, json};
    use tokio::runtime::Handle;
    use tokio::sync::Notify;
    use vibest_client::cores::Cores;
    use vibest_client::exec::Exec;
    use vibest_client::fake::FakeVibestd;
    use vibest_client::live::Live as LiveClient;
    use vibest_client::settings::files::{FILES, Files as FileSettings};
    use vibest_client::store::{Page as StorePage, STORE, Store};
    use vibest_client::work::Work;

    use super::*;
    use crate::standalone;

    const ENV: &str = "00000000-0000-4000-8000-000000000001";
    const HTML: &str = "<!doctype html>\n<html><head><title>Draft</title></head>\
<body><h1 id=\"hero\" data-rect=\"20,20,220,80\">Draft</h1></body></html>\n";

    #[tokio::test]
    async fn reconcile_clears_active_slot_stroke_only_for_its_own_question() {
        let raw = include_str!("../../../../../state/fixtures/focus.json");
        let fixture: Value = serde_json::from_str(raw).expect("parse focus fixture");
        let vibestd = FakeVibestd::from_state_fixture(&fixture);
        vibestd
            .data()
            .answers
            .insert(format!("GET /api/session/status {ENV}"), json!({}));

        let woken = Arc::new(Notify::new());
        let wake = woken.clone();
        let waker: rune::Waker = Arc::new(move || wake.notify_one());
        let work = Work::new(Handle::current(), waker.clone());
        let (live_client, snapshots) = LiveClient::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
        tokio::spawn(live_client.run());
        let files_settings = FileSettings::new(None, &work);
        let exec = Exec::played(&json!([
            { "words": ["files", "/work/v1.html"], "stdout": HTML },
            { "words": ["page", "/work/", "v1.html"], "stdout": HTML },
            { "words": ["page-sums", "/work/"], "stdout": "12345 120 v1.html\n" }
        ]));
        let mut store = Store::new(snapshots, vibestd.client(), Cores::new(|_| None), exec, work);
        store.set_visible(true);
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while {
            if store.has_news() {
                store.poll();
            }
            store.groups().is_empty()
        } {
            tokio::time::timeout_at(deadline, woken.notified())
                .await
                .expect("store groups loaded");
        }
        store.open(StorePage::Attention);

        let mut app = App::new(&[vibest_ui::register, crate::register]);
        app.put(&STORE, store);
        app.put(&FILES, files_settings);
        app.start(waker);

        let ask_a = (ENV.to_owned(), "att_000000000001FixtureFixture".to_owned());
        let ask_b = (ENV.to_owned(), "att_000000000002FixtureFixture".to_owned());
        let file = PanelFile {
            path: "/work/v1.html".into(),
            ..PanelFile::default()
        };
        standalone::sync(&mut app, Some((ask_a.clone(), file, None)));

        fn test_view(app: &App, cx: &mut Cx<App>) -> El {
            vibest_ui::look::wear(app, cx, |cx| standalone::view(app, cx, 0.0))
        }
        fn tick(app: &mut App, now: f64, tx: &mut Tx) -> bool {
            let mut changed = false;
            if app[&STORE].has_news() {
                app[&STORE].poll();
                changed = true;
            }
            changed | crate::poll(app, now, tx)
        }

        let mut rt = Runtime::new(app, test_view, (800.0, 600.0), Env::new(false, 1.0));
        rt.core_mut().reduced_motion = true;
        rt.poll = Some(tick);

        let mut t = 0.0;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        loop {
            t += 1.0 / 60.0;
            rt.frame(t);
            if rt.state[&WEB]
                .live
                .get(&Target::Slot)
                .is_some_and(|live| live.is_settled)
            {
                break;
            }
            tokio::time::timeout_at(deadline, woken.notified())
                .await
                .expect("slot page settled");
        }

        rt.state[&WEB].live.get_mut(&Target::Slot).expect("slot live").pointing = true;
        for _ in 0..3 {
            t += 1.0 / 60.0;
            rt.frame(t);
            rt.settle_all();
        }
        let capture = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("hub-page-marks-0-capture"))
            .expect("slot capture")
            .rect;

        // Start dragging a box on ask_a without releasing.
        rt.pointer_down(capture[0] + 16.0, capture[1] + 16.0);
        t += 1.0 / 60.0;
        rt.frame(t);
        rt.pointer_move(capture[0] + 140.0, capture[1] + 90.0);
        t += 1.0 / 60.0;
        rt.frame(t);
        assert_eq!(standalone::drawing_ask(&rt.state), Some(ask_a.clone()));

        // Reconciling a different question (ask_b) must leave ask_a's in-progress stroke intact.
        standalone::reconcile_comments(&mut rt.state, &ask_b);
        assert_eq!(standalone::drawing_ask(&rt.state), Some(ask_a.clone()));

        // Reconciling ask_a itself clears its active stroke.
        standalone::reconcile_comments(&mut rt.state, &ask_a);
        assert_eq!(standalone::drawing_ask(&rt.state), None);
    }
}
