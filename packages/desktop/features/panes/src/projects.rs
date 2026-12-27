//! The projects on screen, each in a rounded pane of its own under the row of its tabs: how they stand beside and above
//! each other, which of them is in use, and what a drag of one does there.

use rune::{Cx, El, PointerButton, PointerEvent, Transition, Tx, col, el};
use rune_kit::{Kit, KitCx as _};
use vibest_client::settings::files::FILES;
use vibest_client::store::{PanelMode, STORE};
use vibest_kernel::App;
use vibest_state::groups::ProjectGroup;
use vibest_state::identity::ProjectKey;
use vibest_state::split_layout::{Side, SplitLayout};
use vibest_ui::parts::{bar, empty_state, icon_button, pane};
use vibest_ui::split::{MovedProject, divider, place, takes};
use vibest_ui::style::{BUTTON_ICON_XS_SIZE, EDGE, INLINE_GAP_TIGHT, PANE_FRAME, SIZE_BAR};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use crate::split::TERMINAL_INSET;
use crate::{PANES, is_looking, split, start, tabs, without_project};

const ROOM: &str = "projects";

fn pane_key(project: &ProjectKey) -> String {
    format!("project-pane-{project}")
}

/// How much room the panels of the project in use have, including the outer half gaps.
pub fn room(app: &App) -> Option<(f32, f32)> {
    let layout = app[&STORE].shown_projects()?;
    let (_, area) = layout
        .shown()
        .into_iter()
        .find(|(project, _)| *project == layout.focused())?;
    let (_, _, width, height) = place(area, app[&PANES].room);
    Some((width + PANE_FRAME, height + PANE_FRAME))
}

/// Every project on screen. `first` is the bar at the top on the left, which leaves room for what stands over it.
pub fn view(app: &App, cx: &mut Cx<App>, first: El) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let is_full = store.panel_mode().is_full();
    // In full screen it stands in the pane of the panel's tabs.
    let frame = |contents: El| {
        if is_full { contents } else { pane(&k, contents).w_full() }
    };
    let Some(layout) = store.shown_projects().filter(|_| store.project().is_some()) else {
        let page = col().w_full().h_full().child(first).child(without_project(store, &k));
        return frame(page);
    };
    let room = el()
        .key(ROOM)
        .w_full()
        .h_full()
        .on_layout(|app: &mut App, [_, _, width, height]| {
            if app[&PANES].room != (width, height) {
                app[&PANES].room = (width, height);
            }
        });
    let Some([width, height]) = cx.layout_size(ROOM) else {
        return room;
    };
    let can_move = layout.is_split() && layout.zoomed().is_none();
    let mut first = Some(first);
    let mut parts = vec![];
    for (project, area) in layout.shown() {
        let Some(group) = store.group_of(project) else { continue };
        let (x, y, wide, tall) = place(area, (width, height));
        let is_first = area.x == 0.0 && area.y == 0.0;
        let line = first.take_if(|_| is_first).unwrap_or_else(bar);
        let at_end = area.y == 0.0 && area.x + area.width > 0.999 && store.panel_mode() == PanelMode::Hidden;
        let whole = panels(app, cx, group, &layout, line, (wide, tall), at_end)
            .absolute(x, y)
            .size(wide, tall);
        let key = pane_key(project);
        if is_full || layout.zoomed().is_some() {
            parts.push(whole.key(key));
            continue;
        }
        let (over, onto) = (project.clone(), project.clone());
        parts.push(takes(
            app,
            whole,
            &key,
            &p,
            move |app, moved: &MovedProject, side| offered(app, &moved.0, &over, side),
            move |app, moved: &MovedProject, side, _| app[&STORE].put_project(&moved.0, &onto, side),
        ));
    }
    let dividers = can_move.then(|| layout.dividers()).into_iter().flatten();
    parts.extend(dividers.map(|each| {
        divider("project-edge", each, (width, height), |app, moved, to, along| {
            app[&STORE].arrange_projects(|layout| layout.place_divider(&moved.path, moved.after, to, along));
        })
    }));
    room.children(parts)
}

