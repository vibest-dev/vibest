//! From the present client, apps/vibest-desktop/crates/app/src/ui/shell.rs at 1761c6f50; changed: Rune's elements. The
//! sidebar and the panel slide as the sidebar of OpenCode's desktop app does, under a button that stays in its place
//! (packages/desktop/apps/desktop/src/shell/view/{sidebar,sidebar/peek_chrome}.rs at 43d7c61db, MIT).
//!
//! The window's page: the sidebar on the left and rounded panes on the chrome beside it, which are a page of one pane, or
//! a project's conversation and its panel.
//!
//! While something slides, only the edge it shares with the page moves, and what stands at the page's other edge stays
//! where it is. So nothing here takes its new width at once: text that breaks at that width does, where it is drawn.

use rune::{
    Cx, Drag, El, Icon, MaterialParams, Phase, PointerButton, PointerEvent, SystemMaterial, Transition, Tx, col, el,
    row, text,
};
use rune_kit::headless::dialog_focus_shield;
use rune_kit::{Kit, KitCx as _, popover};
use vibest_client::live::Problem;
use vibest_client::settings::files::FILES;
use vibest_client::store::drops::{Landing, Spot};
use vibest_client::store::{Page, PanelMode, STORE, Store};
use vibest_kernel::App;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelTab;
use vibest_ui::look;
use vibest_ui::motion::at_once;
use vibest_ui::parts::{Bar, DRAWER, bar, beside_lights, divider, icon_button, is_on_sidebar, pane, working_mark};
use vibest_ui::split::{Over, hint, lands};
use vibest_ui::style::{EDGE, INLINE_GAP, PANE_GAP, PANE_HANDLE, PANE_ROUNDED, SIZE_BAR, TEXT_SM};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use super::{banner, reveal};
use vibest_client::store::widths::{Widths, share_out, sidebar_room};

/// The pointer can catch the divider on either lip of the gap.
const OVERHANG: f32 = (PANE_HANDLE - PANE_GAP) / 2.;

/// Share of what is behind the window that shows through the sidebar (0 when solid).
fn sidebar_transparency(app: &App, cx: &Cx<App>) -> f32 {
    if !look::sidebar_transparency_available() || cx.system_reduced_transparency() {
        return 0.0;
    }
    f32::from(look::sidebar_transparency(app)) / 100.0
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let window = cx.window_size().0;
    let is_open = store.sidebar_open();
    let see_through = sidebar_transparency(app, cx);
    let Widths { sidebar: wide, .. } = share_out(window, (reveal::width(app), is_open), share(store));
    let drawer = (is_open || reveal::is_out(app)).then(|| drawer(app, cx, &k, wide, see_through));
    let page = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .h_full()
        .py(PANE_GAP)
        .motion_snaps()
        .children(banner::draw(app, cx))
        .child(page(app, cx, window));
    let chrome = p.sidebar.alpha(1.0 - see_through);
    // What comes and goes before it must not make another page of it, which would lose its scrolling and its keyboard.
    let page = row()
        .key("shell-page")
        .w_full()
        .h_full()
        .px(PANE_GAP)
        .fill(chrome)
        .motion(motion::PANEL)
        .child(room("sidebar", if is_open { sidebar_room(wide) } else { 0. }))
        .child(page);
    let zoom = look::look(app).zoom;
    let zoom = if zoom.is_finite() { zoom.clamp(0.1, 10.0) } else { 1.0 };
    let top = if cx.titlebar_inset() > 0. {
        (PANE_GAP + SIZE_BAR) / zoom.min(1.0)
    } else {
        0.
    };
    let shell = el().w_full().h_full().fill(p.sidebar);
    // The one material view of the window: a blur the person sets where this Mac has one, else the sidebar's.
    let shell = match (see_through > 0.0, look::blur_available()) {
        (true, true) => {
            let blur = MaterialParams::new().blur(f32::from(look::blur(app)));
            shell.system_material_with(SystemMaterial::Backdrop, blur)
        }
        (true, false) => shell.system_material(SystemMaterial::Sidebar),
        (false, _) => shell,
    };
    let toggle = if is_open && see_through > 0.0 {
        look::wear_sidebar(app, cx, |cx| sidebar_toggle(cx, is_open))
    } else {
        sidebar_toggle(cx, is_open)
    };
    let shell = shell.child(toggle).children(drawer).child(page);
    let shell = reveal::watch(app, shell, top, zoom);
    let size = cx.window_size();
    // A drag that nothing on the page takes still gets an answer, including over gaps and the sidebar.
    lands(
        hint(app, shell, window, &p),
        move |app, moved, at| match app[&STORE].landing_of(moved, &Spot::Outside, size) {
            Landing::TakeOut(_) => Over::TakeOut(at.window_x, at.window_y),
            _ => Over::Refused(at.window_x, at.window_y),
        },
        move |app, moved, _, _| {
            let landing = app[&STORE].landing_of(moved, &Spot::Outside, size);
            app[&STORE].land(landing);
        },
    )
}

