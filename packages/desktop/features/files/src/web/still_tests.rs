//! The still beside a link: it waits a moment, takes no press and no Tab, and goes with its question.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime, Tx, col};
use rune_kit::KitCx as _;
use serde_json::{Value, json};
use tokio::runtime::Handle;
use vibest_client::cores::Cores;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::live::Live as LiveClient;
use vibest_client::store::{STORE, Store};
use vibest_client::work::Work;
use vibest_kernel::App;
use vibest_state::markdown_files::Scope;
use vibest_state::model::{HERE_WITHIN, Session};
use vibest_ui::prose::markdown;
use vibest_ui::still;

use super::still::{STILLS, draw};

const WORDS: &str = "[the pricing page of the shop, the long way round](http://100.64.0.10:8765/pricing) is ready.";
const KNOWN_AGENT: &str = "ses_000000000021FixtureFixture";
const UNKNOWN_AGENT: &str = "ses_999999999999FixtureFixture";
const AGENT_WORDS: &str =
    "Built by [Finisher](ses_000000000021FixtureFixture), handed off from [Ghost](ses_999999999999FixtureFixture).";

static PRESSED_UNDER: AtomicBool = AtomicBool::new(false);

fn view(app: &App, cx: &mut Cx<App>) -> El {
    vibest_ui::look::wear(app, cx, |cx| {
        let k = cx.kit();
        let words = markdown(app, "words", WORDS, &k).windowed(false);
        let words = still::watch(WORDS, words, "words", |_| Scope::default(), |_| true).build(&k);
        let page = col()
            .size(800.0, 600.0)
            .child(col().key("words").child(words))
            .on_press(|_: &mut App| PRESSED_UNDER.store(true, Ordering::Relaxed));
        let mut over = vec![];
        draw(app, cx, &mut over);
        col().child(page).children(over)
    })
}

fn agent_view(app: &App, cx: &mut Cx<App>) -> El {
    vibest_ui::look::wear(app, cx, |cx| {
        let k = cx.kit();
        let words = markdown(app, "agent-words", AGENT_WORDS, &k).windowed(false);
        let words = still::watch(
            AGENT_WORDS,
            words,
            "agent-words",
            |_| Scope::default(),
            |id| app[&STORE].linked_session(None, id).is_some(),
        )
        .on_link(|app: &mut App, url: &str| {
            still::close(app);
            app[&STORE].open_linked_session(None, url);
        })
        .build(&k);
        let page = col().size(800.0, 600.0).child(col().key("agent-words").child(words));
        let mut over = vec![];
        draw(app, cx, &mut over);
        col().child(page).children(over)
    })
}

fn tick(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let store_news = app[&STORE].has_news();
    if store_news {
        app[&STORE].poll();
    }
    store_news | app.poll(now, tx)
}

/// Lets this much time go by; `Runtime::frame` takes the time since the frame before.
fn pass(rt: &mut Runtime<App>, seconds: f64) {
    for _ in 0..(seconds * 60.0).round() as u32 {
        rt.frame(1.0 / 60.0);
    }
}

fn rect(rt: &Runtime<App>, key: &str) -> [f32; 4] {
    let found = rt.elements().into_iter().find(|el| el.key.as_deref() == Some(key));
    found.unwrap_or_else(|| panic!("no {key}")).rect
}

#[tokio::test]
async fn comes_after_a_moment_takes_no_input_and_goes_with_its_question() {
    let fixture: Value =
        serde_json::from_str(include_str!("../../../../../state/fixtures/focus.json")).expect("parse focus fixture");
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    let waker: rune::Waker = Arc::new(|| {});
    let work = Work::new(Handle::current(), waker.clone());
    let (_, snapshots) = LiveClient::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    let store = Store::new(
        snapshots,
        vibestd.client(),
        Cores::new(|_| None),
        Exec::played(&Value::Array(vec![])),
        work,
    );
    let mut app = App::new(&[vibest_ui::register, crate::register]);
    app.put(&STORE, store);
    app.put(&vibest_client::settings::files::FILES, {
        let work = Work::new(Handle::current(), waker.clone());
        vibest_client::settings::files::Files::new(None, &work)
    });
    app.start(waker);

    let mut rt = Runtime::new(app, view, (800.0, 600.0), Env::new(false, 1.0));
    rt.core_mut().reduced_motion = true;
    rt.poll = Some(tick);
    pass(&mut rt, 0.1);
    let [x, y, _, _] = rect(&rt, "words");

    // The wait counts from coming onto the link.
    rt.pointer_move(x + 10.0, y + 8.0);
    pass(&mut rt, 0.2);
    assert!(still::shown(&rt.state).is_none(), "shown at once");
    pass(&mut rt, 0.3);
    assert!(still::shown(&rt.state).is_some(), "not shown to a resting pointer");

    // Onto the still: it stays, and a press in it does nothing.
    let card = rect(&rt, "link-still");
    let inside = [card[0] + card[2] / 2.0, card[1] + 40.0];
    rt.pointer_move(inside[0], inside[1]);
    pass(&mut rt, 0.5);
    assert!(still::shown(&rt.state).is_some(), "lost under a resting pointer");
    rt.pointer_down(inside[0], inside[1]);
    pass(&mut rt, 0.05);
    rt.pointer_up(inside[0], inside[1]);
    pass(&mut rt, 0.5);
    assert!(still::shown(&rt.state).is_some(), "lost by a press");
    assert!(
        !PRESSED_UNDER.load(Ordering::Relaxed),
        "the press went through the still"
    );

    for _ in 0..4 {
        rt.key(KeyEvent {
            key: Key::Tab,
            mods: Mods::NONE,
        });
        pass(&mut rt, 0.05);
        let inside = rt
            .elements()
            .into_iter()
            .find(|el| el.focused && el.path.contains("link-still"));
        assert!(inside.is_none(), "Tab reaches into the still");
    }

    assert!(!rt.state[&STILLS].kept.is_empty());
    still::forget(&mut rt.state);
    pass(&mut rt, 0.1);
    assert!(still::shown(&rt.state).is_none());
    assert!(
        rt.state[&STILLS].kept.is_empty(),
        "what was loaded outlives its question"
    );
}

