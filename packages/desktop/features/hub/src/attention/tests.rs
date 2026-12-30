//! State logic for Attention over a fixture played from memory. Visual layout and interactions are checked in scripts/.

#![allow(clippy::disallowed_methods, reason = "a test reads its fixture")]

use std::sync::Arc;
use std::time::Duration;

use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime, TextEdit, Tx, col, row};
use serde_json::{Value, json};
use tokio::runtime::Handle;
use tokio::sync::Notify;
use vibest_client::a2ui::{Drawn, fields_of};
use vibest_client::cores::Cores;
use vibest_client::exec::Exec;
use vibest_client::fake::{FakeVibestd, page};
use vibest_client::live::Live;
use vibest_client::prose_files::{FoundFile, PROSE_FILES, find_confined_file, scope_attention};
use vibest_client::work::Work;
use vibest_kernel::{App, Builder};
use vibest_state::attention_links::{AttentionLinkKind, attention_links};
use vibest_ui::style::SIZE_BAR;

use super::state::Place;
use super::*;

const HERE: &str = "00000000-0000-4000-8000-000000000001";
const RESOLVE: &str = "POST /api/attention/resolve";
const DT: f64 = 1.0 / 60.0;

async fn until(woken: &Notify, mut tick: impl FnMut() -> bool) {
    let ticks = async {
        while !tick() {
            woken.notified().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(5), ticks)
        .await
        .expect("it never came");
}

async fn asking(vibestd: &FakeVibestd, asks: &Value) -> (Store, Arc<Notify>) {
    asking_with_exec(vibestd, asks, Exec::played(&json!([]))).await
}

async fn asking_with_form(vibestd: &FakeVibestd, asks: &Value, form: Value, exec: Exec) -> (Store, Arc<Notify>) {
    for ask in asks.as_array().unwrap() {
        let id = ask["attentionId"].as_str().unwrap();
        let read = format!("GET /api/experimental/attention/{id}/ui");
        let ui = json!({ "type": "a2ui", "messages": [form] });
        vibestd.data().answers.insert(read, ui);
    }
    vibestd
        .data()
        .answers
        .insert(format!("GET /api/attention {HERE}"), page(asks));
    vibestd.data().otherwise = Some(json!({ "_tag": "NoAnswer", "message": "" }));
    let woken = Arc::new(Notify::new());
    let wake = woken.clone();
    let work = Work::new(Handle::current(), Arc::new(move || wake.notify_one()));
    let (live, snapshots) = Live::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    tokio::spawn(live.run());
    let mut store = Store::new(snapshots, vibestd.client(), Cores::new(|_| None), exec, work);
    until(&woken, || {
        if store.has_news() {
            store.poll();
        }
        !store.open_asks().is_empty()
    })
    .await;
    store.open(Page::Attention);
    (store, woken)
}

async fn asking_with_exec(vibestd: &FakeVibestd, asks: &Value, exec: Exec) -> (Store, Arc<Notify>) {
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention", "dataModel": { "note": "" },
        "components": [
            { "id": "root", "component": "Column", "children": ["note", "send"] },
            { "id": "note", "component": "TextField", "label": "Note", "value": { "@path": "/note" } },
            { "id": "send", "component": "Button", "child": "label",
                "action": { "event": { "name": "reply", "userMessage": { "@path": "/note" } } } },
            { "id": "label", "component": "Text", "text": "Send" },
        ] } });
    asking_with_form(vibestd, asks, form, exec).await
}

fn register_test(app: &mut Builder) {
    app.slot(&PROSE_FILES);
}

fn tick(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    if app[&STORE].has_news() {
        app[&STORE].poll();
        changed = true;
    }
    changed | super::poll(app, now, tx)
}

fn page_test_view(app: &App, cx: &mut Cx<App>) -> El {
    vibest_ui::look::wear(app, cx, |cx| {
        cx.keyboard_focus_only();
        cx.no_focus_rescue();
        cx.press_on_return();
        let bar = row().w_full().h(SIZE_BAR);
        col().w_full().h_full().child(attention_view(app, cx, bar))
    })
}

fn overview_test_view(app: &App, cx: &mut Cx<App>) -> El {
    vibest_ui::look::wear(app, cx, |cx| {
        cx.keyboard_focus_only();
        cx.no_focus_rescue();
        cx.press_on_return();
        let body = project_attention_view(app, cx).unwrap_or_else(|| overview_section(app, cx).unwrap_or_else(col));
        col().w_full().h_full().child(body)
    })
}

