//! The order includes every item; only the viewport builds icons, text, handlers and animation.

use super::{
    ROW, ROW_GAP, SIDEBAR, drag, name,
    projects::{open_menu, tile, toggle},
};
use rune::{Color, El, GrowthSpec, Tx, col, el, icon, row, text};
use rune_kit::Kit;
use std::rc::Rc;
use vibest_client::store::sidebar::{Row, Section, item_key, project_key};
use vibest_client::store::{Page, STORE, Store};
use vibest_kernel::App;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::machine_links::MachineLinkRow;
use vibest_state::model::{environment_place, loudest};
use vibest_state::splits::Item;
use vibest_ui::parts::{
    sidebar_group_fill, sidebar_row, sidebar_selected, sidebar_selected_ink, sidebar_sub_row, status_word,
};
use vibest_ui::split::{Moved, mark, movable};
use vibest_ui::style::{
    BORDER_LINE, INLINE_GAP, INLINE_GAP_TIGHT, OPACITY_TINT_LIGHT, RADIUS_LG, RADIUS_MD, SIDEBAR_MENU_BUTTON_PADDING,
    SIDEBAR_MENU_SUB_BUTTON_HEIGHT as SUB_ROW, SIDEBAR_MENU_SUB_BUTTON_PADDING, SIZE_ICON_SM, SIZE_TILE_SM,
    SPACING_1_5, SPACING_4, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{apps, hover, icons};

const INSET: f32 = SPACING_1_5 / 2.;
/// The least that the name of the pane in use gets on the row of several projects.
const FOCUS_ROOM: f32 = 56.;

pub(super) enum Line {
    Row(Row),
    Project(ProjectKey, Vec<Item>, bool),
    Member(Item, bool),
    Preview(Item),
    /// One pane of the joined view whose card is open.
    Pane(RowId),
    /// A row of the folded project whose card is open that stands beside rows of other projects.
    Beside(RowId),
    Machine(MachineLinkRow),
    Unread(usize, String),
}

impl Line {
    pub(super) fn id(&self) -> String {
        match self {
            Self::Row(row) => row.key(),
            Self::Project(project, ..) => project_key(project),
            Self::Member(item, _) => item_key(item),
            Self::Preview(item) => format!("preview-{}", item_key(item)),
            Self::Pane(row) | Self::Beside(row) => format!("preview-pane-{row}"),
            Self::Machine(link) => format!("machine-{}", link.environment_id),
            Self::Unread(i, _) => format!("notice-{i}"),
        }
    }
}

pub fn projects(
    app: &App,
    sections: Vec<Section>,
    links: Vec<MachineLinkRow>,
    unread: Vec<String>,
    window: (f32, f32),
    k: &Rc<Kit>,
) -> El {
    let store = &app[&STORE];
    let active = store.sidebar_item();
    let mut lines = vec![];
    for section in sections {
        lines.extend(section.mixed.into_iter().map(Line::Row));
        if !section.visible {
            continue;
        }
        if let [Row::Project(..)] = section.local.as_slice() {
            lines.extend(section.local.into_iter().map(Line::Row));
            continue;
        }
        let open = store.expanded(&section.project);
        let items = section.local.iter().map(|row| row.item().clone());
        let (shown, hidden): (Vec<_>, Vec<_>) = items.partition(|item| open || Some(item) == active.as_ref());
        let count = shown.len();
        lines.push(Line::Project(section.project, hidden, count > 0));
        lines.extend(
            shown
                .into_iter()
                .enumerate()
                .map(|(i, item)| Line::Member(item, i + 1 == count)),
        );
    }
    lines.extend(links.into_iter().map(Line::Machine));
    lines.extend(unread.into_iter().enumerate().map(|(i, line)| Line::Unread(i, line)));
    list("project-rows", lines, Some(window), k).on_fully_visible_rows(|app: &mut App, seen| {
        app[&SIDEBAR].seen = seen;
        false
    })
}

pub fn pinned(rows: Vec<Row>, window: (f32, f32), k: &Rc<Kit>) -> El {
    list(
        "pinned-rows",
        rows.into_iter().map(Line::Row).collect(),
        Some(window),
        k,
    )
}

pub fn preview(section: &Section, beside: Vec<RowId>, k: &Rc<Kit>) -> El {
    let local = section.local.iter().map(|row| Line::Preview(row.item().clone()));
    let lines = local.chain(beside.into_iter().map(Line::Beside));
    list("preview-rows", lines.collect(), None, k)
}

pub fn panes(store: &Store, item: &Item, k: &Rc<Kit>) -> El {
    list(
        "split-members",
        store.item_rows(item).into_iter().cloned().map(Line::Pane).collect(),
        None,
        k,
    )
}

pub(super) fn row_height(line: &Line) -> f32 {
    match line {
        Line::Member(..) => SUB_ROW,
        _ => ROW,
    }
}

fn row_extent(line: &Line) -> Option<f32> {
    match line {
        Line::Member(_, true) => Some(SUB_ROW + INSET + SPACING_1_5),
        Line::Member(_, false) => Some(SUB_ROW + ROW_GAP),
        Line::Pane(_) | Line::Beside(_) => None,
        _ => Some(ROW + ROW_GAP),
    }
}

/// With the size of the window its lines take what is dragged.
fn list(id: &str, lines: Vec<Line>, window: Option<(f32, f32)>, k: &Rc<Kit>) -> El {
    let k = k.clone();
    let rows = Rc::new(lines);
    let keys = rows.clone();
    let heights = rows.clone();
    col()
        .key(id)
        .w_full()
        .growth(GrowthSpec::default())
        .virtual_rows(
            rows.len(),
            ROW + ROW_GAP,
            move |_: &App, i| format!("line-{}", keys[i].id()).into(),
            move |app: &App, i| {
                let line = draw(app, &rows[i], &k).unwrap_or_else(el);
                match window {
                    Some(window) => drag::target(line, &rows, i, window),
                    None => line,
                }
            },
        )
        .virtual_row_heights(move |_: &App, i| row_extent(&heights[i]))
        .virtual_overscan(0., 0.)
        .whole_rows()
}

fn draw(app: &App, line: &Line, k: &Kit) -> Option<El> {
    let p = k.ext::<Palette>();
    let (content, grouped, first, last) = match line {
        Line::Machine(link) => {
            return Some(
                col()
                    .pb(ROW_GAP)
                    .child(super::machines::machine_row(app, link.clone(), k)),
            );
        }
        Line::Unread(_, line) => return Some(super::machines::unread_row(line.clone(), k)),
        Line::Row(Row::Project(project, item)) => {
            (header(app, project, Some(item), &[], false, k)?, false, true, false)
        }
        Line::Row(Row::Mixed(item) | Row::Item(item)) => (item_row(app, item, line, k)?, false, false, false),
        Line::Project(project, hidden, framed) => {
            (header(app, project, None, hidden, *framed, k)?, *framed, true, false)
        }
        Line::Member(item, last) => (item_row(app, item, line, k)?, true, false, *last),
        Line::Preview(item) => return Some(col().pb(ROW_GAP).child(item_row(app, item, line, k)?)),
        Line::Pane(row) | Line::Beside(row) => {
            return Some(
                col()
                    .pb(ROW_GAP)
                    .child(item_row(app, &Item::Row(row.clone()), line, k)?),
            );
        }
    };
    let mut frame = col();
    if grouped {
        let top = if first { RADIUS_LG } else { 0. };
        let bottom = if last { RADIUS_LG } else { 0. };
        let edge = if k.dark {
            p.border.alpha(OPACITY_TINT_LIGHT)
        } else {
            p.border
        };
        frame = frame
            .fill(sidebar_group_fill(k))
            .corners([top, top, bottom, bottom])
            .border_sides(
                [
                    if first { BORDER_LINE } else { 0. },
                    BORDER_LINE,
                    if last { BORDER_LINE } else { 0. },
                    BORDER_LINE,
                ],
                edge,
            );
        if !first {
            frame = frame.pl(SPACING_4).pr(INSET);
        }
        frame = frame.pb(if last { INSET } else { ROW_GAP });
    }
    let gap = if last {
        SPACING_1_5
    } else if grouped {
        0.
    } else {
        ROW_GAP
    };
    Some(col().pb(gap).child(frame.child(content)))
}

fn header(app: &App, project: &ProjectKey, alone: Option<&Item>, hidden: &[Item], framed: bool, k: &Kit) -> Option<El> {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let rows = app[&SIDEBAR].rows?;
    let project = project.clone();
    let group = store.group_of(&project)?;
    let id = project_key(&project);
    let asked = project.clone();
    let mut line = sidebar_row(k)
        .key(id.clone())
        .label(group.full_name())
        .on_secondary_press(move |app: &mut App, at, tx| open_menu(app, &asked, at, tx));
    let clicked = project.clone();
    let empty = !framed && alone.is_none() && hidden.is_empty();
    let active = store.group().is_some_and(|g| g.key == project);
    let used = store.sidebar_item();
    let without_row = empty && used.is_none();
    let is_current = match alone {
        Some(item) => used.as_ref() == Some(item) || (active && used.is_none()),
        None => active && (without_row || (!framed && store.start().is_some())),
    };
    let ink = if is_current {
        sidebar_selected_ink(k)
    } else {
        p.foreground
    };
    let front = tile(app, group, SIZE_TILE_SM);
    let icons = match alone {
        Some(item) => {
            let ring = if is_current { p.card } else { p.sidebar };
            joined(app, item, &store.item_entry(item)?.1.row, front, ring, k)?
        }
        None => front,
    };
    line = line.child(icons);
    let title = row()
        .center_y()
        .grow(1.)
        .shrink()
        .min_w(0.)
        .gap(INLINE_GAP_TIGHT)
        .child(name(&group.label, &p).color(ink))
        .children(
            group
                .machine
                .as_ref()
                .map(|machine| name(machine, &p).font(TEXT_XS).color(p.muted_foreground)),
        );
    let source = if let Some(item) = alone {
        let (_, tab) = store.item_entry(item)?;
        let row = &tab.row;
        if let Some(field) = (rows.field)(app, row, k) {
            return Some(line.child(field));
        }
        let chosen = item.clone();
        let rename = (project.clone(), row.clone());
        let label = tab.label();
        line = line
            .child(title)
            .label(format!("{} · {label}", group.full_name()))
            .children(status_word(store.item_status(item), &p))
            .on_press(move |app: &mut App| match &chosen {
                Item::Row(row) => app[&STORE].select_tab(&clicked, row),
                Item::Split { .. } => app[&STORE].show_item(chosen.clone()),
            })
            .on_double_press(move |app: &mut App, tx: &mut Tx| (rows.edit)(app, &rename.0, &rename.1, tx));
        Moved::Item(item.clone())
    } else if empty {
        line = line.child(title).on_press(move |app: &mut App| {
            if app[&STORE].group_rows(&clicked).is_empty() {
                app[&STORE].open_start(&clicked, None);
            } else {
                app[&STORE].open(Page::Project(clicked.clone()));
            }
        });
        Moved::Project(project.clone())
    } else {
        let arrow = if store.expanded(&project) {
            &icons::CHEVRON_DOWN
        } else {
            &icons::CHEVRON_RIGHT
        };
        let summary = loudest(hidden.iter().map(|item| store.item_status(item)));
        line = line
            .child(title.child(icon(arrow, SIZE_ICON_SM).color(p.dim)))
            .children(status_word(summary, &p))
            .on_press(move |app: &mut App| toggle(app, &clicked));
        Moved::Project(project.clone())
    };
    if is_current {
        line = sidebar_selected(line, k).a11y_selected(true).focus_selected(true);
    }
    let line = movable(hover::trigger(line, id.clone(), 0.4, 0.3), source, &group.label);
    Some(mark(app, line, &id, &p))
}

/// Fan the coloured backs about their bottom centres, leaving the front icon upright.
fn stack(front: El, behind: impl Iterator<Item = El>, ring: Color, k: &Kit) -> El {
    let backs: Vec<_> = behind.take(3).collect();
    let count = backs.len();
    let angles: &[(f32, f32)] = if count == 1 {
        &[(5., 11.)]
    } else {
        &[(4., 8.), (6.5, 13.), (9., 18.)]
    };
    let placed = backs.into_iter().zip(angles).rev().map(|(back, &(x, degrees))| {
        let back = if k.dark {
            back.border(BORDER_LINE, k.ext::<Palette>().accent.alpha(0.36))
        } else {
            back
        };
        back.absolute(x, 0.)
            .origin(0.5, 1.)
            .rotate(degrees.to_radians())
            .outline(1., 0., ring)
    });
    let width = SIZE_TILE_SM + count as f32 * 2.5 + INSET;
    el().size(width, SIZE_TILE_SM)
        .children(placed)
        .child(front.absolute(0., 0.).radius(SIZE_TILE_SM * 0.3).outline(1., 0., ring))
}

/// `front`, with a coloured back for each pane of a joined `item` other than the one on `used`.
fn joined(app: &App, item: &Item, used: &RowId, front: El, ring: Color, k: &Kit) -> Option<El> {
    if matches!(item, Item::Row(_)) {
        return Some(front);
    }
    let store = &app[&STORE];
    let rows = app[&SIDEBAR].rows?;
    let rest = store
        .item_rows(item)
        .into_iter()
        .filter(|other| *other != used)
        .filter_map(|other| {
            let (owner, _) = store.item_entry(&Item::Row(other.clone()))?;
            Some(apps::back(
                (rows.program)(store, store.group_of(owner)?, other),
                SIZE_TILE_SM,
            ))
        });
    Some(stack(front, rest, ring, k))
}

fn item_row(app: &App, item: &Item, kind: &Line, k: &Kit) -> Option<El> {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let rows = app[&SIDEBAR].rows?;
    let (project, tab) = store.item_entry(item)?;
    let group = store.group_of(project)?;
    let row = &tab.row;
    let program = (rows.program)(store, group, row);
    let owner = project.clone();
    let member = matches!(kind, Line::Pane(_) | Line::Beside(_));
    let preview = matches!(kind, Line::Preview(_));
    let used = store.sidebar_item();
    let selected = if member {
        used.is_some() && store.focused_row() == Some(row)
    } else {
        used.as_ref() == Some(item)
    };
    let why = store.why_still(row);
    let ink = match (k.dark, why.is_some()) {
        (true, true) => p.dim,
        (false, true) => p.muted_foreground,
        _ if selected => sidebar_selected_ink(k),
        (true, false) => p.muted_foreground,
        (false, false) => p.foreground,
    };
    let ring = if selected { p.card } else { p.sidebar };
    let (icons, title) = if matches!(kind, Line::Row(Row::Mixed(_))) {
        let projects = store.item_projects(item);
        let names = projects
            .iter()
            .map(|g| g.label.as_str())
            .collect::<Vec<_>>()
            .join(" + ");
        let front = tile(app, projects.first()?, SIZE_TILE_SM);
        let rest = projects
            .iter()
            .skip(1)
            .map(|g| vibest_ui::tile::project_back(&g.name, store.project_color(g), SIZE_TILE_SM));
        (stack(front, rest, ring, k), names)
    } else {
        let front = apps::tile(program, SIZE_TILE_SM, None, k);
        (joined(app, item, row, front, ring, k)?, tab.label().to_owned())
    };
    let mut line = if member {
        rune::row()
            .focusable(true)
            .gap(INLINE_GAP)
            .px(SIDEBAR_MENU_BUTTON_PADDING)
            .py(SPACING_1_5)
            .radius(RADIUS_MD)
            .cursor(rune::Cursor::Pointer)
            .hover_fill(p.accent)
            .press_fill(p.selected)
    } else if matches!(kind, Line::Member(..)) {
        sidebar_sub_row(k)
    } else {
        sidebar_row(k)
    }
    .key(kind.id())
    .child(icons);
    if matches!(kind, Line::Member(..)) {
        // The frame around it ends before those of the other rows; what ends the rows is on one line.
        line = line.pr(SIDEBAR_MENU_SUB_BUTTON_PADDING - INSET);
    }
    if !preview
        && !member
        && let Some(field) = (rows.field)(app, row, k)
    {
        return Some(line.child(field));
    }
    let machine = environment_place(&store.snapshot().state, tab.environment_id())
        .label
        .filter(|label| label != tab.environment_id());
    let words = if member {
        let detail = if matches!(kind, Line::Beside(_)) {
            "Side by side".to_owned()
        } else {
            let split = store.split_of(row)?;
            let project = (store.item_projects(&split.item()).len() > 1).then_some(group.label.as_str());
            project
                .into_iter()
                .chain(machine.as_deref())
                .collect::<Vec<_>>()
                .join(" · ")
        };
        col()
            .grow(1.)
            .shrink()
            .min_w(0.)
            .child(text(title.clone()).font(TEXT_SM).color(ink).wrap().max_lines(2))
            .children(
                (!detail.is_empty()).then(|| text(detail).font(TEXT_XS).color(p.muted_foreground).truncate_fade()),
            )
    } else if matches!(kind, Line::Row(Row::Mixed(_))) {
        let used = store.item_split(item)?.layout.focused();
        let (_, used) = store.displayed(used)?;
        // The pane in use is named where there is room for it. Without, its name wraps to a line that is not seen.
        rune::row()
            .grow(1.)
            .shrink()
            .min_w(0.)
            .h(TEXT_SM.line_height)
            .flex_wrap()
            .gap(INLINE_GAP)
            .clip_soft(0.)
            .child(name(&title, &p).color(ink).max_w_full())
            .child(
                name(used.label(), &p)
                    .color(p.muted_foreground)
                    .flex_basis(FOCUS_ROOM)
                    .grow(1.),
            )
    } else {
        name(&title, &p).color(ink).grow(1.)
    };
    let chosen = item.clone();
    let asked = item.clone();
    let clicked = project.clone();
    let mut description = if matches!(item, Item::Row(_)) && row.address().is_none() {
        format!("{} · {title}", program.name)
    } else {
        title.clone()
    };
    if let Some(machine) = machine {
        description.push_str(" on ");
        description.push_str(&machine);
    }
    if let Some(why) = why {
        description.push_str(": ");
        description.push_str(&why);
    }
    line = line
        .label(description.as_str())
        .a11y_selected(selected)
        .focus_selected(selected)
        .child(words)
        .children(status_word(store.item_status(item), &p))
        .on_press(move |app: &mut App, tx: &mut Tx| {
            hover::press(app, tx);
            match &chosen {
                Item::Row(row) if member => app[&STORE].focus_row(row),
                Item::Row(row) => app[&STORE].select_tab(&clicked, row),
                Item::Split { .. } => app[&STORE].show_item(chosen.clone()),
            }
        })
        .on_secondary_press(move |app: &mut App, at, tx| (rows.open)(app, &owner, &asked, at, tx));
    if selected {
        line = if member {
            line.fill(p.selected).hover_fill(p.selected)
        } else {
            sidebar_selected(line, k)
        };
    }
    if member || preview {
        return Some(line);
    }
    line = hover::trigger(line, item_key(item), 0.4, 0.3);
    if !matches!(kind, Line::Row(Row::Mixed(_))) {
        let renamed = (project.clone(), row.clone());
        line = line.on_double_press(move |app: &mut App, tx: &mut Tx| (rows.edit)(app, &renamed.0, &renamed.1, tx));
    }
    let line = movable(line, Moved::Item(item.clone()), &title);
    Some(mark(app, line, &item_key(item), &p))
}
