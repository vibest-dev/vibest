//! From the present client, apps/vibest-desktop/crates/app/src/ui/shell.rs at 1761c6f50; changed: Rune's elements. The
//! sidebar and the panel slide as the sidebar of OpenCode's desktop app does, under a button that stays in its place
//! (packages/desktop/apps/desktop/src/shell/view/{sidebar,sidebar/peek_chrome}.rs at 43d7c61db, MIT).
//!
//! The window's page: the sidebar on the left and rounded panes on the chrome beside it, which are a page of one pane, or
//! a project's conversation and its panel.
//!
//! While something slides, only the edge it shares with the page moves, and what stands at the page's other edge stays
//! where it is. So nothing here takes its new width at once: text that breaks at that width does, where it is drawn.

use rune::{Cx, Drag, El, Icon, Phase, PointerButton, PointerEvent, SystemMaterial, Tx, col, el, row};
use rune_kit::KitCx as _;
use vibest_client::store::drops::{Landing, Spot};
use vibest_client::store::{Page, PanelMode, STORE, Store};
use vibest_kernel::App;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::PanelTab;
use vibest_ui::look::FRAME_COVER;
use vibest_ui::motion::at_once;
use vibest_ui::parts::{bar, beside_lights, divider, icon_button, pane};
use vibest_ui::split::{Over, hint, lands};
use vibest_ui::style::{BAR_PAD, BUTTON_ICON_XS_SIZE, EDGE, PANE_FRAME, PANE_HANDLE, SIZE_BAR};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use super::banner;
use vibest_client::store::widths::{Widths, share_out};

/// The pointer can catch the divider on either lip of the gap.
const OVERHANG: f32 = (PANE_HANDLE - PANE_FRAME) / 2.;

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let window = cx.window_size().0;
    let is_open = store.sidebar_open();
    let Widths { sidebar: wide, .. } = share_out(window, (store.sidebar_width(), is_open), share(store));
    let sidebar = row().pin(None, Some(0.0), Some(0.0), Some(0.0)).child(
        col()
            .w(wide)
            .h_full()
            .children(is_open.then(|| vibest_feature_sidebar::view(app, cx))),
    );
    let edge = is_open.then(|| {
        divider("sidebar-edge")
            .w(PANE_HANDLE)
            .absolute(PANE_FRAME + wide - OVERHANG, 0.)
            .on_drag(move |app: &mut App, drag: &mut Drag, _: &mut Tx| {
                if let Some(wanted) = dragged(drag, wide) {
                    let store = &mut app[&STORE];
                    let widths = share_out(window, (wanted, true), share(store));
                    store.set_sidebar_width(widths.sidebar);
                }
            })
    });
    let page = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .h_full()
        .py(PANE_FRAME)
        .motion_snaps()
        .children(banner::draw(app, cx))
        .child(page(app, cx, window));
    let chrome = match cx.system_reduced_transparency() {
        true => p.sidebar,
        false => p.sidebar.alpha(FRAME_COVER),
    };
    let page = row()
        .w_full()
        .h_full()
        .px(PANE_FRAME)
        .fill(chrome)
        .motion(motion::PANEL)
        .child(sliding("sidebar", is_open, wide + PANE_FRAME, sidebar))
        .child(page)
        .children(edge);
    // On a Mac the material takes the place of its element's fill: what covers it is the fill of an element on it.
    let shell = el()
        .w_full()
        .h_full()
        .fill(p.sidebar)
        .system_material(SystemMaterial::Sidebar)
        .child(sidebar_toggle(cx, is_open))
        .child(page);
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

/// The button beside the traffic lights that hides and shows the sidebar. The sidebar and the page pass under it.
fn sidebar_toggle(cx: &Cx<App>, is_open: bool) -> El {
    let (glyph, label) = match is_open {
        true => (&icons::PANEL_LEFT_CLOSE, "Hide sidebar"),
        false => (&icons::PANEL_LEFT_OPEN, "Show sidebar"),
    };
    toggle(cx, "toggle-sidebar", glyph, label, "sidebar.toggle")
        .absolute(PANE_FRAME + beside_lights(cx), PANE_FRAME + BAR_PAD)
}

/// The button at the other end that hides and shows the panel.
fn panel_toggle(cx: &Cx<App>, mode: PanelMode) -> El {
    let label = match mode {
        PanelMode::Hidden => "Show panel",
        _ => "Hide panel",
    };
    let toggle = toggle(cx, "toggle-panel", &icons::PANEL_RIGHT, label, "panel.toggle");
    toggle.pin(None, Some(BAR_PAD), Some(EDGE), None)
}