/// The sidebar, which stands on the window's own ground beside the page, or floats over the page while it is hidden.
fn drawer(app: &App, cx: &mut Cx<App>, k: &Kit, wide: f32, see_through: f32) -> El {
    let is_open = app[&STORE].sidebar_open();
    let window = cx.window_size().0;
    // Beside the page its rows stand a gap from the window and from the page, and it reaches into both gaps.
    let rim = if is_open { PANE_GAP } else { 0. };
    let edge = divider("sidebar-edge")
        .w(PANE_HANDLE)
        .absolute(rim + wide - OVERHANG, 0.)
        .on_drag(move |app: &mut App, drag: &mut Drag, _: &mut Tx| {
            reveal::hold(app, drag.phase != Phase::Up);
            if let Some(wanted) = dragged(drag, wide) {
                let widths = share_out(window, (wanted, true), share(&app[&STORE]));
                reveal::resize(app, widths.sidebar);
            }
        });
    let sidebar = if is_open && see_through > 0.0 {
        look::wear_sidebar(app, cx, |cx| vibest_feature_sidebar::view(app, cx))
    } else {
        vibest_feature_sidebar::view(app, cx)
    };
    let contents = col().key("sidebar-contents").w_full().h_full().child(sidebar);
    let (face, gap) = match is_open {
        true => (el(), 0.),
        // No click or wheel on it reaches the terminal below.
        false => (
            popover::raised(k, el(), PANE_ROUNDED)
                .fill(k.ext::<Palette>().sidebar)
                .hit()
                .child(dialog_focus_shield()),
            PANE_GAP,
        ),
    };
    let way = match cx.is_reduced_motion() {
        true => Transition::none(),
        false => motion::from_left(),
    };
    let drawer = el()
        .key(DRAWER)
        .pin(Some(PANE_GAP - rim), Some(gap), None, Some(gap))
        // The divider stands past the sidebar's own edge.
        .w(rim + wide + PANE_HANDLE - OVERHANG)
        .paint_order(1)
        .motion(motion::PANEL)
        .transition(way)
        .child(face.key("sidebar-face").w(wide + 2. * rim).h_full().child(contents))
        .child(edge);
    reveal::heard(drawer)
}

/// The button beside the traffic lights that hides and shows the sidebar. The sidebar and the page pass under it.
fn sidebar_toggle(cx: &Cx<App>, is_open: bool) -> El {
    let (glyph, label) = match is_open {
        true => (&icons::PANEL_LEFT_SHOWN, "Hide sidebar"),
        false => (&icons::PANEL_LEFT, "Show sidebar"),
    };
    let toggle = toggle(cx, "toggle-sidebar", glyph, label, "sidebar.toggle").paint_order(2);
    reveal::heard(toggle.absolute(PANE_GAP + beside_lights(cx), PANE_GAP))
}

/// The button at the other end that hides and shows the panel.
fn panel_toggle(cx: &Cx<App>, mode: PanelMode) -> El {
    let (glyph, label) = match mode {
        PanelMode::Hidden => (&icons::PANEL_RIGHT, "Show panel"),
        _ => (&icons::PANEL_RIGHT_SHOWN, "Hide panel"),
    };
    let toggle = toggle(cx, "toggle-panel", glyph, label, "panel.toggle");
    toggle.pin(None, Some(0.), Some(EDGE), None)
}

