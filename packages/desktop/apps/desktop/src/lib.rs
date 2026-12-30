//! The application: its command line, its window, and the features put together.

#![forbid(unsafe_code)]
#![allow(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "trial switches and frame observation on walk/drawing-switches"
)]

mod fonts;
mod menu_bar;
mod shell;

#[cfg(feature = "tooling")]
use std::path::Path;
use std::sync::Arc;
#[cfg(feature = "tooling")]
use std::time::Duration;

use rune::{AppSpec, Chrome, Cx, El, GpuBackend, KeyboardDispatch, Titlebar, Tx, col};
#[cfg(feature = "tooling")]
use rune_kit::KitCx as _;
#[cfg(feature = "tooling")]
use vibest_client::prose_files::PROSE_FILES;
use vibest_client::{saved, start};
use vibest_feature_alerts as alerts;
use vibest_feature_finder as finder;
use vibest_feature_hub as hub;
use vibest_feature_settings as settings;
use vibest_feature_terminal as terminal;
use vibest_kernel::{App, Builder};
use vibest_ui::look;
use vibest_ui::parts::LIGHTS_GAP;
use vibest_ui::prose::copy_selected;
use vibest_ui::style::{EDGE, PANE_GAP, SIZE_BAR};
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
    terminal::register,
    terminal::panes::register,
];

#[cfg(feature = "tooling")]
fn scenes() -> &'static [stories::Story] {
    [
        stories::STORIES,
        shell::STORIES,
        shell::UPDATE_STORIES,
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
        poll: Some(App::poll),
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
    let retain_large = std::env::var("VIBEST_TRIAL_RETAIN_LARGE_DAMAGE").ok().as_deref() == Some("1");
    let unfocused_fps = std::env::var("VIBEST_TRIAL_UNFOCUSED_FPS")
        .ok()
        .and_then(|v| v.parse::<f32>().ok())
        .unwrap_or(0.0);
    eprintln!("trial-config: retain_large_damage={retain_large} unfocused_fps={unfocused_fps}");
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
        .retain_large_damage(retain_large)
        .unfocused_fps(unfocused_fps)
        .on_ime(terminal::on_ime)
        .on_focus(shell::on_focus)
        .keep_running();
    let window = attach_trial_observer(window);
    #[cfg(feature = "tooling")]
    let window = window.settle_ready(Duration::from_secs(5), |app| {
        terminal::panes::ready(app)
            && tile::ready(app)
            && app[&PROSE_FILES].ready()
            && vibest_feature_chat::ready(app)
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

fn to_unix_ms(origin_inst: std::time::Instant, origin_unix_ms: f64, inst: std::time::Instant) -> f64 {
    if inst >= origin_inst {
        origin_unix_ms + inst.duration_since(origin_inst).as_secs_f64() * 1000.0
    } else {
        origin_unix_ms - origin_inst.duration_since(inst).as_secs_f64() * 1000.0
    }
}

fn attach_trial_observer(window: rune::App<App>) -> rune::App<App> {
    let Some(path) = std::env::var_os("VIBEST_TRIAL_OBS_LOG") else {
        return window;
    };
    let file = match std::fs::File::create(&path) {
        Ok(f) => f,
        Err(err) => {
            eprintln!("trial-obs: failed to create {:?}: {err}", path);
            return window;
        }
    };
    eprintln!("trial-obs: logging to {:?}", path);
    let origin_inst = std::time::Instant::now();
    let origin_unix_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64() * 1000.0);
    let out = std::rc::Rc::new(std::cell::RefCell::new((std::io::BufWriter::new(file), 0u32)));
    let out_obs = std::rc::Rc::clone(&out);
    let out_pres = std::rc::Rc::clone(&out);
    let gate = rune::FrameGate::new(true);
    let window = window.on_frame_observation_when(gate, move |obs| {
        use std::io::Write as _;
        match obs {
            rune::FrameObservation::GpuMeta(meta) => {
                let line = serde_json::json!({
                    "k": "gpu_meta",
                    "t": to_unix_ms(origin_inst, origin_unix_ms, std::time::Instant::now()),
                    "adapter": meta.adapter_name.as_ref(),
                    "vendor": meta.vendor_id,
                    "device": meta.device_id,
                    "backend": meta.backend,
                    "driver": meta.driver.as_ref(),
                    "driver_info": meta.driver_info.as_ref(),
                    "format": meta.surface_format.as_ref(),
                    "present_mode": meta.present_mode,
                    "latency": meta.frame_latency,
                    "forces_whole": meta.forces_whole_frames,
                });
                if let Ok(mut guard) = out_obs.try_borrow_mut() {
                    writeln!(guard.0, "{line}").ok();
                    guard.0.flush().ok();
                }
            }
            rune::FrameObservation::Encoded(frame) => {
                let o = match frame.outcome() {
                    rune::FrameOutcome::Drawn => "D",
                    rune::FrameOutcome::Unchanged => "U",
                    rune::FrameOutcome::Skipped => "S",
                    _ => "?",
                };
                let stats = frame.gpu_stats();
                let line = serde_json::json!({
                    "k": "enc",
                    "t": to_unix_ms(origin_inst, origin_unix_ms, frame.at()),
                    "seq": frame.seq(),
                    "o": o,
                    "hz": frame.refresh_hz(),
                    "upd": frame.update_ms(),
                    "enc": frame.encode_ms(),
                    "i2f": frame.input_to_frame().map(|d| d.as_secs_f64() * 1000.0),
                    "dmg": stats.map(|s| s.damage_pct),
                    "why": stats.and_then(|s| s.whole_why),
                    "dc": stats.map(|s| s.draw_calls),
                    "rp": stats.map(|s| s.render_passes),
                    "gpu_us": stats.and_then(|s| s.gpu_us),
                });
                if let Ok(mut guard) = out_obs.try_borrow_mut() {
                    writeln!(guard.0, "{line}").ok();
                    guard.1 = guard.1.wrapping_add(1);
                    if guard.1 % 8 == 0 || o != "D" {
                        guard.0.flush().ok();
                    }
                }
            }
            rune::FrameObservation::GpuTime(gt) => {
                let line = serde_json::json!({
                    "k": "gpu",
                    "t": to_unix_ms(origin_inst, origin_unix_ms, std::time::Instant::now()),
                    "seq": gt.seq,
                    "gpu_us": gt.gpu_us,
                });
                if let Ok(mut guard) = out_obs.try_borrow_mut() {
                    writeln!(guard.0, "{line}").ok();
                }
            }
            _ => {}
        }
    });
    window.on_frame_presented(move |p| {
        use std::io::Write as _;
        let line = serde_json::json!({
            "k": "pres",
            "t": to_unix_ms(origin_inst, origin_unix_ms, std::time::Instant::now()),
            "seq": p.seq(),
            "pt": p.presented_at().map(|inst| to_unix_ms(origin_inst, origin_unix_ms, inst)),
        });
        if let Ok(mut guard) = out_pres.try_borrow_mut() {
            writeln!(guard.0, "{line}").ok();
            guard.1 = guard.1.wrapping_add(1);
            if guard.1 % 8 == 0 {
                guard.0.flush().ok();
            }
        }
    })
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
}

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
    }
}