/// The project has no frame of its own. Its controls travel with the top left panel.
fn panels(
    app: &App,
    cx: &mut Cx<App>,
    group: &ProjectGroup,
    projects: &SplitLayout<ProjectKey>,
    first: El,
    room: (f32, f32),
    at_end: bool,
) -> El {
    let store = &app[&STORE];
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let single = SplitLayout::new(vibest_state::places::FIRST);
    let layout = store.terminal_layout(&group.key);
    let tree = layout.map_or(&single, |layout| &layout.tree);
    let mut first = Some(first);
    let mut parts = vec![];
    for (id, area) in tree.shown() {
        let (x, y, wide, tall) = place(area, room);
        let top = area.x == 0. && area.y == 0.;
        let mut line = first.take_if(|_| top).unwrap_or_else(bar);
        let mut ends = vec![];
        let key = layout
            .and_then(|layout| layout.places[id].current())
            .map(|tab| tab.key());
        if tree.is_split()
            && let Some(key) = &key
        {
            let (glyph, label) = if tree.zoomed().is_some() {
                (&icons::UNZOOM, "Restore this panel")
            } else {
                (&icons::ZOOM, "Maximize this panel")
            };
            let zoomed = id.to_owned();
            ends.push(
                icon_button(glyph, label, false)
                    .on_press(move |app: &mut App, tx: &mut Tx| split::zoom(app, &zoomed, tx))
                    .build(&k)
                    .key(format!("pane-zoom-{key}")),
            );
        }
        if top && projects.is_split() {
            ends.push(project_zoom(group, projects, &k));
        }
        if tree.is_split() || projects.is_split() {
            let (project, place) = (group.key.clone(), id.to_owned());
            ends.push(
                icon_button(&icons::X, "Close this panel", false)
                    .on_press(move |app: &mut App| app[&STORE].close_terminal_panel(&project, &place))
                    .build(&k)
                    .key(format!("pane-close-{}-{id}", group.key)),
            );
        }
        if at_end && area.y == 0. && area.x + area.width > 0.999 {
            line = line.pr(EDGE + BUTTON_ICON_XS_SIZE + INLINE_GAP_TIGHT);
        }
        let heading = tabs::view(app, cx, group, id, line, wide, ends);
        let size = (
            (wide - TERMINAL_INSET * 2.).max(0.),
            (tall - SIZE_BAR - TERMINAL_INSET * 2.).max(0.),
        );
        let (used, selected) = (group.key.clone(), id.to_owned());
        let body = if let Some(at) = store.start_at(&group.key, id) {
            let (used, selected) = (used.clone(), selected.clone());
            start::view(app, cx, group, at)
                .key(format!("start-page-{}", group.key))
                .on_focus_within_change(move |app: &mut App, within: bool, _: &mut Tx| {
                    if within {
                        use_panel(app, &used, &selected);
                    }
                })
        } else if let Some(key) = &key {
            split::terminal(app, cx, key, size).padding(TERMINAL_INSET)
        } else {
            empty_state(
                "No conversation is running",
                "Choose New session in the sidebar to open an agent or a terminal.",
                &p,
            )
        };
        let body = body
            .mount_whole()
            .transition(Transition::none())
            .w_full()
            .grow(1.)
            .shrink()
            .min_h(0.);
        let active = projects.focused() == &group.key && tree.focused() == id;
        let fade = app[&FILES].settings().pane_fade as f32;
        let veil = (!active && fade > 0.).then(|| {
            el().key(format!("pane-faded-{}-{id}", group.key))
                .absolute(0., 0.)
                .w_full()
                .h_full()
                .fill(p.sidebar.alpha(fade))
                .inert()
                .a11y_hidden()
                .transition(motion::fade())
        });
        let contents = col().child(heading).child(body).children(veil);
        let frame = if store.panel_mode().is_full() && !tree.is_split() {
            contents
        } else {
            pane(&k, contents)
        };
        let frame = frame.absolute(x, y).size(wide, tall).on_any_press(
            move |app: &mut App, _: PointerButton, at: PointerEvent, _: &mut Tx| {
                if (0.0..at.w).contains(&at.x) && (0.0..at.h).contains(&at.y) && !is_looking(app) {
                    use_panel(app, &used, &selected);
                }
            },
        );
        let frame = split::target(app, frame, &group.key, id, &p);
        parts.push(frame);
    }
    if tree.zoomed().is_none() {
        parts.extend(tree.dividers().into_iter().map(|each| {
            let project = group.key.clone();
            divider("pane-edge", each, room, move |app, moved, to, along| {
                app[&STORE].use_project(&project);
                app[&STORE].arrange_panes(|layout| layout.place_divider(&moved.path, moved.after, to, along));
            })
        }));
    }
    el().children(parts)
}

fn use_panel(app: &mut App, project: &ProjectKey, id: &str) {
    app[&STORE].use_project(project);
    if app[&STORE].focused_row(project) != id {
        app[&STORE].arrange_panes(|layout| layout.focus(id));
    }
}

fn project_zoom(group: &ProjectGroup, layout: &SplitLayout<ProjectKey>, k: &Kit) -> El {
    let (glyph, label) = match layout.zoomed() {
        Some(_) => (&icons::MINIMIZE, "Restore the whole project"),
        None => (&icons::MAXIMIZE, "Maximize the whole project"),
    };
    let filled = group.key.clone();
    icon_button(glyph, label, false)
        .on_press(move |app: &mut App| app[&STORE].arrange_projects(|layout| layout.toggle_zoom(&filled)))
        .build(k)
        .key(format!("project-zoom-{}", group.key))
}

/// What a drop of a project does on this side of another one, or in its middle.
fn offered(app: &App, moved: &ProjectKey, onto: &ProjectKey, side: Option<Side>) -> Option<&'static str> {
    let layout = app[&STORE].shown_projects()?;
    let is_here = layout.panes().iter().any(|(project, _)| *project == moved);
    let words = match (is_here, side) {
        (true, Some(_)) => "Move here",
        (true, None) => "Change places",
        (false, Some(_)) => "Open beside",
        (false, None) => "Open instead",
    };
    (moved != onto).then_some(words)
}
