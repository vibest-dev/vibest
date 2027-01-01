//! The application: its command line, its window, and the features put together.

#![forbid(unsafe_code)]

mod fonts;
mod menu_bar;
mod shell;
mod status_bar;

#[cfg(feature = "tooling")]
use std::path::Path;
use std::sync::Arc;
#[cfg(feature = "tooling")]
use std::time::Duration;

use rune::{AppSpec, Chrome, Cx, El, GpuBackend, KeyboardDispatch, Titlebar, Tx, col};
#[cfg(feature = "tooling")]
use rune_kit::KitCx as _;
#[cfg(feature = "tooling")]
use vibest_client::favicons::FAVICONS;
#[cfg(feature = "tooling")]
use vibest_client::github_links::GITHUB_LINKS;
#[cfg(feature = "tooling")]
use vibest_client::prose_files::PROSE_FILES;
use vibest_client::store::STORE;
use vibest_client::{saved, start};
use vibest_feature_alerts as alerts;
use vibest_feature_finder as finder;
use vibest_feature_hub as hub;
use vibest_feature_settings as settings;
use vibest_feature_terminal as terminal;
use vibest_kernel::{App, Builder};
use vibest_ui::parts::LIGHTS_GAP;
use vibest_ui::prose::copy_selected;
use vibest_ui::style::{EDGE, PANE_GAP, SIZE_BAR};
use vibest_ui::{clock, look};
#[cfg(feature = "tooling")]
use vibest_ui::{stories, tile};

const TITLEBAR: f32 = PANE_GAP * 2. + SIZE_BAR;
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
    status_bar::register,
    terminal::register,
    terminal::panes::register,
];

#[cfg(feature = "tooling")]
fn scenes() -> &'static [stories::Story] {
    [
        stories::STORIES,
        shell::STORIES,
        shell::UPDATE_STORIES,
        status_bar::STORIES,
        finder::STORIES,
        vibest_feature_project::STORIES,
        vibest_feature_project::WORKFLOW_STORIES,
        hub::STORIES,
        settings::STORIES,
        terminal::stories::STORIES,
        vibest_feature_chat::STORIES,
        vibest_feature_panes::STORIES,
        vibest_feature_files::STORIES,
        vibest_feature_sidebar::STORIES,
    ]
    .concat()
    .leak()
}

#[cfg(not(feature = "tooling"))]
fn scenes() -> &'static [vibest_ui::stories::Story] {
    &[]
}

/// Opens the window, or with one of Rune's flags (`--snap out.png`) draws it to a file and opens none.
pub fn run() {
    let spec = AppSpec {
        fonts: fonts::FACES,
        families: fonts::FAMILIES,
        scenes: scenes(),
        setup: Some(App::start),
        poll: Some(shell::poll),
        on_key: Some(shell::on_key),
        ..AppSpec::without_init("Vibest", saved::FIRST, view)
    };
    let window = rune::App::new(spec);
    let handle = window.handle();
    let wake = Arc::new(move || handle.wake());
    #[cfg(feature = "tooling")]
    let started = fixture(rune::extra_args()).and_then(|fixture| start::start(fixture, wake));
    #[cfg(not(feature = "tooling"))]
    let started = start::live(wake);
    let started = started.unwrap_or_else(|problem| {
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
        .keep_running();
    #[cfg(feature = "tooling")]
    let window = window.settle_ready(Duration::from_secs(5), |app| {
        terminal::panes::ready(app)
            && tile::ready(app)
            && app[&PROSE_FILES].ready()
            && app[&FAVICONS].ready()
            && app[&GITHUB_LINKS].ready()
            && hub::ready(app)
            && vibest_feature_chat::ready(app)
            && vibest_feature_files::ready(app)
            && shell::ready(app)
    });
    #[cfg(target_os = "macos")]
    let window = window.on_window(|handle| {
        use rune_objc::app_kit::NSWindowButton;

        if let Some(window) = handle.native_window()
            && let Some(native) = rune_host::platform::macos::ns_window(&window)
            && let Some(close) = native.standard_window_button(NSWindowButton::CloseButton)
        {
            let y = (TITLEBAR - close.frame().size.height as f32) / 2.;
            LIGHTS.set(Some(Titlebar::new(TITLEBAR).traffic_lights(TRAFFIC_LIGHTS.0, y)));
        }
    });
    menu_bar::attach(window.handle());
    status_bar::attach(window.handle());
    window.run();
}

/// The state fixture to play instead of a vibestd: `--fixture packages/state/fixtures/focus.json`.
#[cfg(feature = "tooling")]
fn fixture(args: &[String]) -> Result<Option<&Path>, String> {
    let Some(at) = args.iter().position(|arg| arg == "--fixture") else {
        return Ok(None);
    };
    let file = args.get(at + 1).ok_or("--fixture needs a file")?;
    Ok(Some(Path::new(file)))
}

// AppKit's actual button height depends on the SDK the app was linked against.
#[cfg(target_os = "macos")]
thread_local! {
    static LIGHTS: std::cell::Cell<Option<Titlebar>> = const { std::cell::Cell::new(None) };
}

fn view(app: &App, cx: &mut Cx<App>) -> El {
    #[cfg(target_os = "macos")]
    if let Some(titlebar) = LIGHTS.get() {
        cx.set_titlebar(titlebar);
    }
    look::wear(app, cx, |cx| {
        clock::draw(app, app[&STORE].visible(), || {
            #[cfg(feature = "tooling")]
            let (page, mut over) = {
                let mut over = vec![];
                let page = match stories::shown(app) {
                    Some(story) => {
                        let page = cx.kit().c.bg_base;
                        col().w_full().h_full().fill(page).child(story(app, cx, &mut over))
                    }
                    None => shell::view(app, cx),
                };
                (page, over)
            };
            #[cfg(not(feature = "tooling"))]
            let (page, mut over) = (shell::view(app, cx), vec![]);
            over.extend(app.layers(cx));
            look::even_menus(&mut over);
            // The keyboard is in a field or list that is clicked or in the pane in front, never in a button or in what comes
            // to stand where the last one was.
            cx.keyboard_focus_only();
            cx.no_focus_rescue();
            // Enter presses the button that has the keyboard, as Space does.
            cx.press_on_return();
            app.listen(col().w_full().h_full())
                .on_key_preview(copy_selected)
                .on_focus_within_change(|app: &mut App, is_within: bool, tx: &mut Tx| {
                    if !is_within {
                        vibest_feature_panes::focus(app, tx);
                    }
                })
                .child(page)
                .children(over)
        })
    })
}

#[cfg(test)]
mod attention_tests;
#[cfg(test)]
mod sidebar_transparency_tests;
#[cfg(test)]
mod testing;
#[cfg(test)]
mod workflow_tests;

#[cfg(test)]
mod tests {
    use super::scenes;

    #[test]
    fn developer_tools_follow_the_tooling_feature() {
        assert_eq!(!rune::tooling::flags().is_empty(), cfg!(feature = "tooling"));
        assert_eq!(!scenes().is_empty(), cfg!(feature = "tooling"));
        assert_eq!(
            vibest_feature_files::live_pages_available(),
            cfg!(any(target_os = "macos", feature = "tooling"))
        );
        assert_eq!(
            vibest_ui::look::sidebar_transparency_available(),
            cfg!(any(target_os = "macos", feature = "tooling"))
        );
    }
}
