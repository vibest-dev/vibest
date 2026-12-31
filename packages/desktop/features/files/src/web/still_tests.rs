//! The still beside a link: it waits for a resting pointer, takes no press and no Tab, and goes with its question.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime, Tx, col};
use rune_kit::KitCx as _;
use serde_json::Value;
use tokio::runtime::Handle;
use vibest_client::cores::Cores;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::live::Live as LiveClient;
use vibest_client::store::{STORE, Store};
use vibest_client::work::Work;
use vibest_kernel::App;
use vibest_state::markdown_files::Scope;
use vibest_ui::prose::markdown;
use vibest_ui::still;

use super::still::{STILLS, draw};

const WORDS: &str = "[the pricing page of the shop, the long way round](http://100.64.0.10:8765/pricing) is ready.";

static PRESSED_UNDER: AtomicBool = AtomicBool::new(false);

fn view(app: &App, cx: &mut Cx<App>) -> El {
    vibest_ui::look::wear(app, cx, |cx| {
        let k = cx.kit();
        let words = markdown(app, "words", WORDS, &k).windowed(false);
        let words = still::watch(words, "words", |_| Scope::default()).build(&k);
        let page = col()
            .size(800.0, 600.0)
            .child(col().key("words").child(words))
            .on_press(|_: &mut App| PRESSED_UNDER.store(true, Ordering::Relaxed))
            .on_pointer_move_local(|app: &mut App, _, tx: &mut Tx| still::moved(app, tx));
        let mut over = vec![];
        draw(app, cx, &mut over);
        col().child(page).children(over)
    })
}

fn tick(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    app.poll(now, tx)
}

fn pass(rt: &mut Runtime<App>, t: &mut f64, seconds: f64) {
    let end = *t + seconds;
    while *t < end {
        *t += 1.0 / 60.0;
        rt.frame(*t);
    }
}

fn rect(rt: &Runtime<App>, key: &str) -> [f32; 4] {
    let found = rt.elements().into_iter().find(|el| el.key.as_deref() == Some(key));
    found.unwrap_or_else(|| panic!("no {key}")).rect
}

#[tokio::test]
async fn waits_for_a_resting_pointer_takes_no_input_and_goes_with_its_question() {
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
    let mut t = 0.0;
    pass(&mut rt, &mut t, 0.1);
    let [x, y, _, _] = rect(&rt, "words");

    // Moving slowly along the link, for longer than the wait.
    for step in 0..6u8 {
        rt.pointer_move(x + 10.0 + 6.0 * f32::from(step), y + 8.0);
        pass(&mut rt, &mut t, 0.2);
        assert!(still::shown(&rt.state).is_none(), "shown to a moving pointer");
    }
    pass(&mut rt, &mut t, 0.3);
    assert!(still::shown(&rt.state).is_some(), "not shown to a resting pointer");

    // Onto the still: it stays, and a press in it does nothing.
    let card = rect(&rt, "link-still");
    let inside = [card[0] + card[2] / 2.0, card[1] + 40.0];
    rt.pointer_move(inside[0], inside[1]);
    pass(&mut rt, &mut t, 0.5);
    assert!(still::shown(&rt.state).is_some(), "lost under a resting pointer");
    rt.pointer_down(inside[0], inside[1]);
    pass(&mut rt, &mut t, 0.05);
    rt.pointer_up(inside[0], inside[1]);
    pass(&mut rt, &mut t, 0.5);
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
        pass(&mut rt, &mut t, 0.05);
        let inside = rt
            .elements()
            .into_iter()
            .find(|el| el.focused && el.path.contains("link-still"));
        assert!(inside.is_none(), "Tab reaches into the still");
    }

    assert!(!rt.state[&STILLS].kept.is_empty());
    still::forget(&mut rt.state);
    pass(&mut rt, &mut t, 0.1);
    assert!(still::shown(&rt.state).is_none());
    assert!(
        rt.state[&STILLS].kept.is_empty(),
        "what was loaded outlives its question"
    );
}