/// A button in the row of the bars that stays where it is while what it hides goes or comes under it.
fn toggle(cx: &Cx<App>, key: &'static str, glyph: &'static Icon, label: &str, runs: &'static str) -> El {
    let button = icon_button(glyph, label, false).on_press(move |app: &mut App, tx: &mut Tx| {
        app.run(runs, tx);
    });
    let place = row().h(SIZE_BAR - BAR_PAD).center_y().paint_order(1);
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

fn page(app: &App, cx: &mut Cx<App>, window: f32) -> El {
    let k = cx.kit();
    let store = &app[&STORE];
    let mode = store.panel_mode();
    let is_full = store.project().is_some() && mode.is_full();
    let first = first_bar(app, cx).key("main-bar");
    let projects = |cx: &mut Cx<App>, bar: El| {
        let projects = vibest_feature_panes::view(app, cx, bar);
        col().w_full().grow(1.0).shrink().min_h(0.0).child(projects)
    };
    let main = |contents| pane(&k, contents).key("main").grow(1.0).shrink();
    let main = match (store.page(), store.project().and(Some(mode))) {
        (Page::Attention | Page::Automation, _) => main(vibest_feature_hub::view(app, cx, first)),
        (Page::Settings, _) => main(vibest_feature_settings::view(app, cx, first)),
        (_, Some(PanelMode::Panel)) => hears_clicks(
            vibest_feature_project::places(app, cx, first, panel_page)
                .key("main")
                .grow(1.)
                .shrink(),
        ),
        // The panel's tabs stand over the conversation then.
        (_, Some(PanelMode::Chat)) => {
            let id = store.panel().layout.tree.focused();
            let tabs = vibest_feature_project::tabs(app, cx, first, id, true, true);
            main(col().child(hears_clicks(tabs)).child(projects(cx, bar())))
        }
        // The joined item shares one room.
        _ => {
            let main = col().key("main").grow(1.0).shrink().min_w(0.0).h_full();
            main.child(projects(cx, first))
        }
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
    let panel = row()
        .pin(Some(0.0), Some(0.0), None, Some(0.0))
        .pl(PANE_FRAME)
        .child(at_once(el().key(format!("panel-of-{}", project.key)).h_full().child(
            hears_clicks(vibest_feature_project::places(app, cx, bar(), panel_page).w(wide)),
        )));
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
    page.child(sliding("panel", mode == PanelMode::Split, PANE_FRAME + wide, panel))
        .children(edge)
}

/// Tells the store whether the last click was in the panel, for the key that closes a tab.
fn hears_clicks(panel: El) -> El {
    panel.on_any_press(|app: &mut App, _: PointerButton, at: PointerEvent, _: &mut Tx| {
        // A click in a look over the panel is none in the panel.
        let is_inside =
            (0.0..at.w).contains(&at.x) && (0.0..at.h).contains(&at.y) && !vibest_feature_panes::is_looking(app);
        if app[&STORE].in_panel() != is_inside {
            app[&STORE].set_in_panel(is_inside);
        }
    })
}

/// The page under the panel's tabs.
fn panel_page(app: &App, cx: &mut Cx<App>, item: &PanelItem) -> Option<El> {
    match item.page() {
        PanelTab::Changes => Some(vibest_feature_changes::view(app, cx)),
        PanelTab::Files => Some(vibest_feature_files::view(app, cx, item)),
        PanelTab::Library => Some(vibest_feature_files::library::view(app, cx)),
        PanelTab::Prs => Some(vibest_feature_pulls::view(app, cx, item)),
        _ => vibest_feature_project::page(app, cx, item),
    }
}

/// What opens beside a page and goes again. Its room moves the page, while what is in it keeps its width, pinned to the
/// edge it shares with the page.
fn sliding(key: &'static str, is_open: bool, width: f32, contents: El) -> El {
    let contents = contents.w(width);
    let room = el()
        .key(key)
        .h_full()
        .w(if is_open { width } else { 0.0 })
        .motion_snaps();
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
fn first_bar(app: &App, cx: &Cx<App>) -> El {
    let store = &app[&STORE];
    match store.sidebar_open() || store.snapshot().problem.is_some() {
        true => bar(),
        false => bar()
            .pl(beside_lights(cx))
            .child(el().size(BUTTON_ICON_XS_SIZE, BUTTON_ICON_XS_SIZE)),
    }
}
