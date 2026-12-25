//! How long one arriving word takes in a conversation of a thousand messages, and how much room it needs. Never merged.
#![allow(warnings, clippy::all)]

#[path = "../../../crates/client/tests/playing/mod.rs"]
mod playing;

use std::sync::Arc;
use std::time::{Duration, Instant};

use rune::{AppSpec, Cx, El, Env, Runtime, el};
use serde_json::{Value, json};
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::store::STORE;
use vibest_kernel::{App, Builder};

const PANE: &str = "session:00000000-0000-4000-8000-000000000001:ses_2ab7c0315001Qm4RtY8uIoPaSd";
const READ: &str = "GET /api/experimental/session/ses_2ab7c0315001Qm4RtY8uIoPaSd/transcript";
const LIVE: &str = "GET /api/experimental/session/ses_2ab7c0315001Qm4RtY8uIoPaSd/transcript/live";
const SIZE: (f32, f32) = (1000.0, 900.0);

fn window(app: &mut Builder) {
    app.on_poll(|app, _, _| {
        let has_news = app[&STORE].has_news();
        if has_news {
            app[&STORE].poll();
        }
        has_news
    });
}

thread_local! {
    /// How long the polls and the building of the page took in this frame.
    static PARTS: std::cell::Cell<[Duration; 2]> = const { std::cell::Cell::new([Duration::ZERO; 2]) };
}

fn timed<T>(at: usize, run: impl FnOnce() -> T) -> T {
    let began = Instant::now();
    let done = run();
    let mut parts = PARTS.get();
    parts[at] += began.elapsed();
    PARTS.set(parts);
    done
}

fn poll(app: &mut App, now: f64, tx: &mut rune::Tx) -> bool {
    timed(0, || app.poll(now, tx))
}

fn page(app: &App, cx: &mut Cx<App>) -> El {
    timed(1, || drawn(app, cx))
}

fn drawn(app: &App, cx: &mut Cx<App>) -> El {
    vibest_ui::look::wear(app, cx, |cx| {
        let chat = vibest_feature_chat::view(app, cx, PANE, SIZE);
        app.listen(el().size(SIZE.0, SIZE.1)).child(chat).children(app.layers(cx))
    })
}

/// Megabytes.
fn memory(of: &str) -> f64 {
    let status = std::fs::read_to_string("/proc/self/status").unwrap();
    let line = status.lines().find(|line| line.starts_with(of)).unwrap();
    line.split_whitespace().nth(1).unwrap().parse::<f64>().unwrap() / 1024.0
}

fn say(what: &str, took: Vec<[Duration; 3]>) {
    let [all, polls, views] = std::array::from_fn(|part| took.iter().map(|took| took[part]).collect::<Vec<_>>());
    say_one(what, all);
    say_one("  of it what changed is laid out", polls);
    say_one("  of it the elements are built", views);
}

fn say_one(what: &str, mut took: Vec<Duration>) {
    took.sort();
    let at = |share: f64| took[((took.len() - 1) as f64 * share) as usize].as_secs_f64() * 1000.0;
    println!("MEASURE {what}: median {:.2} ms, 95 % {:.2} ms, longest {:.2} ms ({})", at(0.5), at(0.95), at(1.0), took.len());
}

struct Shown {
    window: Runtime<App>,
    clock: f64,
}

impl Shown {
    /// The whole of it, the poll and the building of the page.
    fn frame(&mut self) -> [Duration; 3] {
        self.clock += 0.016;
        PARTS.set([Duration::ZERO; 2]);
        let began = Instant::now();
        self.window.frame(self.clock);
        let [polled, built] = PARTS.get();
        [began.elapsed(), polled, built]
    }

    fn has_news(&mut self) {
        let began = Instant::now();
        while !self.window.state[&STORE].has_news() {
            assert!(began.elapsed() < Duration::from_secs(10), "nothing came");
            std::thread::sleep(Duration::from_micros(50));
        }
    }
}

#[test]
fn measure() {
    let fixture = std::fs::read_to_string(std::env::var("MEASURE").unwrap()).unwrap();
    let fixture: Value = serde_json::from_str(&fixture).unwrap();
    let tokio = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    drop(fixture);
    let (mut store, _woken) = tokio.block_on(playing::store_running(&vibestd, Exec::played(&json!([]))));
    std::thread::spawn(move || tokio.block_on(std::future::pending::<()>()));
    println!("MEASURE memory before the conversation: {:.0} MB", memory("VmRSS"));

    store.show_chat(PANE);
    let mut app = App::new(&[vibest_ui::register, window, vibest_feature_chat::register]);
    app.put(&STORE, store);
    app.start(Arc::new(|| {}));
    let spec = AppSpec {
        poll: Some(poll),
        ..AppSpec::without_init("measure", SIZE, page)
    };
    let window = rune::App::new_with(spec, move || app).headless_runtime(SIZE, Env::new(true, 2.0));
    let mut shown = Shown { window, clock: 0.0 };
    let opened = Instant::now();
    while shown.window.state[&STORE].chat(PANE).is_none() {
        shown.frame();
        std::thread::sleep(Duration::from_millis(1));
        assert!(opened.elapsed() < Duration::from_secs(30), "no conversation");
    }
    let messages = shown.window.state[&STORE].chat(PANE).unwrap().messages.len();
    println!("MEASURE messages: {messages}");
    for _ in 0..300 {
        shown.frame();
        std::thread::sleep(Duration::from_millis(15));
    }
    println!("MEASURE pictures asked for: {}", vibestd.asked(READ).iter().filter(|asked| asked.path.contains("part=")).count());
    println!("MEASURE memory with the conversation: {:.0} MB", memory("VmRSS"));

    let mut still = vec![];
    for _ in 0..100 {
        shown.window.invalidate();
        still.push(shown.frame());
    }
    say("a picture of the window without news", still);

    let (mut text, mut words) = (String::new(), vec![]);
    for at in 0..300 {
        text.push_str(if at % 40 == 39 { "word.\n\n" } else { "word " });
        vibestd.stream(LIVE, &json!({ "parts": [{ "type": "text", "text": text }] }));
        shown.has_news();
        words.push(shown.frame());
        shown.frame();
    }
    assert!(shown.window.state[&STORE].chat_live(PANE).any(|writing| writing.text.len() > 1000), "the words came");
    say("one arriving word", words);

    let mut pages = vec![];
    for _ in 0..30 {
        let before = vibestd.asked(READ).len();
        shown.window.state[&STORE].show_chat(PANE);
        let (began, mut longest) = (Instant::now(), [Duration::ZERO; 3]);
        while vibestd.asked(READ).len() == before || began.elapsed() < Duration::from_millis(60) {
            longest = longest.max(shown.frame());
            std::thread::sleep(Duration::from_millis(1));
        }
        pages.push(longest);
    }
    say("a page with the last turn", pages);
    println!("MEASURE memory at the end: {:.0} MB, most {:.0} MB", memory("VmRSS"), memory("VmHWM"));
}
