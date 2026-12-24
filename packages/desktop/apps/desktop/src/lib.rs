//! The application: its command line, its window, and the features put together.

#![forbid(unsafe_code)]

mod fonts;
mod menu_bar;
mod window;

use std::time::Duration;

use rune::{AppSpec, Chrome, Cx, El, GpuBackend, Titlebar, col, text};
use rune_kit::KitCx as _;
use serde_json::Value;
use vibest_kernel::{App, Builder, Slot};
use vibest_ui::{look, stories, style};

const WINDOW: (f32, f32) = (1200.0, 760.0);
const TITLEBAR: f32 = 52.0;
const TRAFFIC_LIGHTS: (f32, f32) = (15.0, 19.0);

/// Every part of the app, in the order in which a list shows their commands.
const PARTS: &[fn(&mut Builder)] = &[
    |app| {
        app.slot(&FIXTURE);
    },
    vibest_ui::register,
    menu_bar::register,
    window::register,
    vibest_feature_terminal::register,
];

/// The state fixture that is played instead of a vibestd.
static FIXTURE: Slot<Option<Value>> = Slot::new();

/// Opens the window, or with one of Rune's flags (`--snap out.png`) draws it to a file and opens none.
pub fn run() {
    let fixture = fixture(rune::extra_args()).unwrap_or_else(|problem| {
        eprintln!("vibest-desktop: {problem}");
        std::process::exit(2);
    });
    let mut app = App::new(PARTS);
    app[&FIXTURE] = fixture;
    let keymap = app.keymap();
    let spec = AppSpec {
        fonts: fonts::FACES,
        families: fonts::FAMILIES,
        scenes: [stories::STORIES, vibest_feature_terminal::stories::STORIES]
            .concat()
            .leak(),
        setup: Some(App::start),
        poll: Some(App::poll),
        ..AppSpec::without_init("Vibest", WINDOW, view)
    };
    let window = rune::App::new_with(spec, move || app)
        .keymap(keymap)
        .gpu_backend(GpuBackend::Metal)
        .lazy_pua_fonts(fonts::SYMBOLS)
        .titlebar(Titlebar::new(TITLEBAR))
        .chrome(Chrome {
            full_size_content: true,
            traffic_lights: Some(TRAFFIC_LIGHTS),
            drag_regions: true,
        })
        .tab_visits_controls(true)
        .modifier_keys()
        .on_ime(vibest_feature_terminal::on_ime)
        .on_focus(vibest_feature_terminal::on_window_focus)
        .settle_ready(Duration::from_secs(5), vibest_feature_terminal::ready)
        .keep_running();
    menu_bar::attach(window.handle());
    window.run();
}

/// The state fixture to play instead of a vibestd: `--fixture packages/state/fixtures/focus.json`.
#[expect(
    clippy::disallowed_methods,
    reason = "the command line is read before there is a client"
)]
fn fixture(args: &[String]) -> Result<Option<Value>, String> {
    let Some(at) = args.iter().position(|arg| arg == "--fixture") else {
        return Ok(None);
    };
    let path = args.get(at + 1).ok_or("--fixture needs a file")?;
    let text = std::fs::read_to_string(path).map_err(|error| format!("{path}: {error}"))?;
    serde_json::from_str(&text)
        .map(Some)
        .map_err(|error| format!("{path}: {error}"))
}

fn view(app: &App, cx: &mut Cx<App>) -> El {
    look::wear(app, cx, |cx| {
        let k = cx.kit();
        let mut over = vec![];
        let page = match stories::shown(app) {
            Some(story) => story(app, cx, &mut over),
            None => page(app, cx),
        };
        app.listen(col().w_full().h_full())
            .fill(k.c.bg_base)
            .child(page)
            .children(over)
            .children(app.layers(cx))
    })
}

fn page(app: &App, cx: &mut Cx<App>) -> El {
    let played = app[&FIXTURE]
        .as_ref()
        .and_then(|fixture| fixture["description"].as_str());
    let words = text(played.unwrap_or("Vibest"))
        .max_w(480.0)
        .wrap()
        .font(style::BODY)
        .color(cx.kit().c.text_base);
    col().w_full().h_full().center().child(words)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_file_after_fixture_is_played_instead_of_a_vibestd() {
        let file = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../state/fixtures/focus.json");
        let played = fixture(&["--fixture".into(), file.into()]).unwrap().unwrap();
        assert!(played["steps"].is_array());
        assert_eq!(fixture(&[]).unwrap(), None);
        assert!(fixture(&["--fixture".into()]).is_err());
    }
}
