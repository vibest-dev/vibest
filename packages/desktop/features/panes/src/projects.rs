//! One pass over the visible leaves, even when several belong to the same project.

use rune::{Cx, El, PointerButton, PointerEvent, Tx, col, el};
use rune_kit::KitCx as _;
use vibest_client::settings::files::FILES;
use vibest_client::store::{PanelMode, STORE};
use vibest_kernel::App;
use vibest_state::identity::RowId;
use vibest_state::split_layout::Area;
use vibest_ui::look::quiet_ground;
use vibest_ui::parts::{Bar, empty_state, icon_button, pane};
use vibest_ui::split::{divider, place};
use vibest_ui::style::{BUTTON_ICON_SM_SIZE, EDGE, INLINE_GAP_TIGHT, SIZE_BAR};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, motion};

use crate::split::TERMINAL_INSET;
use crate::{PANES, is_looking, split, start, tabs, without_project};

const ROOM: &str = "projects";

pub fn view(app: &App, cx: &mut Cx<App>, first: Bar) -> El {
    let store = &app[&STORE];
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let is_full = store.panel_mode().is_full();
    let Some(current) = store.group().filter(|_| store.project().is_some()) else {
        let page = col()
            .w_full()
            .h_full()
            .child(first.into_el().key("main-bar"))
            .child(without_project(store, &k));
        return if is_full { page } else { pane(&k, page).w_full() };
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
    let layout = store.shown_layout();
    let split = layout.as_ref().is_some_and(|tree| tree.is_split());
    let zoomed = layout.as_ref().is_some_and(|tree| tree.zoomed().is_some());
    let panes = match &layout {
        Some(tree) => tree.shown().into_iter().map(|(row, area)| (Some(row), area)).collect(),
        None => vec![(None, Area::TAB)],
    };
    let mut first = Some(first);
    let mut parts = vec![];
    let mut ordinals = std::collections::HashMap::new();
    for (leaf, area) in panes {
        let shown = leaf.and_then(|row| store.displayed(row));
        let group = shown.and_then(|(owner, _)| store.group_of(owner)).unwrap_or(current);
        let ordinal = ordinals.entry(&group.key).or_insert(0usize);
        let id = *ordinal;
        *ordinal += 1;
        let key = shown.map(|(_, entry)| entry.key());
        let (x, y, wide, tall) = place(area, (width, height));
        let top = area.x == 0. && area.y == 0.;
        let mut line = first.take_if(|_| top).unwrap_or_else(Bar::pane);
        let mut ends = vec![];
        if split
            && let Some(row) = leaf
            && let Some(key) = &key
        {
            let (glyph, label) = if zoomed {
                (&icons::UNZOOM, "Restore this panel")
            } else {
                (&icons::ZOOM, "Maximize this panel")
            };
            let zoomed = row.clone();
            ends.push(
                icon_button(glyph, label, false)
                    .on_press(move |app: &mut App, tx: &mut Tx| split::zoom(app, &zoomed, tx))
                    .build(&k)
                    .key(format!("pane-zoom-{key}")),
            );
        }
        if split && let Some(place) = leaf.cloned() {
            ends.push(
                icon_button(&icons::X, "Close this panel", false)
                    .on_press(move |app: &mut App| app[&STORE].detach(&place))
                    .build(&k)
                    .key(format!("pane-close-{}-{id}", group.key)),
            );
        }
        if store.panel_mode() == PanelMode::Hidden && area.y == 0. && area.x + area.width > 0.999 {
            line = line.pr(EDGE + BUTTON_ICON_SM_SIZE + INLINE_GAP_TIGHT);
        }
        let heading =
            tabs::view(app, cx, group, leaf, line, wide, ends).key(format!("panel-header-{}-{id}", group.key));
        let size = (
            (wide - TERMINAL_INSET * 2.).max(0.),
            (tall - SIZE_BAR - TERMINAL_INSET).max(0.),
        );
        let selected = leaf.cloned();
        let body = if let Some(at) = store.start_at(&group.key, leaf) {
            let selected = selected.clone();
            start::view(app, cx, group, at)
                .key(format!("start-page-{}", group.key))
                .on_focus_within_change(move |app: &mut App, within: bool, _: &mut Tx| {
                    if within {
                        use_panel(app, selected.as_ref());
                    }
                })
        } else if let Some(key) = &key {
            split::terminal(app, cx, key, size)
                .px(TERMINAL_INSET)
                .pb(TERMINAL_INSET)
        } else {
            empty_state(
                "No conversation is running",
                "Point at the project in the sidebar, then choose Agent or Terminal.",
                &p,
            )
        };
        let body = motion::at_once(body).w_full().grow(1.).shrink().min_h(0.);
        let active = leaf == store.focused_row();
        let fade = app[&FILES].settings().pane_fade as f32;
        let veil = (!active && fade > 0.).then(|| {
            el().key(format!("pane-faded-{}-{id}", group.key))
                .absolute(0., 0.)
                .w_full()
                .h_full()
                .fill(quiet_ground(k.dark, &p).alpha(fade))
                .inert()
                .a11y_hidden()
                .transition(motion::fade())
        });
        let contents = col().child(heading).child(body).children(veil);
        // A terminal stays solid, whatever the pane it is in lets through.
        let contents = match key.as_ref().is_some_and(|key| !store.is_chat(key)) {
            true => contents.fill(p.background),
            false => contents,
        };
        let frame = if is_full { contents } else { pane(&k, contents) };
        let name = format!("terminal-panel-{}-{id}", group.key);
        let hit = name.clone();
        let frame = frame.absolute(x, y).size(wide, tall).on_any_press(
            move |app: &mut App, _: PointerButton, _: PointerEvent, tx: &mut Tx| {
                if tx.is_hovered(&hit) && !is_looking(app) {
                    use_panel(app, selected.as_ref());
                }
            },
        );
        let frame = frame.key(name);
        let frame = if !is_full && !zoomed {
            split::target(frame, leaf, cx.window_size())
        } else {
            frame
        };
        parts.push(frame);
    }
    if !zoomed && let Some(tree) = layout {
        parts.extend(tree.dividers().into_iter().map(|each| {
            divider("pane-edge", each, (width, height), |app, moved, to, along| {
                app[&STORE].arrange_panes(|layout| layout.place_divider(&moved.path, moved.after, to, along));
            })
        }));
    }
    // The gap between two panes is not outside the middle.
    room.children(parts)
        .on_payload_drop_as(|_: &mut App, _: &vibest_ui::split::Moved, _, _| {})
}

fn use_panel(app: &mut App, row: Option<&RowId>) {
    if let Some(row) = row
        && app[&STORE].focused_row() != Some(row)
    {
        app[&STORE].focus_row(row);
    }
}
