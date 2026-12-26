//! The projects on screen, each in a rounded pane of its own under the row of its tabs: how they stand beside and above
//! each other, which of them is in use, and what a drag of one does there.

use rune::{Cursor, Cx, El, PayloadHover, PointerButton, PointerEvent, Transition, Tx, col, el, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_client::store::{PanelMode, STORE};
use vibest_kernel::App;
use vibest_state::groups::ProjectGroup;
use vibest_state::split_layout::{Area, Side, SplitLayout};
use vibest_ui::icons;
use vibest_ui::parts::{bar, empty_state, icon_button, pane};
use vibest_ui::split::{MovedProject, divider, movable, place, takes};
use vibest_ui::style::{
    BAR_HEIGHT, BODY, CHROME_ICON, CONTROL_INSET_X, EDGE, GAP, HIT_BOX, INLINE_GAP, INLINE_GAP_TIGHT, META_MEDIUM,
    RADIUS_SMALL, ROW_HEIGHT,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;

use crate::tabs::SHORT_BAR;
use crate::{PANES, is_looking, split, start, tabs, without_project};

const ROOM: &str = "projects";
/// The longest name in the bar of a project.
const NAME_WIDTH: f32 = 180.0;

pub fn pane_key(project: &str) -> String {
    format!("project-pane-{project}")
}

/// The place of a project in the room of all, which reaches half a gap further at each side.
fn place_in((width, height): (f32, f32), area: Area) -> (f32, f32, f32, f32) {
    place(area, (width + GAP, height + GAP))
}

/// How much room the panels of the project in use have, including the outer half gaps.
pub fn room(app: &App) -> Option<(f32, f32)> {
    let layout = app[&STORE].shown_projects()?;
    let (_, area) = layout
        .shown()
        .into_iter()
        .find(|(project, _)| *project == layout.focused())?;
    let (_, _, width, height) = place_in(app[&PANES].room, area);
    Some((width + GAP, height + GAP))
}

/// Every project on screen. `first` is the bar at the top on the left, which leaves room for what stands over it.
pub fn view(app: &App, cx: &mut Cx<App>, first: El) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let is_full = store.panel_mode().is_full();
    // In full screen it stands in the pane of the panel's tabs.
    let frame = |contents: El| {
        if is_full {
            contents
        } else {
            pane(&p).w_full().child(contents)
        }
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
        let (x, y, wide, tall) = place_in((width, height), area);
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
        let (over, onto) = (project.to_string(), project.to_string());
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
        let room = (width + GAP, height + GAP);
        divider("project-edge", each, room, |app, moved, to, along| {
            app[&STORE].arrange_projects(|layout| layout.place_divider(&moved.path, moved.after, to, along));
        })
    }));
    // They reach half a gap over its edges, where nothing is to be seen of them.
    let parts = el()
        .absolute(-GAP / 2.0, -GAP / 2.0)
        .size(width + GAP, height + GAP)
        .children(parts);
    room.clip_soft(0.0).child(parts)
}