#[tokio::test]
async fn agent_link_shows_still_opens_conversation_and_hides_unknown_sessions() {
    let fixture: Value =
        serde_json::from_str(include_str!("../../../../../state/fixtures/focus.json")).expect("parse focus fixture");
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    vibestd.data().answers.insert(
        format!("GET /api/experimental/session/{KNOWN_AGENT}/message"),
        json!({
            "data": [
                {
                    "id": "m1",
                    "role": "assistant",
                    "metadata": {
                        "harness": "pi"
                    },
                    "parts": [
                        {
                            "type": "text",
                            "text": "The checkout sheet is ready to review."
                        }
                    ]
                }
            ],
            "cursor": { "previous": null, "next": null }
        }),
    );
    let waker: rune::Waker = Arc::new(|| {});
    let work = Work::new(Handle::current(), waker.clone());
    let (_, snapshots) = LiveClient::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    let store = Store::new(
        snapshots,
        vibestd.client(),
        Cores::new(|_| None),
        Exec::played(&Value::Array(vec![])),
        work,
    );
    let mut app = App::new(&[vibest_ui::register, crate::register]);
    app.put(&STORE, store);
    app.put(&vibest_client::settings::files::FILES, {
        let work = Work::new(Handle::current(), waker.clone());
        vibest_client::settings::files::Files::new(None, &work)
    });
    app.start(waker);

    let mut rt = Runtime::new(app, agent_view, (800.0, 600.0), Env::new(false, 1.0));
    rt.core_mut().reduced_motion = true;
    rt.poll = Some(tick);

    for _ in 0..40 {
        pass(&mut rt, 0.05);
        if rt.state[&STORE].linked_session(None, KNOWN_AGENT).is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert!(
        rt.state[&STORE].linked_session(None, KNOWN_AGENT).is_some(),
        "fixture sessions did not load"
    );
    pass(&mut rt, 0.05);

    assert!(
        rt.elements()
            .into_iter()
            .any(|el| el.key.as_deref() == Some(KNOWN_AGENT)),
        "known agent link should render as a link"
    );
    assert!(
        !rt.elements()
            .into_iter()
            .any(|el| el.key.as_deref() == Some(UNKNOWN_AGENT)),
        "unknown agent link must stay plain text"
    );

    let link_rect = rect(&rt, KNOWN_AGENT);
    let cx = link_rect[0] + link_rect[2] / 2.0;
    let cy = link_rect[1] + link_rect[3] / 2.0;
    rt.pointer_move(cx, cy);
    pass(&mut rt, 0.4);
    for _ in 0..30 {
        if rt
            .elements()
            .into_iter()
            .any(|el| el.text.as_deref() == Some("The checkout sheet is ready to review."))
        {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
        pass(&mut rt, 0.05);
    }

    let texts: Vec<String> = rt.elements().into_iter().filter_map(|el| el.text).collect();
    assert!(
        texts.iter().any(|t| t == "Finisher"),
        "agent still missing title: {texts:?}"
    );
    assert!(
        texts.iter().any(|t| t == "Pi"),
        "agent still missing program: {texts:?}"
    );
    let expected_machine = format!("on {HERE_WITHIN}");
    assert!(
        texts.iter().any(|t| t.as_str() == expected_machine),
        "agent still missing computer {expected_machine}: {texts:?}"
    );
    assert!(
        texts.iter().any(|t| t == "The checkout sheet is ready to review."),
        "agent still missing last words: {texts:?}"
    );

    rt.pointer_down(cx, cy);
    pass(&mut rt, 0.05);
    rt.pointer_up(cx, cy);
    pass(&mut rt, 0.05);
    assert!(still::shown(&rt.state).is_none(), "pressing the link closes the still");
    assert_eq!(
        rt.state[&STORE].session().map(Session::id),
        Some(KNOWN_AGENT),
        "pressing the agent link opens its conversation"
    );
}