/// A button in the row of the bars that stays where it is while what it hides goes or comes under it.
fn toggle(cx: &Cx<App>, key: &'static str, glyph: &'static Icon, label: &str, runs: &'static str) -> El {
    let button = icon_button(glyph, label, false).on_press(move |app: &mut App, tx: &mut Tx| {
        app.run(runs, tx);
    });
    let place = row().h(SIZE_BAR).center_y().paint_order(1);
    place.child(button.build(&cx.kit()).key(key))
}

/// The conversation's part of its room beside the panel, and its least width; None for a page of one pane.
fn share(store: &Store) -> Option<(f32, f32)> {
    let is_split = store.project().is_some() && store.panel_mode() == PanelMode::Split;
    is_split.then(|| store.main_share())
}

/// The name of a page. The projects beside each other are one, whichever of them is in use.
fn page_key(store: &Store) -> String {
    format!("page-{:?}", store.page())
}

/// A conversation or the right panel, which lets the desktop through with "Panes too".
fn see_through_too(app: &App, cx: &mut Cx<App>, part: impl FnOnce(&mut Cx<App>) -> El) -> El {
    if app[&FILES].settings().panes_too && sidebar_transparency(app, cx) > 0.0 {
        look::wear_pane(app, cx, part)
    } else {
        part(cx)
    }
}

fn page(app: &App, cx: &mut Cx<App>, window: f32) -> El {
    let k = cx.kit();
    let store = &app[&STORE];
    let mode = store.panel_mode();
    let is_full = store.project().is_some() && mode.is_full();
    let first = first_bar(app, cx);
    if store.snapshot().problem == Some(Problem::SettingUp) {
        let p = k.ext::<Palette>();
        let body = row()
            .key("setting-up-vibest")
            .w_full()
            .grow(1.0)
            .shrink()
            .center()
            .gap(INLINE_GAP)
            .child(working_mark(&p))
            .child(text("Setting up Vibest…").font(TEXT_SM).color(p.muted_foreground));
        let main = pane(
            &k,
            col()
                .w_full()
                .h_full()
                .child(first.into_el().key("main-bar"))
                .child(body),
        )
        .key("main")
        .grow(1.0)
        .shrink();
        return row().w_full().grow(1.0).shrink().min_h(0.0).child(main);
    }
    let projects = |cx: &mut Cx<App>, bar: Bar| {
        let projects = vibest_feature_panes::view(app, cx, bar);
        col().w_full().grow(1.0).shrink().min_h(0.0).child(projects)
    };
    let main = |contents| pane(&k, contents).key("main").grow(1.0).shrink();
    let main = match (store.page(), store.project().and(Some(mode))) {
        (Page::Attention, _) => vibest_feature_hub::attention_view(app, cx, first.into_el().key("main-bar"))
            .key("main")
            .grow(1.0)
            .shrink(),
        (Page::Automation, _) => main(vibest_feature_hub::view(app, cx, first.into_el().key("main-bar"))),
        (Page::Settings, _) => main(vibest_feature_settings::view(app, cx, first.into_el().key("main-bar"))),
        (_, Some(PanelMode::Panel)) => see_through_too(app, cx, |cx| {
            let places = vibest_feature_project::places(app, cx, first.into_el().key("main-bar"), panel_page);
            hears_clicks(places.key("main").grow(1.).shrink())
        }),
        // The panel's tabs stand over the conversation then.
        (_, Some(PanelMode::Chat)) => see_through_too(app, cx, |cx| {
            let id = store.panel().layout.tree.focused();
            let tabs = vibest_feature_project::tabs(app, cx, first.into_el().key("main-bar"), id, true, true);
            let contents = col().child(hears_clicks(tabs)).child(projects(cx, Bar::pane()));
            pane(&cx.kit(), contents).key("main").grow(1.0).shrink()
        }),
        // The joined item shares one room.
        _ => see_through_too(app, cx, |cx| {
            let main = col().key("main").grow(1.0).shrink().min_w(0.0).h_full();
            main.child(projects(cx, first))
        }),
    };
    let page = row().w_full().grow(1.0).shrink().min_h(0.0).child(main);
    // Another page or project is there at once.
    let page = at_once(page.key(page_key(store)));
    let Some(project) = store.project().and(store.group()) else {
        return page;
    };
    let page = page.child(panel_toggle(cx, mode));
    if is_full {
        return page;
    }
    let sidebar = (store.sidebar_width(), store.sidebar_open());
    let widths = share_out(window, sidebar, Some(store.main_share()));
    let (main, wide) = (widths.main, widths.panel);
    let places = see_through_too(app, cx, |cx| {
        hears_clicks(vibest_feature_project::places(app, cx, bar(), panel_page).w(wide))
    });
    let place = el().key(format!("panel-of-{}", project.key)).h_full().child(places);
    let panel = row()
        .pin(Some(0.0), Some(0.0), None, Some(0.0))
        .pl(PANE_GAP)
        .child(at_once(place));
    let edge = (mode == PanelMode::Split).then(|| {
        divider("panel-edge")
            .w(PANE_HANDLE)
            .pin(None, Some(0.), Some(wide - OVERHANG), None)
            .on_drag(move |app: &mut App, drag: &mut Drag, _: &mut Tx| {
                if let Some(wanted) = dragged(drag, main) {
                    let shown = share_out(window, sidebar, Some((widths.share(wanted), 0.0)));
                    app[&STORE].set_main_share(shown.share(shown.main));
                }
            })
    });
    page.child(sliding("panel", mode == PanelMode::Split, PANE_GAP + wide, panel))
        .children(edge)
}