/// The project has no frame of its own. Its name travels with the top left panel.
fn panels(
    app: &App,
    cx: &mut Cx<App>,
    group: &ProjectGroup,
    projects: &SplitLayout,
    first: El,
    (w, h): (f32, f32),
    at_end: bool,
) -> El {
    let store = &app[&STORE];
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let room = (w + GAP, h + GAP);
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
        if top {
            line = line.child(name(app, group, projects, wide >= SHORT_BAR, &k));
        }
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
            ends.extend(buttons(group, projects, &k));
        }
        if at_end && area.y == 0. && area.x + area.width > 0.999 {
            ends.push(el().size(HIT_BOX, HIT_BOX));
        }
        let heading = tabs::view(app, cx, group, id, line, wide, ends);
        let size = ((wide - EDGE * 2.).max(0.), (tall - BAR_HEIGHT - EDGE * 2.).max(0.));
        let body = if let Some(at) = store.start_in(&group.key).filter(|_| tree.focused() == id) {
            start::view(app, cx, group, at)
        } else if let Some(key) = &key {
            let active = projects.focused() == group.key && tree.focused() == id;
            split::terminal(app, cx, key, size, active).padding(EDGE)
        } else {
            empty_state(
                "No conversation is running",
                "The plus button above opens an agent or a terminal.",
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
        let (used, selected) = (group.key.clone(), id.to_owned());
        let frame = if store.panel_mode().is_full() && !tree.is_split() {
            col()
        } else {
            pane(&p)
        };
        let frame = frame
            .absolute(x, y)
            .size(wide, tall)
            .on_any_press(move |app: &mut App, _: PointerButton, at: PointerEvent, _: &mut Tx| {
                if (0.0..at.w).contains(&at.x) && (0.0..at.h).contains(&at.y) && !is_looking(app) {
                    app[&STORE].use_project(&used);
                    if app[&STORE].focused_row(&used) != selected {
                        app[&STORE].arrange_panes(|layout| layout.focus(&selected));
                    }
                }
            })
            .child(heading)
            .child(body);
        let frame = match key {
            Some(key) => split::target(app, frame, &group.key, id, &key, &p),
            None => frame,
        };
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
    let panels = el().absolute(-GAP / 2., -GAP / 2.).size(room.0, room.1).children(parts);
    let project = group.key.clone();
    let hint = app[&PANES]
        .refused
        .as_ref()
        .filter(|(over, _, _)| *over == project)
        .map(|(_, x, y)| {
            row()
                .key("cannot-drop")
                .absolute((x - 48.).clamp(0., (w - 120.).max(0.)), (y - 40.).max(0.))
                .h(ROW_HEIGHT)
                .px(CONTROL_INSET_X)
                .center_y()
                .radius(RADIUS_SMALL)
                .fill(p.solid)
                .child(text("Can't drop here").font(META_MEDIUM).color(p.solid_foreground))
        });
    let over = project.clone();
    let panels = panels
        .accepts_payload(move |_: &App, payload| {
            payload
                .downcast_ref::<split::Moved>()
                .is_some_and(|moved| moved.project != project)
        })
        .on_payload_hover(move |app: &mut App, hover: &PayloadHover, tx: &mut Tx| {
            let at = hover.point();
            tx.set_cursor(at.map(|_| Cursor::NotAllowed));
            app[&PANES].refused = at.map(|at| (over.clone(), at.x, at.y));
        })
        .on_payload_drop_as(|_: &mut App, _: &split::Moved, _, _| {});
    el().child(panels).children(hint)
}

/// The project over its tabs, by which it is moved.
fn name(app: &App, group: &ProjectGroup, layout: &SplitLayout, in_words: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let is_used = layout.focused() == group.key;
    let tone = if is_used { p.foreground } else { p.muted };
    let tile = project_tile(
        app,
        &group.name,
        store.project_color(group),
        store.favicon(group),
        CHROME_ICON,
    );
    let name = row()
        .key(format!("project-name-{}", group.key))
        .label(group.full_name())
        .shrink()
        .min_w(CHROME_ICON)
        .max_w(NAME_WIDTH)
        .h(HIT_BOX)
        .px(INLINE_GAP_TIGHT)
        .gap(INLINE_GAP)
        .center_y()
        .child(tile)
        .children(in_words.then(|| {
            text(group.label.as_str())
                .font(BODY)
                .color(tone)
                .truncate()
                .shrink()
                .min_w(0.0)
        }));
    match layout.zoomed() {
        Some(_) => name,
        None => {
            let name = name.cursor(Cursor::Grab).help("Drag to move this project");
            movable(name, MovedProject(group.key.clone()), &group.label)
        }
    }
}

/// What can be done with a project beside others.
fn buttons(group: &ProjectGroup, layout: &SplitLayout, k: &Kit) -> [El; 2] {
    let (glyph, label) = match layout.zoomed() {
        Some(_) => (&icons::MINIMIZE, "Restore the whole project"),
        None => (&icons::MAXIMIZE, "Maximize the whole project"),
    };
    let (filled, left) = (group.key.clone(), group.key.clone());
    let fills = icon_button(glyph, label, false).on_press(move |app: &mut App| {
        app[&STORE].arrange_projects(|layout| layout.toggle_zoom(&filled));
    });
    let leaves = icon_button(&icons::X, "Take out of this view", false)
        .on_press(move |app: &mut App| app[&STORE].take_out_project(&left));
    [
        fills.build(k).key(format!("project-zoom-{}", group.key)),
        leaves.build(k).key(format!("project-out-{}", group.key)),
    ]
}

/// What a drop of a project does on this side of another one, or in its middle.
fn offered(app: &App, moved: &str, onto: &str, side: Option<Side>) -> Option<&'static str> {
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