fn make_runtime(
    store: Store,
    woken: &Arc<Notify>,
    view: fn(&App, &mut Cx<App>) -> El,
    size: (f32, f32),
) -> Runtime<App> {
    let wake = woken.clone();
    let mut app = App::new(&[vibest_ui::register, crate::register, register_test]);
    app.put(&STORE, store);
    app.start(Arc::new(move || wake.notify_one()));
    let mut rt = Runtime::new(app, view, size, Env::new(false, 1.0));
    rt.core_mut().reduced_motion = true;
    rt.poll = Some(tick);
    rt.on_key = Some(super::on_key);
    rt
}

fn step_frames(rt: &mut Runtime<App>, count: usize) {
    for _ in 0..count {
        rt.step_headless(DT);
        rt.settle_all();
    }
}

fn tap(rt: &mut Runtime<App>, key: &str) {
    let rect = rt
        .elements()
        .into_iter()
        .find(|el| !el.exiting && el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("missing element {key:?}"))
        .rect;
    let (x, y) = (rect[0] + rect[2] / 2.0, rect[1] + rect[3] / 2.0);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    step_frames(rt, 2);
}

fn press_key(rt: &mut Runtime<App>, key: Key) {
    rt.key(KeyEvent { key, mods: Mods::NONE });
    step_frames(rt, 4);
}

fn has_el(rt: &Runtime<App>, key: &str) -> bool {
    rt.elements()
        .into_iter()
        .any(|el| !el.exiting && el.key.as_deref() == Some(key))
}

fn focused_key(rt: &Runtime<App>) -> Option<String> {
    rt.elements()
        .into_iter()
        .find(|el| !el.exiting && el.focused)
        .and_then(|el| el.key)
}

fn focus() -> FakeVibestd {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../state/fixtures/focus.json");
    let fixture: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    let statuses = format!("GET /api/session/status {HERE}");
    vibestd.data().answers.insert(statuses, json!({}));
    vibestd
}

fn ask(id: &str, at: i64) -> Value {
    json!({
        "attentionId": id, "projectId": "prj_00000000000cFixtureFixture",
        "sessionId": "ses_00000000001fFixtureFixture", "issueId": null, "summary": "Which branch?",
        "ui": { "type": "a2ui", "source": "" }, "createdAt": at, "updatedAt": at, "resolvedAt": null,
    })
}

async fn written(shown: &mut Attention, store: &Store, woken: &Notify, key: &AskKey) -> String {
    until(woken, || {
        shown.follow(store);
        matches!(shown.forms.get(key), Some(Form::Filled(_)))
    })
    .await;
    match fields_of(&drawn(shown, key)).as_slice() {
        [field] => field.id.clone(),
        other => panic!("{other:?}"),
    }
}

fn drawn(shown: &Attention, key: &AskKey) -> Drawn {
    match shown.forms.get(key) {
        Some(Form::Filled(filled)) => filled.drawn(),
        _ => panic!("the form is not there"),
    }
}

fn first_reply(node: &Drawn) -> Option<String> {
    match node {
        Drawn::Button(button) => button.reply.clone(),
        Drawn::Card { child, .. } => first_reply(child),
        Drawn::Stack { children, .. } => children.iter().find_map(first_reply),
        _ => None,
    }
}

fn reply(shown: &Attention, key: &AskKey) -> String {
    first_reply(&drawn(shown, key)).expect("form has a reply button")
}

fn selected<'a>(shown: &'a Attention, place: &Place) -> Option<&'a AskKey> {
    shown.scopes.get(place).and_then(|s| s.selected.as_ref())
}

fn is_closed_known(shown: &Attention, key: &AskKey) -> bool {
    shown.known.get(key).is_some_and(|known| known.is_closed)
}

#[tokio::test]
async fn a_form_answers_the_session_that_asks_whether_it_runs_or_not() {
    let stopped = focus();
    let none = page(&json!([]));
    stopped.data().answers.insert(format!("GET /api/session {HERE}"), none);
    for vibestd in [focus(), stopped] {
        let id = "att_000000000002FixtureFixture";
        let (store, woken) = asking(&vibestd, &json!([ask(id, 10)])).await;
        let (mut shown, key) = (Attention::default(), (HERE.to_owned(), id.to_owned()));
        let field = written(&mut shown, &store, &woken, &key).await;
        *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");
        let message = reply(&shown, &key);
        shown.send(
            &store,
            &key,
            "prj_00000000000cFixtureFixture",
            Some(message),
            "Sent".into(),
            1.0,
        );
        until(&woken, || shown.sent[0].job.is_ready()).await;
        let sent: Vec<_> = vibestd.asked(RESOLVE).into_iter().map(|asked| asked.body).collect();
        assert_eq!(sent, [Some(json!({ "attentionId": id, "message": "Use main." }))]);
    }
}

