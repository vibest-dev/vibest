//! From the present client, apps/vibest-desktop/crates/app/src/ui/shell.rs at 1761c6f50; changed: Rune's elements. The
//! sidebar and the panel slide as the sidebar of OpenCode's desktop app does, under a button that stays in its place
//! (packages/desktop/apps/desktop/src/shell/view/{sidebar,sidebar/peek_chrome}.rs at 43d7c61db, MIT).
//!
//! The window's page: the sidebar on the left and rounded panes on the chrome beside it, which are a page of one pane, or
//! a project's conversation and its panel.
//!
//! While something slides, only the edge it shares with the page moves, and what stands at the page's other edge stays
//! where it is. So nothing here takes its new width at once: text that breaks at that width does, where it is drawn.

use rune::{Cx, Drag, El, Icon, Phase, PointerButton, PointerEvent, SystemMaterial, Transition, Tx, col, el, row};
use rune_kit::KitCx as _;
use vibest_client::store::{Page, PanelMode, STORE, Store};
use vibest_kernel::App;
use vibest_state::panel_state::{PanelItem, panel_child};
use vibest_state::panel_tabs::PanelTab;
use vibest_ui::look::FRAME_COVER;
use vibest_ui::parts::{bar, beside_lights, divider, icon_button, pane};
use vibest_ui::style::{BAR_HEIGHT, BAR_PAD, EDGE, GAP, HIT_BOX};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use super::banner;
use super::widths::{Widths, share_out};

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let window = cx.window_size().0;
    let is_open = store.sidebar_open();
    let Widths { sidebar: wide, .. } = share_out(window, (store.sidebar_width(), is_open), share(store));
    let sidebar = row()
        .pin(None, Some(0.0), Some(0.0), Some(0.0))
        .child(col().w(wide).h_full().child(vibest_feature_sidebar::view(app, cx)))
        .child(
            divider("sidebar-edge").on_drag(move |app: &mut App, drag: &mut Drag, _: &mut Tx| {
                if let Some(wanted) = dragged(drag, wide) {
                    let store = &mut app[&STORE];
                    let widths = share_out(window, (wanted, true), share(store));
                    store.set_sidebar_width(widths.sidebar);
                }
            }),
        );
    let page = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .h_full()
        .py(EDGE)
        .motion_snaps()
        .children(banner::draw(app, cx))
        .child(page(app, cx, window));
    let chrome = match cx.system_reduced_transparency() {
        true => p.chrome,
        false => p.chrome.alpha(FRAME_COVER),
    };
    let page = row()
        .w_full()
        .h_full()
        .px(EDGE)
        .fill(chrome)
        .motion(motion::PANEL)
        .child(sliding("sidebar", is_open, wide + GAP, sidebar))
        .child(page);
    // On a Mac the material takes the place of its element's fill: what covers it is the fill of an element on it.
    el().w_full()
        .h_full()
        .fill(p.chrome)
        .system_material(SystemMaterial::Sidebar)
        .child(sidebar_toggle(cx, is_open))
        .child(page)
}

/// The button beside the traffic lights that hides and shows the sidebar. The sidebar and the page pass under it.
fn sidebar_toggle(cx: &Cx<App>, is_open: bool) -> El {
    let (glyph, label) = match is_open {
        true => (&icons::PANEL_LEFT_CLOSE, "Hide sidebar"),
        false => (&icons::PANEL_LEFT_OPEN, "Show sidebar"),
    };
    toggle(cx, "toggle-sidebar", glyph, label, "sidebar.toggle").absolute(EDGE + beside_lights(cx), EDGE + BAR_PAD)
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
    let place = row().h(BAR_HEIGHT - BAR_PAD).center_y().paint_order(1);
    place.child(button.build(&cx.kit()).key(key))
}

/// The conversation's part of its room beside the panel, and its least width; None for a page of one pane.
fn share(store: &Store) -> Option<(f32, f32)> {
    let is_split = store.project().is_some() && store.panel_mode() == PanelMode::Split;
    is_split.then(|| store.main_share())
}

