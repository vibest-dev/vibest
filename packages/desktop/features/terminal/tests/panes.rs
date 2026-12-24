//! The panes of a window over a played vibestd: which terminal a pane has, and for how long.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "the test writes the fixture it plays"
)]

use std::sync::mpsc;
use std::sync::{Arc, mpsc::RecvTimeoutError};
use std::time::Duration;

use rune::{AppSpec, Cx, El, Env, el};
use serde_json::{Value, json};
use vibest_client::settings::files::FILES;
use vibest_client::start::start;
use vibest_client::store::STORE;
use vibest_feature_terminal::{TERMINALS, panes, register};
use vibest_kernel::{App, Builder, Slot};
use vibest_state::project_tabs::session_tab_key;

const SIZE: (f32, f32) = (400.0, 300.0);
const COMPUTER: &str = "00000000-0000-4000-8000-000000000001";

/// The session that the window shows.
static SHOWN: Slot<Option<&'static str>> = Slot::new();

fn window(app: &mut Builder) {
    app.slot(&SHOWN).on_poll(|app, _, _| {
        let has_news = app[&STORE].has_news();
        if has_news {
            app[&STORE].poll();
        }
        has_news
    });
}

fn page(app: &App, cx: &mut Cx<App>) -> El {
    let shown = app[&SHOWN].map(|session| panes::pane(app, cx, &session_tab_key(COMPUTER, session), SIZE));
    app.listen(el().size(SIZE.0, SIZE.1))
        .children(shown)
        .children(app.layers(cx))
}

#[test]
fn a_pane_has_the_terminal_of_its_session_while_it_is_drawn_or_has_a_tab() {
    let played = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../state/fixtures/focus.json");
    let mut fixture: Value = serde_json::from_str(&std::fs::read_to_string(played).unwrap()).unwrap();
    fixture["terminals"] = json!({ "t21": "\u{1b}]0;the first\u{7}$ " });
    let path = std::env::temp_dir().join(format!("vibest-{}-panes.json", std::process::id()));
    std::fs::write(&path, fixture.to_string()).unwrap();
    let (wake, woken) = mpsc::sync_channel(1);
    let wake = Arc::new(move || {
        wake.try_send(()).ok();
    });
    let started = start(Some(&path), wake.clone()).unwrap();
    std::fs::remove_file(path).unwrap();

    let mut app = App::new(&[vibest_ui::register, window, register, panes::register]);
    app.put(&STORE, started.store);
    app.put(&FILES, started.files);
    app.start(wake);
    app[&SHOWN] = Some("ses_000000000015FixtureFixture");
    let spec = AppSpec {
        poll: Some(App::poll),
        ..AppSpec::without_init("panes", SIZE, page)
    };
    let window = rune::App::new_with(spec, move || app);
    let mut window = window.headless_runtime(SIZE, Env::new(true, 2.0));
    let mut clock = 0.0;
    let mut until = |window: &mut rune::Runtime<App>, is_done: fn(&App) -> bool| {
        for _ in 0..500 {
            clock += 0.016;
            window.frame(clock);
            if is_done(&window.state) {
                return;
            }
            if woken.recv_timeout(Duration::from_millis(20)) == Err(RecvTimeoutError::Disconnected) {
                break;
            }
        }
        panic!("it never came");
    };
    until(&mut window, |app| app[&TERMINALS].title("t21") == Some("the first"));

    window.state[&SHOWN] = None;
    until(&mut window, |app| {
        let has_tab = app[&STORE].has_place(&session_tab_key(COMPUTER, "ses_000000000015FixtureFixture"));
        app[&TERMINALS].title("t21").is_some() == has_tab
    });
}
