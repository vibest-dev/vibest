//! An HTML file shown live in place of its source, reloaded in place when its files change, keeping its scroll
//! position, with numbered point comments kept in `ReviewStore` and sent with per-comment page screenshots (or
//! collected into the Attention answer when opened from a question).

mod bar;
mod body;
mod feedback;
#[cfg(test)]
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
mod feedback_tests;
mod feedback_view;
mod field;
mod marks;
mod page;
#[cfg(test)]
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
mod persist_tests;
mod pictures;
mod protocol;
mod remote;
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
pub(crate) use self::remote::unavailable_view;
pub(crate) use self::sending::send_comments;
use crate::preview::Target;
use crate::standalone;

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

/// Whether the file or web page on screen has a live page view.
pub(crate) fn has_page(app: &App, id: Target) -> bool {
    if !vibest_page::is_available() {
        return false;
    }
    if id == Target::Slot && standalone::is_web(app) {
        return true;
    }
    let preview = id.preview(app);
    let is_html = preview.file().is_some_and(|file| is_html(&file.path));
    is_html && matches!(preview.content(), Content::Text { .. })
}

pub(crate) fn is_shown(app: &App, id: Target) -> bool {
    shown(app, id).is_some() || (id == Target::Slot && vibest_page::is_available() && standalone::is_web(app))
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

/// Keeps any in-progress page comment and ends marking on Attention's standalone viewer.
pub(crate) fn flush_slot(app: &mut App) {
    field::settle(app, Target::Slot, field::Settle::Leave);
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

/// Whether any live page is still waiting on a viewport screenshot or a restored screenshot read from disk.
pub(crate) fn has_pending_pictures(app: &App) -> bool {
    let webs = &app[&WEB];
    !webs.marks.loading_pictures.is_empty() || webs.live.values().any(|live| !live.pictured.is_empty())
}

/// Follows drawn HTML targets, pauses file reading/watching when off-screen, reconciles marks with `ReviewStore`, and
/// handles page, file, and snapshot events.
pub(crate) fn poll(app: &mut App, ids: &[Target], now: f64, tx: &mut Tx) -> bool {
    let mut changed = feedback::poll(app, now, tx);
    changed |= bar::poll(app, now, tx);
    changed |= page::poll(app, ids, now, tx);
    changed |= pictures::poll_loading(app);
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
        standalone::sync(
            &mut app,
            Some(vibest_client::store::StandaloneTarget::File {
                ask: ask_a.clone(),
                file,
                mark: None,
            }),
        );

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

    #[tokio::test]
    async fn web_slot_navigates_restores_marks_times_out_after_ten_seconds_and_retries() {
        let raw = include_str!("../../../../../state/fixtures/focus.json");
        let fixture: Value = serde_json::from_str(raw).expect("parse focus fixture");
        let vibestd = FakeVibestd::from_state_fixture(&fixture);
        vibestd
            .data()
            .answers
            .insert(format!("GET /api/session/status {ENV}"), json!({}));

        let pricing_url = "http://100.64.0.10:8765/pricing";
        let about_url = "http://100.64.0.10:8765/about";
        let slow_url = "http://100.64.0.10:8765/slow";
        let pricing_html = r#"<!doctype html><html><head><title>Pricing</title></head><body><h2 id="team" data-rect="20,20,240,60">Team plan</h2><a href="/about">About</a></body></html>"#;
        let about_html = r#"<!doctype html><html><head><title>About</title></head><body><h1 id="about" data-rect="20,20,240,60">About us</h1><a href="/pricing#team">Back</a></body></html>"#;
        let slow_html = r#"<!doctype html><html><head><title>Recovered</title></head><body><p id="ok" data-rect="20,20,240,60">Back online</p></body></html>"#;

        let woken = Arc::new(Notify::new());
        let wake = woken.clone();
        let waker: rune::Waker = Arc::new(move || wake.notify_one());
        let work = Work::new(Handle::current(), waker.clone());
        let (live_client, snapshots) = LiveClient::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
        tokio::spawn(live_client.run());
        let files_settings = FileSettings::new(None, &work);
        let exec = Exec::played(&json!([
            { "words": ["web-page", pricing_url], "stdout": pricing_html },
            { "words": ["web-page", about_url], "stdout": about_html },
            { "words": ["web-page", slow_url], "stdout": "__VIBEST_PENDING__", "once": true },
            { "words": ["web-page", slow_url], "stdout": slow_html }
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

        let ask = (ENV.to_owned(), "att_000000000001FixtureFixture".to_owned());
        standalone::sync(
            &mut app,
            Some(vibest_client::store::StandaloneTarget::Web {
                ask: ask.clone(),
                url: pricing_url.into(),
            }),
        );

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

        async fn wait_settled(rt: &mut Runtime<App>, woken: &Notify) {
            let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
            loop {
                rt.frame(1.0 / 60.0);
                if rt.state[&WEB]
                    .live
                    .get(&Target::Slot)
                    .is_some_and(|live| live.is_settled)
                {
                    break;
                }
                tokio::time::timeout_at(deadline, woken.notified())
                    .await
                    .expect("web slot settled");
            }
        }

        wait_settled(&mut rt, &woken).await;
        assert_eq!(
            standalone::web_meta(&rt.state),
            Some((pricing_url.into(), Some("Pricing".into())))
        );

        // Add a kept comment on /pricing.
        let pricing_key = vibest_client::store::attention_web_review_key(&ask, pricing_url);
        let mut c = vibest_state::comments::Comment::on_page(pricing_url.into(), 42, [30.0, 30.0]);
        c.text = "Clarify seats".into();
        c.page_mut().unwrap().about = Some(vibest_state::comments::PageElement {
            kind: "Heading".into(),
            tag: "h2".into(),
            path: "#team".into(),
            text: "Team plan".into(),
            nth: 0,
            count: 1,
            ..Default::default()
        });
        rt.state[&STORE].write_comment(&pricing_key, c);
        rt.state[&STORE].keep_writing_comment(&pricing_key);

        // A link that answers with a download leaves the page standing, long after the ten seconds.
        rt.state[&WEB].live[&Target::Slot]
            .page
            .cancel_load("http://100.64.0.10:8765/report.zip");
        rt.frame(1.0 / 60.0);
        rt.frame(10.5);
        rt.settle_all();
        assert!(rt.state[&WEB].live[&Target::Slot].is_settled);
        assert!(
            !rt.elements()
                .iter()
                .any(|el| el.key.as_deref() == Some("web-error-message"))
        );
        assert_eq!(
            standalone::web_meta(&rt.state),
            Some((pricing_url.into(), Some("Pricing".into())))
        );

        // A route that drops the element reports it missing before its address moves.
        rt.state[&WEB].marks.rects.insert(42, None);

        // Walk on to /about via in-page link.
        rt.state[&WEB].live[&Target::Slot].page.click_web_link(about_url, false);
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        loop {
            rt.frame(1.0 / 60.0);
            if standalone::web_meta(&rt.state) == Some((about_url.into(), Some("About".into())))
                && rt.state[&WEB].live[&Target::Slot].is_settled
            {
                break;
            }
            tokio::time::timeout_at(deadline, woken.notified())
                .await
                .expect("about settled");
        }
        assert_eq!(
            standalone::take_navigated(&mut rt.state),
            Some(vibest_client::store::StandaloneNavigated::Web {
                ask: ask.clone(),
                url: about_url.into(),
            })
        );
        assert!(rt.state[&WEB].live[&Target::Slot].tracked.is_empty());
        assert!(!rt.state[&WEB].marks.rects.contains_key(&42), "left behind is not gone");

        // Walk back to /pricing#team -> mark 42 is restored on #team!
        rt.state[&WEB]
            .live
            .get(&Target::Slot)
            .unwrap()
            .page
            .click_web_link("http://100.64.0.10:8765/pricing#team", false);
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        loop {
            rt.frame(1.0 / 60.0);
            if rt.state[&WEB].live[&Target::Slot].tracked.contains(&42)
                && rt.state[&WEB].marks.rects.get(&42).and_then(|r| *r).is_some()
            {
                break;
            }
            tokio::time::timeout_at(deadline, woken.notified())
                .await
                .expect("mark restored on walk back");
        }

        // A second link of the question to another anchor of this page moves the page there.
        let usage = format!("{pricing_url}#usage");
        assert!(standalone::sync(
            &mut rt.state,
            Some(vibest_client::store::StandaloneTarget::Web {
                ask: ask.clone(),
                url: usage.clone(),
            }),
        ));
        rt.frame(1.0 / 60.0);
        assert_eq!(rt.state[&WEB].live[&Target::Slot].web_url(), Some(usage.as_str()));
        wait_settled(&mut rt, &woken).await;

        // The page's own contents link moves within the document, so the question's link moves it back.
        let team = format!("{pricing_url}#team");
        standalone::take_navigated(&mut rt.state);
        rt.state[&WEB].live[&Target::Slot].page.click_web_link(&team, false);
        rt.frame(1.0 / 60.0);
        assert_eq!(
            standalone::take_navigated(&mut rt.state),
            Some(vibest_client::store::StandaloneNavigated::Web {
                ask: ask.clone(),
                url: team,
            })
        );
        assert!(standalone::sync(
            &mut rt.state,
            Some(vibest_client::store::StandaloneTarget::Web {
                ask: ask.clone(),
                url: usage.clone(),
            }),
        ));
        rt.frame(1.0 / 60.0);
        assert_eq!(rt.state[&WEB].live[&Target::Slot].web_url(), Some(usage.as_str()));
        wait_settled(&mut rt, &woken).await;

        // Open a hanging URL -> times out after 10 seconds and shows Try again + Open in browser.
        standalone::sync(
            &mut rt.state,
            Some(vibest_client::store::StandaloneTarget::Web {
                ask: ask.clone(),
                url: slow_url.into(),
            }),
        );
        rt.frame(1.0 / 60.0);
        rt.frame(10.5);
        rt.settle_all();
        assert!(
            rt.elements()
                .iter()
                .any(|el| el.key.as_deref() == Some("web-error-message")
                    && el.text.as_deref() == Some("This page did not open."))
        );
        assert!(
            rt.elements()
                .iter()
                .any(|el| el.key.as_deref() == Some("web-try-again"))
        );
        assert!(
            rt.elements()
                .iter()
                .any(|el| el.key.as_deref() == Some("web-open-browser"))
        );

        // Press Try again -> second attempt answers and loads cleanly.
        let retry_rect = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("web-try-again"))
            .unwrap()
            .rect;
        rt.pointer_down(retry_rect[0] + retry_rect[2] / 2.0, retry_rect[1] + retry_rect[3] / 2.0);
        rt.pointer_up(retry_rect[0] + retry_rect[2] / 2.0, retry_rect[1] + retry_rect[3] / 2.0);
        wait_settled(&mut rt, &woken).await;
        assert_eq!(
            standalone::web_meta(&rt.state),
            Some((slow_url.into(), Some("Recovered".into())))
        );
    }

    #[tokio::test]
    async fn attention_page_fills_full_height_and_updates_scroll_inset_for_file_and_web() {
        #[derive(Default)]
        struct TestInset(f32);
        static TEST_INSET: Slot<TestInset> = Slot::new();
        fn register_inset(app: &mut vibest_kernel::Builder) {
            app.slot(&TEST_INSET);
        }

        let raw = include_str!("../../../../../state/fixtures/focus.json");
        let fixture: Value = serde_json::from_str(raw).expect("parse focus fixture");
        let vibestd = FakeVibestd::from_state_fixture(&fixture);
        vibestd
            .data()
            .answers
            .insert(format!("GET /api/session/status {ENV}"), json!({}));

        let web_url = "http://100.64.0.10:8765/pricing";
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
            { "words": ["page-sums", "/work/"], "stdout": "12345 120 v1.html\n" },
            { "words": ["web-page", web_url], "stdout": HTML }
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

        let mut app = App::new(&[vibest_ui::register, crate::register, register_inset]);
        app.put(&STORE, store);
        app.put(&FILES, files_settings);
        app[&TEST_INSET].0 = 136.0;
        app.start(waker);

        let ask = (ENV.to_owned(), "att_000000000001FixtureFixture".to_owned());
        standalone::sync(
            &mut app,
            Some(vibest_client::store::StandaloneTarget::File {
                ask: ask.clone(),
                file: PanelFile {
                    path: "/work/v1.html".into(),
                    ..PanelFile::default()
                },
                mark: None,
            }),
        );

        fn test_view(app: &App, cx: &mut Cx<App>) -> El {
            vibest_ui::look::wear(app, cx, |cx| standalone::view(app, cx, app[&TEST_INSET].0))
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

        async fn wait_loaded(rt: &mut Runtime<App>, woken: &Notify, t: &mut f64, expect_web: bool) {
            let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
            loop {
                *t += 1.0 / 60.0;
                rt.frame(*t);
                if rt.state[&WEB]
                    .live
                    .get(&Target::Slot)
                    .is_some_and(|live| live.is_web() == expect_web && live.is_settled && live.page.stand_in().loaded)
                {
                    break;
                }
                tokio::time::timeout_at(deadline, woken.notified())
                    .await
                    .expect("slot page loaded");
            }
            *t += 1.0 / 60.0;
            rt.frame(*t);
            rt.settle_all();
        }

        let mut t = 0.0;
        wait_loaded(&mut rt, &woken, &mut t, false).await;

        // No spacer element under the web view; the page room fills the full height down to the foot.
        assert!(
            rt.elements()
                .iter()
                .all(|el| el.key.as_deref() != Some("page-bottom-inset"))
        );
        let room = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("page-room-s0"))
            .expect("slot page room")
            .rect;
        assert!((room[3] - 600.0).abs() <= 0.5, "expected full height, got {room:?}");
        assert_eq!(rt.state[&WEB].live[&Target::Slot].page.stand_in().inset, 136.0);

        // Comment bar floats clear above the card/switcher inset while marking.
        rt.state[&WEB].live.get_mut(&Target::Slot).expect("slot live").pointing = true;
        for _ in 0..3 {
            t += 1.0 / 60.0;
            rt.frame(t);
            rt.settle_all();
        }
        let bar = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("hub-page-bar-0"))
            .expect("floating comment bar")
            .rect;
        assert!(
            bar[1] + bar[3] <= 600.0 - 136.0 + 0.5,
            "comment bar must stay clear above 136 inset, got {bar:?}"
        );

        // Changing inset updates page.js without reloading or changing the page's size.
        rt.state[&TEST_INSET].0 = 76.0;
        for _ in 0..3 {
            t += 1.0 / 60.0;
            rt.frame(t);
            rt.settle_all();
        }
        let snap = rt.state[&WEB].live[&Target::Slot].page.stand_in();
        assert_eq!(snap.inset, 76.0);
        assert_eq!(snap.reloads, 0);
        let room_after = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("page-room-s0"))
            .expect("slot page room")
            .rect;
        assert!((room_after[3] - 600.0).abs() <= 0.5);
        let bar_after = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("hub-page-bar-0"))
            .expect("floating comment bar after inset change")
            .rect;
        assert!(bar_after[1] + bar_after[3] <= 600.0 - 76.0 + 0.5);
        assert!(bar_after[1] > bar[1]);

        // Flushing on card unfold ends marking while keeping any words written so far.
        let review_key = rt.state[&WEB].live[&Target::Slot].review_key.clone();
        rt.state[&STORE].write_comment(
            &review_key,
            vibest_state::comments::Comment::on_page("v1.html".into(), 9, [40.0, 40.0]),
        );
        crate::comments::sync_target(&mut rt.state, Target::Slot);
        Target::Slot
            .comments_mut(&mut rt.state)
            .words
            .replace_text("Keep these words");
        standalone::flush_comments(&mut rt.state);
        t += 1.0 / 60.0;
        rt.frame(t);
        rt.settle_all();
        assert!(!rt.state[&WEB].live[&Target::Slot].pointing);
        assert!(
            rt.elements()
                .iter()
                .all(|el| el.key.as_deref() != Some("hub-page-bar-0"))
        );
        let review = rt.state[&STORE].review(&review_key).expect("comment kept");
        assert!(review.writing.is_none());
        assert_eq!(review.comments.len(), 1);
        assert_eq!(review.comments[0].text, "Keep these words");

        // Reloading re-applies the active inset on load.
        rt.state[&WEB].live[&Target::Slot].page.reload();
        wait_loaded(&mut rt, &woken, &mut t, false).await;
        let reloaded = rt.state[&WEB].live[&Target::Slot].page.stand_in();
        assert_eq!(reloaded.reloads, 1);
        assert_eq!(reloaded.inset, 76.0);

        // Remote web addresses also fill full height and receive inset updates.
        standalone::sync(
            &mut rt.state,
            Some(vibest_client::store::StandaloneTarget::Web {
                ask,
                url: web_url.into(),
            }),
        );
        wait_loaded(&mut rt, &woken, &mut t, true).await;
        assert!(
            rt.elements()
                .iter()
                .all(|el| el.key.as_deref() != Some("page-bottom-inset"))
        );
        let web_room = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("page-room-s0"))
            .expect("web page room")
            .rect;
        assert!((web_room[3] - 600.0).abs() <= 0.5);
        assert_eq!(rt.state[&WEB].live[&Target::Slot].page.stand_in().inset, 76.0);

        rt.state[&TEST_INSET].0 = 136.0;
        t += 1.0 / 60.0;
        rt.frame(t);
        assert_eq!(rt.state[&WEB].live[&Target::Slot].page.stand_in().inset, 136.0);
    }
}
