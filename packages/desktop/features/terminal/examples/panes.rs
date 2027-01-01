//! Terminals of a herdr-core beside each other, in a window with nothing but them, until the app has tabs:
//! `target/debug/examples/panes t1 t2`, after `cargo build -p vibest-desktop -p vibest-feature-terminal --example panes`,
//! which gives it the parts of Rune that the app has. HC_SOCKET says where the core listens.
//!
//! The first terminal has the left half. `--option none|left|right|both` says which Option key is Alt, which Cmd-1 to
//! Cmd-4 change; `--contrast`, `--opacity` and `--window 1200x760` take numbers; `--rtl` draws Hebrew and Arabic from
//! the right, `--ligatures` joins letters if the `--font` can, and `--glass` shows what is behind the window at its edge. Cmd-D opens a question.

#![allow(
    clippy::disallowed_methods,
    reason = "this window is its own app, so it reads the environment itself"
)]

#[path = "../../../apps/desktop/src/fonts.rs"]
mod fonts;

use rune::{AppSpec, Cx, El, Family, GpuBackend, OptionAsAlt, SystemMaterial, Waker, el};
use rune_kit::KitCx as _;
use vibest_client::store::PanelMode;
use vibest_feature_terminal::{Font, Settings, on_ime, on_window_focus, open, ready, register, set, view};
use vibest_kernel::{App, Builder, Command, Slot};
use vibest_terminal::cores::Cores;
use vibest_terminal::place::run_user;
use vibest_terminal::session::Terminal;
use vibest_ui::style::{EDGE, GAP, RADIUS_MD};
use vibest_ui::theme::{DARK, Palette};
use vibest_ui::{dialog, look};

#[derive(Default)]
struct Window {
    panes: Vec<String>,
    glass: bool,
}

static WINDOW: Slot<Window> = Slot::new();

const OPTIONS: [(&str, &str, OptionAsAlt); 4] = [
    ("none", "cmd+1", OptionAsAlt::None),
    ("left", "cmd+2", OptionAsAlt::Left),
    ("right", "cmd+3", OptionAsAlt::Right),
    ("both", "cmd+4", OptionAsAlt::Both),
];

fn window(app: &mut Builder) {
    app.slot(&WINDOW).on_start(attach);
    let ask = Command::new("panes.ask", "Ask something", |app, _| {
        let words = "The agent in it is working. What it has not saved is lost.";
        dialog::confirm(app, "Stop this session?", words, "Stop", |_, _| {});
    });
    app.command(ask.keys(&["cmd+d"]));
    for (name, key, option_as_alt) in OPTIONS {
        let option = Command::new(format!("panes.option-{name}"), "Option is Alt", move |app, _| {
            let mut settings = settings();
            settings.option_as_alt = option_as_alt;
            set(app, settings);
        });
        app.command(option.keys(&[key]));
    }
}

fn attach(app: &mut App, waker: Waker) {
    let cores = Cores::with_run_user(|name| std::env::var(name).ok(), run_user());
    let look = settings().look(&DARK);
    for id in app[&WINDOW].panes.clone() {
        match Terminal::new(cores.at(&id), cores.clone(), look.clone(), waker.clone()) {
            Ok(terminal) => open(app, &id, terminal),
            Err(problem) => eprintln!("{id}: {problem}"),
        }
    }
}

/// What follows a word on the command line.
fn after(name: &str) -> Option<&'static str> {
    let args = rune::extra_args();
    let at = args.iter().position(|arg| arg == name)?;
    args.get(at + 1).map(String::as_str)
}

fn has(name: &str) -> bool {
    rune::extra_args().iter().any(|arg| arg == name)
}

fn number(name: &str) -> Option<f32> {
    after(name)?.parse().ok()
}

fn settings() -> Settings {
    let usual = Settings::default();
    let option = after("--option").and_then(|said| OPTIONS.iter().find(|(name, ..)| *name == said));
    Settings {
        option_as_alt: option.map_or(usual.option_as_alt, |(_, _, option)| *option),
        minimum_contrast: number("--contrast").unwrap_or(usual.minimum_contrast),
        opacity: number("--opacity").unwrap_or(usual.opacity),
        right_to_left: has("--rtl"),
        font: Font {
            ligatures: has("--ligatures"),
            family: after("--font").map_or(usual.font.family, Family::intern),
            ..usual.font
        },
        ..usual
    }
}

fn page(app: &App, cx: &mut Cx<App>) -> El {
    look::wear(app, cx, |cx| {
        let k = cx.kit();
        let p = k.ext::<Palette>();
        let (width, height) = cx.window_size();
        let window = &app[&WINDOW];
        let beside = window.panes.len().saturating_sub(1);
        let columns = if beside == 0 { 1.0 } else { 2.0 };
        let column = (width - 2.0 * EDGE - (columns - 1.0) * GAP) / columns;
        let full = height - 2.0 * EDGE;
        let part = (full - (beside as f32 - 1.0) * GAP) / beside as f32;
        let panes = window.panes.iter().enumerate().map(|(at, id)| {
            let (x, y, tall) = match at.checked_sub(1) {
                None => (EDGE, EDGE, full),
                Some(at) => (EDGE + column + GAP, EDGE + at as f32 * (part + GAP), part),
            };
            let pane = el().absolute(x, y).size(column, tall).radius(RADIUS_MD).clip_soft(0.0);
            pane.child(view(app, cx, id, (column, tall), (true, PanelMode::Split)))
        });
        let panes: Vec<El> = panes.collect();
        let page = app.listen(el().size(width, height)).children(panes);
        let page = match window.glass && !cx.system_reduced_transparency() {
            true => page.system_material(SystemMaterial::Sidebar),
            false => page.fill(p.sidebar),
        };
        page.children(app.layers(cx))
    })
}

fn main() {
    let args = rune::extra_args();
    let mut app = App::new(&[vibest_ui::register, register, window]);
    let mut words = args.iter();
    while let Some(word) = words.next() {
        match word.as_str() {
            "--glass" => app[&WINDOW].glass = true,
            "--rtl" | "--ligatures" => {}
            option if option.starts_with("--") => {
                words.next();
            }
            id => app[&WINDOW].panes.push(id.to_owned()),
        }
    }
    set(&mut app, settings());
    let size = after("--window").and_then(|size| size.split_once('x'));
    let size = size.and_then(|(width, height)| Some((width.parse().ok()?, height.parse().ok()?)));
    let glass = app[&WINDOW].glass;
    let keymap = app.keymap();
    let spec = AppSpec {
        fonts: fonts::FACES,
        families: fonts::FAMILIES,
        setup: Some(App::start),
        poll: Some(App::poll),
        ..AppSpec::without_init("Vibest terminals", size.unwrap_or((1200.0, 760.0)), page)
    };
    rune::App::new_with(spec, move || app)
        .keymap(keymap)
        .gpu_backend(GpuBackend::Metal)
        .lazy_pua_fonts(fonts::SYMBOLS)
        .standard_menus()
        .on_ime(on_ime)
        .on_focus(on_window_focus)
        .settle_ready(std::time::Duration::from_secs(5), ready)
        .transparent(glass)
        .run();
}
