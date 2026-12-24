//! The application: its command line, its window, and the features put together.

#![forbid(unsafe_code)]

mod fonts;

use rune::tok::{self, type_};
use rune::{App, AppSpec, Chrome, Cx, El, GpuBackend, Titlebar, col, text};
use serde_json::Value;

const WINDOW: (f32, f32) = (1200.0, 760.0);
const TITLEBAR: f32 = 52.0;
const TRAFFIC_LIGHTS: (f32, f32) = (15.0, 19.0);

struct Desktop {
    fixture: Option<Value>,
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
        ..AppSpec::without_init("Vibest", WINDOW, view)
    };
    App::new_with(spec, move || Desktop { fixture })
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

fn view(desktop: &Desktop, cx: &mut Cx<Desktop>) -> El {
    let theme = tok::theme(cx.system_dark());
    let played = desktop
        .fixture
        .as_ref()
        .and_then(|fixture| fixture["description"].as_str());
    col().w_full().h_full().center().fill(theme.bg).child(
        text(played.unwrap_or("Vibest"))
            .max_w(480.0)
            .wrap()
            .font(type_::BODY)
            .color(theme.text),
    )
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
