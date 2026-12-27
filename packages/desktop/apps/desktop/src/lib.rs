//! The application: its command line, its window, and the features put together.

#![forbid(unsafe_code)]

mod fonts;
mod menu_bar;
mod shell;

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use rune::{AppSpec, Chrome, Cx, El, GpuBackend, KeyEvent, KeyboardDispatch, Titlebar, Tx, col};
use rune_kit::KitCx as _;
use vibest_client::{saved, start};
use vibest_feature_alerts as alerts;
use vibest_feature_finder as finder;
use vibest_feature_hub as hub;
use vibest_feature_settings as settings;
use vibest_feature_terminal as terminal;
use vibest_kernel::{App, Builder};
use vibest_ui::parts::LIGHTS_GAP;
use vibest_ui::style::{BAR_PAD, EDGE, SIZE_BAR};
use vibest_ui::{look, stories, tile};

const TITLEBAR: f32 = EDGE * 2. + BAR_PAD + SIZE_BAR;
const TRAFFIC_LIGHTS: (f32, f32) = (EDGE + LIGHTS_GAP, (TITLEBAR - Chrome::TRAFFIC_LIGHT) / 2.);

/// Every part of the app, in the order in which a list shows their commands.
const PARTS: &[fn(&mut Builder)] = &[
    vibest_ui::register,
    vibest_feature_sidebar::register,
    vibest_feature_project::register,
    vibest_feature_changes::register,
    vibest_feature_files::register,
    vibest_feature_pulls::register,
    vibest_feature_panes::register,
    shell::register,
    // After the shell takes what is new, so that a conversation has it in the same frame.
    vibest_feature_chat::register,
    finder::register,
    hub::register,
    settings::register,
    alerts::register,
    menu_bar::register,
    terminal::register,
    terminal::panes::register,
];

/// Opens the window, or with one of Rune's flags (`--snap out.png`) draws it to a file and opens none.
pub fn run() {
    let spec = AppSpec {
        fonts: fonts::FACES,
        families: fonts::FAMILIES,
        scenes: [
            stories::STORIES,
            shell::STORIES,
            finder::STORIES,
            vibest_feature_project::STORIES,
            vibest_feature_project::WORKFLOW_STORIES,
            hub::STORIES,
            settings::STORIES,
            terminal::stories::STORIES,
            vibest_feature_chat::STORIES,
            vibest_feature_panes::STORIES,
            vibest_feature_files::STORIES,
        ]
        .concat()
        .leak(),
        setup: Some(App::start),
        poll: Some(App::poll),
        on_key: Some(shell::on_key),
        ..AppSpec::without_init("Vibest", saved::FIRST, view)
    };
    let window = rune::App::new(spec);
    let handle = window.handle();
    let started = fixture(rune::extra_args())
        .and_then(|fixture| start::start(fixture, Arc::new(move || handle.wake())))
        .unwrap_or_else(|problem| {
            eprintln!("vibest-desktop: {problem}");
            std::process::exit(2);
        });
    let window = shell::open(window, started)
        .gpu_backend(GpuBackend::Metal)
        // A key goes to its terminal at once, not with the next picture.
        .keyboard_dispatch(KeyboardDispatch::Immediate)
        .lazy_pua_fonts(fonts::SYMBOLS)
        .titlebar(Titlebar::new(TITLEBAR))
        .chrome(Chrome {
            full_size_content: true,
            traffic_lights: Some(TRAFFIC_LIGHTS),
            drag_regions: true,
        })
        .tab_visits_controls(true)
        // While an agent writes, new words fade in without a pause, which would draw the window at the full rate.
        .reveal_fps(30.0)
        .on_ime(terminal::on_ime)
        .on_focus(shell::on_focus)
        .settle_ready(Duration::from_secs(5), |app| {
            terminal::panes::ready(app) && tile::ready(app)
        })
        .keep_running();
    menu_bar::attach(window.handle());
    window.run();
}

/// The state fixture to play instead of a vibestd: `--fixture packages/state/fixtures/focus.json`.
fn fixture(args: &[String]) -> Result<Option<&Path>, String> {
    let Some(at) = args.iter().position(|arg| arg == "--fixture") else {
        return Ok(None);
    };
    let file = args.get(at + 1).ok_or("--fixture needs a file")?;
    Ok(Some(Path::new(file)))
}

fn view(app: &App, cx: &mut Cx<App>) -> El {
    look::wear(app, cx, |cx| {
        let mut over = vec![];
        let page = match stories::shown(app) {
            Some(story) => {
                let page = cx.kit().c.bg_base;
                col().w_full().h_full().fill(page).child(story(app, cx, &mut over))
            }
            None => shell::view(app, cx),
        };
        // The keyboard is in a field or list that is clicked or in the pane in front, never in a button or in what comes
        // to stand where the last one was.
        cx.keyboard_focus_only();
        cx.no_focus_rescue();
        // Enter presses the button that has the keyboard, as Space does.
        cx.press_on_return();
        app.listen(col().w_full().h_full())
            // Rune copies what is selected in a page only while no field has the keyboard, and here one mostly has.
            .on_key_preview(|_: &mut App, event: &KeyEvent, tx: &mut Tx| {
                if tx.focused().is_none() {
                    return false;
                }
                let Some(words) = tx.text_selection().map(|selection| selection.text.to_string()) else {
                    return false;
                };
                let copies = event.edit_command() == Some('c');
                match copies {
                    true => tx.copy(words),
                    // What is typed or selected in the field goes before it from now on.
                    false => tx.clear_text_selection(),
                }
                copies
            })
            .on_focus_within_change(|app: &mut App, is_within: bool, tx: &mut Tx| {
                if !is_within {
                    vibest_feature_panes::focus(app, tx);
                }
            })
            .child(page)
            .children(over)
            .children(app.layers(cx))
    })
}