#[tokio::test]
async fn a_newer_request_leaves_the_form_that_is_being_filled_in() {
    let (first, newer) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let vibestd = focus();
    let (store, woken) = asking(&vibestd, &json!([ask(first, 10)])).await;
    let (mut shown, key) = (Attention::default(), (HERE.to_owned(), first.to_owned()));
    let field = written(&mut shown, &store, &woken, &key).await;
    *shown.forms.get_mut(&key).unwrap().text(&field).unwrap() = TextEdit::new("Use main.");
    assert!(shown.is_drafted(&key));

    let vibestd = focus();
    let (store, _woken) = asking(&vibestd, &json!([ask(newer, 20), ask(first, 10)])).await;
    shown.follow(&store);
    assert_eq!(selected(&shown, &Place::Page), Some(&key));
    assert_eq!(reply(&shown, &key), "Use main.");
}

#[tokio::test]
async fn a_request_closed_elsewhere_stays_with_unsent_words_and_auto_advances_without() {
    let (first, second, third) = (
        "att_000000000001FixtureFixture",
        "att_000000000002FixtureFixture",
        "att_000000000003FixtureFixture",
    );
    let [k1, k2, k3] = [first, second, third].map(|id| (HERE.to_owned(), id.to_owned()));
    let (before, after) = (focus(), focus());
    let (open, woken) = asking(&before, &json!([ask(first, 30), ask(second, 20), ask(third, 10)])).await;
    let (closed, _woken) = asking(&after, &json!([ask(first, 30), ask(third, 10)])).await;

    // With unsent text in k2, it stays visible until told and switched away.
    let mut shown = Attention::default();
    shown.scopes.entry(Place::Page).or_default().selected = Some(k2.clone());
    let field = written(&mut shown, &open, &woken, &k2).await;
    *shown.forms.get_mut(&k2).unwrap().text(&field).unwrap() = TextEdit::new("Keep this.");
    shown.follow(&closed);
    assert!(is_closed_known(&shown, &k2));
    assert_eq!(selected(&shown, &Place::Page), Some(&k2));
    shown.told(&k2);
    shown.scopes.entry(Place::Page).or_default().selected = Some(k3.clone());
    shown.leave();
    shown.follow(&closed);
    assert!(!is_closed_known(&shown, &k2));
    assert!(!shown.forms.contains_key(&k2));

    // Without unsent text in k2, removing k2 advances to its next neighbor k3.
    let mut shown = Attention::default();
    shown.scopes.entry(Place::Page).or_default().selected = Some(k2.clone());
    written(&mut shown, &open, &woken, &k2).await;
    shown.follow(&closed);
    assert_eq!(selected(&shown, &Place::Page), Some(&k3));
    assert_ne!(selected(&shown, &Place::Page), Some(&k1));
}

#[test]
fn neighbor_after_removal_picks_next_then_previous() {
    let key = |id: &str| (HERE.to_owned(), id.to_owned());
    let (a, b, c) = (key("a"), key("b"), key("c"));
    assert_eq!(
        neighbor_after_removal(&[a.clone(), b.clone(), c.clone()], &[a.clone(), c.clone()], &b),
        Some(c.clone())
    );
    assert_eq!(
        neighbor_after_removal(&[a.clone(), b.clone(), c.clone()], &[a.clone(), b.clone()], &c),
        Some(b.clone())
    );
    assert_eq!(neighbor_after_removal(std::slice::from_ref(&a), &[], &a), None);
}