/// Tells the store whether the last click was in the panel, for the key that closes a tab.
fn hears_clicks(panel: El) -> El {
    panel.on_any_press(|app: &mut App, _: PointerButton, at: PointerEvent, tx: &mut Tx| {
        // A click in a look or in the sidebar over the panel is none in the panel.
        let is_inside = (0.0..at.w).contains(&at.x)
            && (0.0..at.h).contains(&at.y)
            && !vibest_feature_panes::is_looking(app)
            && !is_on_sidebar(tx);
        if app[&STORE].in_panel() != is_inside {
            app[&STORE].set_in_panel(is_inside);
        }
    })
}

/// The page under the panel's tabs.
fn panel_page(app: &App, cx: &mut Cx<App>, item: &PanelItem) -> Option<El> {
    match item.page() {
        PanelTab::Attention => Some(vibest_feature_hub::project_attention_view(app, cx)),
        PanelTab::Changes => Some(vibest_feature_changes::view(app, cx)),
        PanelTab::Files => Some(vibest_feature_files::view(app, cx, item)),
        PanelTab::Library => Some(vibest_feature_files::library::view(app, cx)),
        PanelTab::Prs => Some(vibest_feature_pulls::view(app, cx, item)),
        _ => vibest_feature_project::page(app, cx, item),
    }
}

/// What something beside a page takes of the page's width.
fn room(key: &'static str, width: f32) -> El {
    el().key(key).h_full().w(width).motion_snaps()
}

/// What opens beside a page and goes again. Its room moves the page, while what is in it keeps its width, pinned to the
/// edge it shares with the page.
fn sliding(key: &'static str, is_open: bool, width: f32, contents: El) -> El {
    let contents = contents.w(width);
    let room = room(key, if is_open { width } else { 0.0 });
    match is_open {
        true => room.child(contents),
        false => room.clip_soft(0.0).child(contents.inert().a11y_hidden()),
    }
}

/// How wide a drag wants something that was this wide when it began.
fn dragged(drag: &mut Drag, width: f32) -> Option<f32> {
    match drag.phase {
        Phase::Down => {
            drag.data = width;
            None
        }
        Phase::Move => Some(drag.data + drag.dx),
        Phase::Up => drag.cancelled().then_some(drag.data),
    }
}

/// A page's first bar. With the sidebar hidden it leaves room for the traffic lights and the button beside them, unless
/// they stand over the banner above it.
fn first_bar(app: &App, cx: &Cx<App>) -> Bar {
    let store = &app[&STORE];
    match store.sidebar_open() || banner::is_shown(app) {
        true => Bar::pane(),
        false => Bar::pane().beside_toggle(cx),
    }
}