/// The name of a page. The projects beside each other are one, whichever of them is in use.
fn page_key(store: &Store) -> String {
    let shown = store.shown_projects();
    let first = shown.as_ref().and_then(|shown| {
        let projects = shown.panes().into_iter().map(|(project, _)| project);
        projects.min()
    });
    match first {
        Some(project) => format!("page-of-{project}"),
        None => format!("page-{:?}", store.page()),
    }
}

fn page(app: &App, cx: &mut Cx<App>, window: f32) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let mode = store.panel_mode();
    let is_full = store.project().is_some() && mode.is_full();
    let first = first_bar(app, cx);
    let first = match is_full {
        true => vibest_feature_project::tabs(app, cx, first),
        false => first,
    };
    let first = first.key("main-bar");
    let projects = |cx: &mut Cx<App>, bar: El| {
        let projects = vibest_feature_panes::view(app, cx, bar);
        col().w_full().grow(1.0).shrink().min_h(0.0).child(projects)
    };
    let main = pane(&p).key("main").grow(1.0).shrink();
    let main = match (store.page(), store.project().and(Some(mode))) {
        (Page::Attention | Page::Automation, _) => main.child(vibest_feature_hub::view(app, cx, first)),
        (Page::Settings, _) => main.child(vibest_feature_settings::view(app, cx, first)),
        (_, Some(PanelMode::Panel)) => hears_clicks(main.child(first).children(panel_page(app, cx))),
        // The panel's tabs stand over the conversation then.
        (_, Some(PanelMode::Chat)) => main.child(hears_clicks(first)).child(projects(cx, bar())),
        // Each project has a pane of its own.
        _ => {
            let main = col().key("main").grow(1.0).shrink().min_w(0.0).h_full();
            main.child(projects(cx, first))
        }
    };
    let page = row().w_full().grow(1.0).shrink().min_h(0.0).child(main);
    // Another page or project is there at once.
    let at_once = |el: El| el.mount_whole().transition(Transition::none());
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
        .child(
            divider("panel-edge").on_drag(move |app: &mut App, drag: &mut Drag, _: &mut Tx| {
                if let Some(wanted) = dragged(drag, main) {
                    let shown = share_out(window, sidebar, Some((widths.share(wanted), 0.0)));
                    app[&STORE].set_main_share(shown.share(shown.main));
                }
            }),
        )
        .child(at_once(
            el().key(format!("panel-of-{}", project.key))
                .h_full()
                .child(hears_clicks(
                    pane(&p)
                        .w(wide)
                        .child(vibest_feature_project::tabs(app, cx, bar()))
                        .children(panel_page(app, cx)),
                )),
        ));
    page.child(sliding("panel", mode == PanelMode::Split, GAP + wide, panel))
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
fn panel_page(app: &App, cx: &mut Cx<App>) -> Option<El> {
    let tab = match &app[&STORE].panel().active {
        PanelItem::Tab(tab) => *tab,
        file => panel_child(file),
    };
    match tab {
        PanelTab::Changes => Some(vibest_feature_changes::view(app, cx)),
        PanelTab::Files => Some(vibest_feature_files::view(app, cx)),
        PanelTab::Library => Some(vibest_feature_files::library::view(app, cx)),
        PanelTab::Prs => Some(vibest_feature_pulls::view(app, cx)),
        _ => vibest_feature_project::page(app, cx),
    }
}

/// What opens beside a page and goes again. Its room moves the page, while what is in it keeps its width, pinned to the
/// edge it shares with the page.
fn sliding(key: &'static str, is_open: bool, width: f32, contents: El) -> El {
    let contents = contents.w(width);
    el().key(key)
        .h_full()
        .w(if is_open { width } else { 0.0 })
        .motion_snaps()
        .clip_soft(0.0)
        .child(match is_open {
            true => contents,
            false => contents.inert().a11y_hidden(),
        })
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
        false => bar().pl(beside_lights(cx)).child(el().size(HIT_BOX, HIT_BOX)),
    }
}