#[tokio::test]
async fn double_click_within_half_second_resolves_only_first_question_and_keeps_second_draft() {
    let (first, second) = ("att_000000000002FixtureFixture", "att_000000000003FixtureFixture");
    let (k1, k2) = (
        (HERE.to_owned(), first.to_owned()),
        (HERE.to_owned(), second.to_owned()),
    );

    // Check both Dismiss and the form's reply button.
    for via_form in [false, true] {
        let vibestd = focus();
        let (store, woken) = asking(&vibestd, &json!([ask(first, 20), ask(second, 10)])).await;
        let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));

        // Load both forms and write a draft on the second question (plus on the first when sending via form).
        pick_question(&mut rt.state, Place::Page, k2.clone(), true);
        until(&woken, || {
            step_frames(&mut rt, 1);
            matches!(rt.state[&ATTENTION].forms.get(&k2), Some(Form::Filled(_)))
        })
        .await;
        *rt.state[&ATTENTION].forms.get_mut(&k2).unwrap().text("note").unwrap() = TextEdit::new("Keep my draft.");
        assert!(rt.state[&ATTENTION].is_drafted(&k2));

        pick_question(&mut rt.state, Place::Page, k1.clone(), true);
        until(&woken, || {
            step_frames(&mut rt, 1);
            matches!(rt.state[&ATTENTION].forms.get(&k1), Some(Form::Filled(_)))
        })
        .await;
        if via_form {
            *rt.state[&ATTENTION].forms.get_mut(&k1).unwrap().text("note").unwrap() = TextEdit::new("Ship first.");
        }
        step_frames(&mut rt, 2);

        let first_btn = if via_form {
            format!("att-{first}-send")
        } else {
            "attention-dismiss".into()
        };
        let second_btn = if via_form {
            format!("att-{second}-send")
        } else {
            "attention-dismiss".into()
        };

        // First click resolves k1 and advances k2 into its place.
        tap(&mut rt, &first_btn);
        until(&woken, || {
            step_frames(&mut rt, 1);
            vibestd.asked(RESOLVE).len() == 1 && selected(&rt.state[&ATTENTION], &Place::Page) == Some(&k2)
        })
        .await;
        step_frames(&mut rt, 1);

        // Immediate second click (within 500 ms) must be ignored: k2 stays open with its draft intact.
        tap(&mut rt, &second_btn);
        step_frames(&mut rt, 2);
        assert_eq!(vibestd.asked(RESOLVE).len(), 1);
        assert_eq!(selected(&rt.state[&ATTENTION], &Place::Page), Some(&k2));
        assert!(rt.state[&ATTENTION].is_drafted(&k2));
        assert_eq!(reply(&rt.state[&ATTENTION], &k2), "Keep my draft.");

        // After 500 ms, pressing again resolves k2.
        rt.step_headless(0.6);
        rt.settle_all();
        step_frames(&mut rt, 1);
        tap(&mut rt, &second_btn);
        until(&woken, || {
            step_frames(&mut rt, 1);
            vibestd.asked(RESOLVE).len() == 2
        })
        .await;
        let bodies: Vec<_> = vibestd.asked(RESOLVE).into_iter().map(|a| a.body).collect();
        if via_form {
            assert_eq!(
                bodies,
                [
                    Some(json!({ "attentionId": first, "message": "Ship first." })),
                    Some(json!({ "attentionId": second, "message": "Keep my draft." })),
                ]
            );
        } else {
            assert_eq!(
                bodies,
                [
                    Some(json!({ "attentionId": first })),
                    Some(json!({ "attentionId": second })),
                ]
            );
        }
    }
}

