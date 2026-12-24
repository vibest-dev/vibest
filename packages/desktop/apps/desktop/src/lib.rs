//! The application: its command line, its window, and the features put together.

#![forbid(unsafe_code)]

mod fonts;

use rune::{AppSpec, Chrome, Cx, El, GpuBackend, Titlebar, col, text};
use rune_kit::KitCx as _;
use serde_json::Value;
use vibest_kernel::{App, Builder, Slot};
use vibest_ui::{look, stories, style};

const WINDOW: (f32, f32) = (1200.0, 760.0);
const TITLEBAR: f32 = 52.0;
const TRAFFIC_LIGHTS: (f32, f32) = (15.0, 19.0);

/// What the application is put together from.
const PARTS: &[fn(&mut Builder)] = &[vibest_ui::register, window];

/// The state fixture that is played instead of a vibestd.
static FIXTURE: Slot<Option<Value>> = Slot::new();

fn window(app: &mut Builder) {
    app.slot(&FIXTURE);
}

/// Opens the window, or with one of Rune's flags (`--snap out.png`) draws it to a file and opens none.
pub fn run() {
    let fixture = fixture(rune::extra_args()).unwrap_or_else(|problem| {
        eprintln!("vibest-desktop: {problem}");
        std::process::exit(2);
    });
    let spec = AppSpec {
        fonts: fonts::FACES,
        families: fonts::FAMILIES,
        scenes: stories::STORIES,
        setup: Some(App::start),
        poll: Some(App::poll),
        ..AppSpec::without_init("Vibest", WINDOW, view)
    };
    let app = move || {
        let mut app = App::new(PARTS);
        app[&FIXTURE] = fixture;
        app
    };
    rune::App::new_with(spec, app)
        .gpu_backend(GpuBackend::Metal)
        .lazy_pua_fonts(fonts::SYMBOLS)
        .titlebar(Titlebar::new(TITLEBAR))
        .chrome(Chrome {
            full_size_content: true,
            traffic_lights: Some(TRAFFIC_LIGHTS),
            drag_regions: true,
        })
        .tab_visits_controls(true)
        .keep_running()
        .run();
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
        col()
            .w_full()
            .h_full()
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
