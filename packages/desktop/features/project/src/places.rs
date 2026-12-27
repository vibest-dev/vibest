//! A project's panel. The window supplies its first bar and dispatches the selected pages.

use rune::{Cx, El, PointerButton, PointerEvent, Tx, col, el, spacer};
use rune_kit::KitCx as _;
use vibest_client::store::{Page, STORE};
use vibest_kernel::App;
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::{FIRST, Moved, PanelItem, TabDrop};
use vibest_state::panel_tabs::PanelTab;
use vibest_state::split_layout::Side;
use vibest_ui::parts::{DRAWER, bar, pane};
use vibest_ui::split;
use vibest_ui::stories::Story;
use vibest_ui::style::TAB_HEIGHT;
use vibest_ui::theme::Palette;

use crate::{change_panel, panel};

const ROOM: &str = "panel-places";

pub const SPLIT_CONTENT: Story = ("split-content", |app| {
    let store = &mut app[&STORE];
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    store.set_main_share(0.36);
    store.update_panel(&ProjectKey::repository("h/cards"), |panel| {
        panel
            .layout
            .move_tab(&PanelItem::Tab(PanelTab::Issues), FIRST, TabDrop::Edge(Side::Down));
        panel.open_item(PanelItem::Tab(PanelTab::Agents), true);
    });
});

pub fn view(app: &App, cx: &mut Cx<App>, first_bar: El, page: fn(&App, &mut Cx<App>, &PanelItem) -> Option<El>) -> El {
    let layout = &app[&STORE].panel().layout;
    let kit = cx.kit();
    let p = kit.ext::<Palette>();
    let mut first_bar = Some(first_bar);
    let room = el().h_full().min_w(0.).key(ROOM);
    let shown = layout.tree.shown();
    let last = shown
        .iter()
        .filter(|(_, area)| area.y == 0.)
        .map(|(id, _)| *id)
        .next_back();
    let single = shown.len() == 1;
    let size = cx.layout_size(ROOM).map(|[w, h]| (w, h));
    let mut parts = Vec::new();
    for (id, area) in shown {
        let first = first_bar.is_some();
        let heading = panel::tabs(
            app,
            cx,
            first_bar.take().unwrap_or_else(bar),
            id,
            first,
            Some(id) == last,
        );
        let active = layout.places[id].active();
        let place = id.to_owned();
        let body = page(app, cx, active).map(|page| {
            let project = app[&STORE]
                .group()
                .map(|group| group.key.to_string())
                .unwrap_or_default();
            col()
                .key(format!("content-{project}"))
                .w_full()
                .grow(1.)
                .shrink()
                .min_h(0.)
                .child(page)
        });
        let frame = pane(&kit, col().child(heading).children(body)).on_any_press(
            move |app: &mut App, _: PointerButton, at: PointerEvent, tx: &mut Tx| {
                if (0.0..at.w).contains(&at.x)
                    && (0.0..at.h).contains(&at.y)
                    && !tx.is_hovered(DRAWER)
                    && app[&STORE].panel().layout.tree.focused() != place
                {
                    change_panel(app, |panel| panel.layout.tree.focus(&place));
                }
            },
        );
        let frame = destination(app, frame, id, &p);
        if single {
            return frame;
        }
        if let Some(size) = size {
            let (x, y, w, h) = split::place(area, size);
            parts.push(frame.absolute(x, y).size(w.max(0.), h.max(0.)));
        }
    }
    let Some(size) = size else { return room };
    parts.extend(layout.tree.dividers().into_iter().map(|divider| {
        split::divider("panel-divider", divider, size, |app, divider, to, room| {
            change_panel(app, |panel| {
                panel.layout.tree.place_divider(&divider.path, divider.after, to, room)
            });
        })
    }));
    room.children(parts)
}

fn destination(app: &App, frame: El, id: &str, p: &Palette) -> El {
    let (over, target) = (id.to_owned(), id.to_owned());
    split::takes(
        app,
        frame,
        &format!("panel-place-{id}"),
        p,
        move |app, moved: &Moved, at| {
            let side = Side::at((at.x, at.y), (at.w, at.h));
            if !app[&STORE].panel().layout.accepts(moved, &over, side) {
                return None;
            }
            Some(split::Offer {
                side,
                landing: None,
                words: match (moved, side) {
                    (Moved::Place(_), None) => "Swap",
                    (Moved::Tab(_), None) => "Move tab here",
                    (_, Some(_)) => "Split",
                }
                .into(),
            })
        },
        move |app, moved, side, _| change_panel(app, |panel| panel.layout.drop_on(moved, &target, side)),
    )
}

pub fn grip(id: &str, enabled: bool, width: f32) -> El {
    let grip = spacer().key(format!("panel-grip-{id}")).h(TAB_HEIGHT);
    if enabled {
        split::movable(
            grip.min_w(width).label("Move pane"),
            Moved::Place(id.into()),
            "Move pane",
        )
    } else {
        grip
    }
}
