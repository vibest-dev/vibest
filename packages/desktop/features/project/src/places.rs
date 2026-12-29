//! A project's panel: its upper pane(s) and, when a waiting question is open, the question pane below them.

use rune::{Cx, El, Key, KeyEvent, Mods, PointerButton, PointerEvent, Tx, col, el, spacer};
use rune_kit::KitCx as _;
use vibest_client::store::{Page, STORE};
use vibest_kernel::App;
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::{FIRST, Moved, PanelItem, TabDrop};
use vibest_state::panel_tabs::PanelTab;
use vibest_state::split_layout::Side;
use vibest_ui::parts::{bar, is_on_sidebar, pane};
use vibest_ui::split;
use vibest_ui::stories::Story;
use vibest_ui::style::{PANE_GAP, TAB_HEIGHT};
use vibest_ui::theme::Palette;

use crate::{change_panel, panel};

const COLUMN: &str = "panel-column";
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
    let shown = layout.tree.shown();
    let last = shown
        .iter()
        .filter(|(_, area)| area.y == 0.)
        .map(|(id, _)| *id)
        .next_back();
    let single = shown.len() == 1;
    let size = cx.layout_size(ROOM).map(|[w, h]| (w, h));
    let mut parts = Vec::new();
    let mut single_frame = None;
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
                    && !is_on_sidebar(tx)
                    && app[&STORE].panel().layout.tree.focused() != place
                {
                    change_panel(app, |panel| panel.layout.tree.focus(&place));
                }
            },
        );
        let frame = destination(app, frame, id, &p);
        if single {
            single_frame = Some(frame);
            break;
        }
        if let Some(size) = size {
            let (x, y, w, h) = split::place(area, size);
            parts.push(frame.absolute(x, y).size(w.max(0.), h.max(0.)));
        }
    }

    let upper = if let Some(frame) = single_frame {
        el().key(ROOM)
            .w_full()
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .min_h(0.0)
            .child(frame.w_full())
    } else if let Some(size) = size {
        parts.extend(layout.tree.dividers().into_iter().map(|divider| {
            split::divider("panel-divider", divider, size, |app, divider, to, room| {
                change_panel(app, |panel| {
                    panel.layout.tree.place_divider(&divider.path, divider.after, to, room)
                });
            })
        }));
        el().key(ROOM)
            .w_full()
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .min_h(0.0)
            .children(parts)
    } else {
        el().key(ROOM).w_full().grow(1.0).shrink().min_w(0.0).min_h(0.0)
    };

    let window = cx.window_size();
    let panel_h = cx
        .layout_size(COLUMN)
        .map_or((window.1 - 2.0 * PANE_GAP).max(320.0), |[_, h]| h);
    let upper_w = cx
        .layout_size(ROOM)
        .or_else(|| cx.layout_size(COLUMN))
        .map_or((window.0 * 0.5).max(320.0), |[w, _]| w);
    let question = crate::question_pane(app, cx, upper_w, panel_h);

    let column = col()
        .key(COLUMN)
        .w_full()
        .h_full()
        .min_w(0.0)
        .min_h(0.0)
        .gap(PANE_GAP)
        .on_key(|app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            if event.mods != Mods::NONE {
                return false;
            }
            match event.key {
                Key::Left => crate::step_evidence(app, -1, tx),
                Key::Right => crate::step_evidence(app, 1, tx),
                _ => false,
            }
        })
        .child(upper)
        .children(question);
    // Keep COLUMN as a child so callers (such as shell/view's `.key("main")`) never overwrite its layout key.
    col().w_full().h_full().min_w(0.0).min_h(0.0).child(column)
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