#[tokio::test]
async fn real_presses_follow_escape_order_return_focus_to_link_and_open_caption_links() {
    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let project = ProjectKey::repository("h/focus");
    let form = json!({
        "version": "v1.0",
        "createSurface": {
            "surfaceId": "attention",
            "dataModel": { "note": "" },
            "components": [
                { "id": "root", "component": "Column", "children": ["caption", "note", "send"] },
                { "id": "caption", "component": "Text", "variant": "caption",
                  "text": "Inspect [first screen](artifacts/first-screen.html) first." },
                { "id": "note", "component": "TextField", "label": "Note", "value": { "@path": "/note" } },
                { "id": "send", "component": "Button", "child": "label",
                  "action": { "event": { "name": "reply", "userMessage": { "@path": "/note" } } } },
                { "id": "label", "component": "Text", "text": "Send" }
            ]
        }
    });
    let vibestd = focus();
    let (mut store, woken) = asking_with_form(&vibestd, &json!([ask(id, 10)]), form, Exec::played(&json!([]))).await;
    store.open(Page::Project(project));
    store.show_tab(PanelTab::Overview);
    store.set_in_panel(true);

    let mut rt = make_runtime(store, &woken, overview_test_view, (560.0, 640.0));
    step_frames(&mut rt, 2);

    // Enter the project's Attention view from Overview by tapping the waiting row.
    tap(&mut rt, &format!("ask-{id}"));
    until(&woken, || {
        step_frames(&mut rt, 1);
        matches!(rt.state[&ATTENTION].forms.get(&key), Some(Form::Filled(_)))
    })
    .await;
    *rt.state[&ATTENTION].forms.get_mut(&key).unwrap().text("note").unwrap() = TextEdit::new("Use the first draft.");
    step_frames(&mut rt, 2);
    assert!(rt.state[&ATTENTION].is_drafted(&key));

    // Caption renders its Markdown link as a real clickable link chip.
    assert!(
        rt.elements()
            .into_iter()
            .any(|el| !el.exiting && el.role == "link" && el.key.as_deref() == Some("artifacts/first-screen.html")),
        "caption link should render as a clickable link chip"
    );

    // Tap the caption link -> open stage -> unfold card -> open narrow flyout.
    tap(&mut rt, "artifacts/first-screen.html");
    assert!(has_el(&rt, "attention-stage"));
    tap(&mut rt, "attention-card-handle");
    assert!(has_el(&rt, &format!("attention-card-body-{id}")));
    tap(&mut rt, "attention-list-toggle");
    assert!(has_el(&rt, "attention-flyout"));

    // Escape step 1: close flyout, leaving card unfolded.
    press_key(&mut rt, Key::Escape);
    assert!(!has_el(&rt, "attention-flyout"));
    assert!(has_el(&rt, &format!("attention-card-body-{id}")));

    // Escape step 2: fold card, leaving open thing on stage.
    press_key(&mut rt, Key::Escape);
    assert!(!has_el(&rt, &format!("attention-card-body-{id}")));
    assert!(has_el(&rt, "attention-stage"));

    // Escape step 3: close open thing and return focus to the link it came from (not Dismiss or Back).
    press_key(&mut rt, Key::Escape);
    assert!(!has_el(&rt, "attention-stage"));
    assert_eq!(focused_key(&rt).as_deref(), Some("artifacts/first-screen.html"));

    // Pressing Enter now reopens the link instead of dismissing the question.
    press_key(&mut rt, Key::Enter);
    assert!(has_el(&rt, "attention-stage"));
    assert!(vibestd.asked(RESOLVE).is_empty());

    // Close open thing again, then Escape step 4 returns to Overview landing with the draft intact.
    press_key(&mut rt, Key::Escape);
    assert!(!has_el(&rt, "attention-stage"));
    press_key(&mut rt, Key::Escape);
    assert!(!has_el(&rt, "overview-attention-view"));
    assert!(has_el(&rt, "overview-needs-you"));
    assert!(rt.state[&ATTENTION].is_drafted(&key));
}

#[test]
fn in_place_links_filter_out_web_addresses_and_keep_order() {
    let links: Vec<_> = attention_links([
        "See [v1](artifacts/first-screen.html), [docs](https://example.com/install), [phone](artifacts/phone.png), and [PR](https://github.com/acme/vibest/pull/218).",
    ])
    .into_iter()
    .filter(|link| link.kind != AttentionLinkKind::Web)
    .collect();
    assert_eq!(
        links.iter().map(|l| l.kind).collect::<Vec<_>>(),
        [
            AttentionLinkKind::Page,
            AttentionLinkKind::Picture,
            AttentionLinkKind::Pull,
        ]
    );
}

#[tokio::test]
async fn file_lookup_searches_project_folder_before_session_worktree() {
    let id = "att_000000000002FixtureFixture";
    let vibestd = focus();
    vibestd.data().answers.insert(
        "GET /api/project/current".into(),
        json!({
            "directory": "/home/project",
            "preferences": "/home/project/preferences.md",
            "notes": "/home/project/notes.md",
            "memory": "/home/project/memory",
            "artifacts": "/home/project/artifacts"
        }),
    );
    let exec = Exec::played(&json!([
        {
            "words": ["markdown-link", "/home/project", "--", "/home/project/artifacts/notes.md"],
            "stdout": "1\u{0000}text\u{0000}/home/project/artifacts/notes.md"
        }
    ]));
    let (store, woken) = asking_with_exec(&vibestd, &json!([ask(id, 10)]), exec).await;
    let waiting = store.waiting().into_iter().next().unwrap();
    let (env, proj, session) = super::state::context_of(&waiting);
    let scope = scope_attention(&store, env, proj, session);
    assert!(scope.prefer_project_base);

    let mut job = find_confined_file(&store, scope, "artifacts/notes.md".into());
    until(&woken, || job.is_ready()).await;
    match job.take().unwrap() {
        FoundFile::Ready(file, None) => {
            assert_eq!(file.path, "/home/project/artifacts/notes.md");
            assert_eq!(
                file.project.as_ref().map(|p| p.directory.as_str()),
                Some("/home/project")
            );
        }
        other => panic!("expected FoundFile::Ready, got {other:?}"),
    }
}
