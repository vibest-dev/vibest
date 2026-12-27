//! The order includes every item; only the viewport builds icons, text, handlers and animation.

use super::{
    ROW, ROW_GAP, SIDE, SIDEBAR, name, pins,
    projects::{open_menu, row_key, tile, toggle},
};
use rune::{Color, El, GrowthSpec, Tx, col, el, icon, row, text};
use rune_kit::Kit;
use std::rc::Rc;
use vibest_client::store::sidebar::Section;
use vibest_client::store::{Page, STORE, Store};
use vibest_kernel::App;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::machine_links::MachineLinkRow;
use vibest_state::model::{AgentStatus, environment_down, environment_place, loudest, shown_status};
use vibest_state::splits::Item;
use vibest_ui::parts::{sidebar_row, sidebar_selected, status_word};
use vibest_ui::split::{Moved, between, movable};
use vibest_ui::style::{
    BORDER_LINE, INLINE_GAP, INLINE_GAP_TIGHT, OPACITY_TINT_LIGHT, RADIUS_LG, RADIUS_MD, SIDEBAR_MENU_BUTTON_PADDING,
    SIZE_ICON_SM, SIZE_TILE_SM, SPACING_1_5, SPACING_4, TEXT_SM, TEXT_SM_SEMIBOLD, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{apps, hover, icons};

const INSET: f32 = SPACING_1_5 / 2.;

pub fn key(item: &Item) -> String {
    match item {
        Item::Row(row) => format!("session-row-{row}"),
        Item::Split { split_id } => format!("split-row-{split_id}"),
    }
}

pub fn selected(store: &Store) -> Option<String> {
    if let Some(item) = store.sidebar_item() {
        if let Item::Row(row) = &item
            && let Some((project, _)) = store.item_entry(&item)
            && matches!(store.group_rows(project).as_slice(),[one] if one.row==*row)
        {
            return Some(row_key(project));
        }
        return Some(key(&item));
    }
    store.group().map(|g| row_key(&g.key))
}

enum Line {
    Project(Section, bool),
    Mixed(Item),
    Pinned(Item),
    Member(Item, bool),
    Preview(Item),
    Pane(RowId),
    Machine(MachineLinkRow),
    Unread(usize, String),
    Related,
    New(ProjectKey),
}

impl Line {
    fn id(&self) -> String {
        match self {
            Self::Project(section, _) => row_key(&section.project),
            Self::Mixed(item) | Self::Pinned(item) | Self::Member(item, _) => key(item),
            Self::Preview(item) => format!("preview-{}", key(item)),
            Self::Pane(row) => format!("preview-pane-{row}"),
            Self::Machine(link) => format!("machine-{}", link.environment_id),
            Self::Unread(i, _) => format!("notice-{i}"),
            Self::Related => "related".into(),
            Self::New(project) => format!("new-{project}"),
        }
    }
}

pub fn projects(app: &App, links: Vec<MachineLinkRow>, unread: Vec<String>, k: &Rc<Kit>) -> El {
    let store = &app[&STORE];
    let active = store.sidebar_item();
    let mut lines = vec![];
    for mut section in store.sidebar_rows() {
        lines.extend(section.mixed.drain(..).map(Line::Mixed));
        if !section.visible {
            continue;
        }
        let mut shown = vec![];
        if !section.single {
            let open = store.expanded(&section.project);
            section.local.retain(|item| {
                if open || Some(item) == active.as_ref() {
                    shown.push(item.clone());
                    false
                } else {
                    true
                }
            });
        }
        let count = shown.len();
        lines.push(Line::Project(section, count > 0));
        lines.extend(
            shown
                .into_iter()
                .enumerate()
                .map(|(i, item)| Line::Member(item, i + 1 == count)),
        );
    }
    lines.extend(links.into_iter().map(Line::Machine));
    lines.extend(unread.into_iter().enumerate().map(|(i, line)| Line::Unread(i, line)));
    list("project-rows", lines, k)
}

pub fn pinned(store: &Store, items: Vec<Item>, k: &Rc<Kit>) -> El {
    let mut sections = store.sidebar_rows();
    let lines = items.into_iter().map(|item| {
        let alone = sections
            .iter()
            .position(|section| section.single && section.local.contains(&item));
        match alone {
            Some(at) => Line::Project(sections.swap_remove(at), false),
            None if store.item_projects(&item).len() > 1 => Line::Mixed(item),
            None => Line::Pinned(item),
        }
    });
    list("pinned-rows", lines.collect(), k)
}

pub fn preview(section: &Section, related: Vec<Item>, k: &Rc<Kit>) -> El {
    let mut lines: Vec<_> = section.local.iter().cloned().map(Line::Preview).collect();
    if !related.is_empty() {
        lines.push(Line::Related);
        lines.extend(related.into_iter().map(Line::Preview));
    }
    lines.push(Line::New(section.project.clone()));
    list("preview-rows", lines, k)
}

pub fn panes(store: &Store, item: &Item, k: &Rc<Kit>) -> El {
    list(
        "split-members",
        store.item_rows(item).into_iter().cloned().map(Line::Pane).collect(),
        k,
    )
}

fn list(id: &str, lines: Vec<Line>, k: &Rc<Kit>) -> El {
    let k = k.clone();
    let rows = Rc::new(lines);
    let keys = rows.clone();
    col()
        .key(id)
        .w_full()
        .growth(GrowthSpec::default())
        .virtual_rows(
            rows.len(),
            ROW + ROW_GAP,
            move |_: &App, i| format!("line-{}", keys[i].id()).into(),
            move |app: &App, i| draw(app, &rows[i], &k).unwrap_or_else(el),
        )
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
        Line::Related => return Some(name("Side by side", &p).font(TEXT_XS)),
        Line::New(project) => {
            return Some(
                row()
                    .center_y()
                    .child((app[&SIDEBAR].rows?.add)(app, project, true, k))
                    .child(name("New session", &p)),
            );
        }
        Line::Project(section, framed) => (header(app, section, *framed, k)?, *framed, true, false),
        Line::Mixed(item) | Line::Pinned(item) => (item_row(app, item, line, k)?, false, false, false),
        Line::Member(item, last) => (item_row(app, item, line, k)?, true, false, *last),
        Line::Preview(item) => return Some(col().pb(ROW_GAP).child(item_row(app, item, line, k)?)),
        Line::Pane(row) => {
            return Some(
                col()
                    .pb(ROW_GAP)
                    .child(item_row(app, &Item::Row(row.clone()), line, k)?),
            );
        }
    };
    let mut frame = col().mx(SIDE);
    if grouped {
        let top = if first { RADIUS_LG } else { 0. };
        let bottom = if last { RADIUS_LG } else { 0. };
        frame = frame.corners([top, top, bottom, bottom]).fill(p.accent).border_sides(
            [
                if first { BORDER_LINE } else { 0. },
                BORDER_LINE,
                if last { BORDER_LINE } else { 0. },
                BORDER_LINE,
            ],
            p.border.alpha(OPACITY_TINT_LIGHT),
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

fn header(app: &App, section: &Section, framed: bool, k: &Kit) -> Option<El> {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let rows = app[&SIDEBAR].rows?;
    let project = section.project.clone();
    let group = store.group_of(&project)?;
    let id = row_key(&project);
    let asked = project.clone();
    let mut line = sidebar_row(&p)
        .key(id.clone())
        .hover_group()
        .label(group.full_name())
        .child(tile(app, group, SIZE_TILE_SM))
        .on_secondary_press(move |app: &mut App, at, tx| open_menu(app, &asked, at, tx));
    let clicked = project.clone();
    let empty = !framed && section.local.is_empty();
    let active = store.group().is_some_and(|g| g.key == project);
    let held = app[&SIDEBAR].menu.as_ref().is_some_and(|open| open.project == project) || hover::open(app) == Some(&id);
    let add = (rows.add)(app, &project, empty || held, k);
    let source = if let [item @ Item::Row(row)] = section.local.as_slice()
        && section.single
    {
        if let Some(field) = (rows.field)(app, row, k) {
            return Some(line.child(field));
        }
        let chosen = row.clone();
        let rename = (project.clone(), row.clone());
        let label = store.item_entry(item)?.1.label();
        line = line
            .child(name(&group.label, &p).grow(1.))
            .label(format!("{} · {label}", group.label))
            .child(add)
            .children(status_word(status(store, item), &p))
            .on_press(move |app: &mut App| app[&STORE].select_tab(&clicked, &chosen))
            .on_double_press(move |app: &mut App, tx: &mut Tx| (rows.edit)(app, &rename.0, &rename.1, tx));
        Moved::Item(item.clone())
    } else if empty {
        line = line
            .child(name(&group.label, &p).grow(1.))
            .child(add)
            .on_press(move |app: &mut App| {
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
        let title = row()
            .center_y()
            .grow(1.)
            .shrink()
            .min_w(0.)
            .gap(INLINE_GAP_TIGHT)
            .child(name(&group.label, &p).font(TEXT_SM_SEMIBOLD))
            .children(
                group
                    .machine
                    .as_ref()
                    .map(|machine| name(machine, &p).font(TEXT_XS).color(p.dim)),
            )
            .child(icon(arrow, SIZE_ICON_SM).color(p.dim));
        let summary = loudest(section.local.iter().map(|item| status(store, item)));
        line = line
            .child(title)
            .child(add)
            .children(status_word(summary, &p))
            .on_press(move |app: &mut App| toggle(app, &clicked));
        Moved::Project(project.clone())
    };
    let without_row = empty && store.sidebar_item().is_none();
    if active && (section.single || without_row || (!framed && store.start().is_some())) {
        line = sidebar_selected(line, k).a11y_selected(true).focus_selected(true);
    }
    let line = movable(hover::trigger(line, id.clone(), 0.4, 0.3), source, &group.label);
    if let [item] = section.local.as_slice()
        && store.is_pinned(item)
    {
        return Some(pins::sortable(app, line, id, item, &p));
    }
    let accepts = project.clone();
    Some(between(
        app,
        line,
        id,
        &p,
        move |_, moved: &Moved| matches!(moved,Moved::Project(key) if *key!=accepts),
        move |app, moved, after| {
            if let Moved::Project(key) = moved {
                app[&STORE].place_group(key, &project, after)
            }
        },
    ))
}

fn status(store: &Store, item: &Item) -> AgentStatus {
    let state = &store.snapshot().state;
    let members = store.item_rows(item);
    let children = state
        .sessions
        .iter()
        .filter(|s| s.started_by().is_some())
        .filter(|s| state.root_of(s).is_some_and(|root| members.contains(&&root.key())))
        .map(shown_status);
    loudest(members.iter().filter_map(|key| store.status_of(key)).chain(children))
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

fn item_row(app: &App, item: &Item, kind: &Line, k: &Kit) -> Option<El> {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let rows = app[&SIDEBAR].rows?;
    let (project, tab) = store.item_entry(item)?;
    let group = store.group_of(project)?;
    let row = &tab.row;
    let program = (rows.program)(store, group, row);
    let owner = project.clone();
    let state = &store.snapshot().state;
    let member = matches!(kind, Line::Pane(_));
    let preview = matches!(kind, Line::Preview(_));
    let selected = if member {
        store.split_of(row)?.layout.focused() == row
    } else {
        store.sidebar_item().as_ref() == Some(item)
    };
    let down = environment_down(state, tab.environment_id()).is_some();
    let ink = if down || store.has_ended(row) {
        p.dim
    } else if selected {
        p.foreground
    } else {
        p.muted_foreground
    };
    let ring = if selected { p.card } else { p.sidebar };
    let (icons, title) = if matches!(kind, Line::Mixed(_)) {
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
        let icons = if matches!(item, Item::Row(_)) {
            front
        } else {
            let panes = store.item_rows(item);
            let rest = panes.into_iter().filter(|other| *other != row).filter_map(|other| {
                let (owner, _) = store.item_entry(&Item::Row(other.clone()))?;
                Some(apps::back(
                    (rows.program)(store, store.group_of(owner)?, other),
                    SIZE_TILE_SM,
                ))
            });
            stack(front, rest, ring, k)
        };
        (icons, tab.label().to_owned())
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
    } else {
        sidebar_row(&p)
    }
    .key(kind.id())
    .child(icons);
    if !preview
        && !member
        && let Some(field) = (rows.field)(app, row, k)
    {
        return Some(line.child(field));
    }
    let machine = environment_place(state, tab.environment_id())
        .label
        .filter(|label| label != tab.environment_id());
    let words = if member {
        let split = store.split_of(row)?;
        let project = (store.item_projects(&split.item()).len() > 1).then_some(group.label.as_str());
        let other = machine
            .as_deref()
            .filter(|_| tab.environment_id() != split.anchor.environment_id());
        let detail = project.into_iter().chain(other).collect::<Vec<_>>().join(" · ");
        col()
            .grow(1.)
            .shrink()
            .min_w(0.)
            .child(text(title.clone()).font(TEXT_SM).color(ink).wrap().max_lines(2))
            .children(
                (!detail.is_empty()).then(|| text(detail).font(TEXT_XS).color(p.muted_foreground).truncate_fade()),
            )
    } else {
        name(&title, &p).color(ink).grow(1.)
    };
    let machine_text = machine
        .as_deref()
        .filter(|_| !member)
        .map(|label| text(label).font(TEXT_XS).color(p.dim).truncate_fade().max_w(88.));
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
    line = line
        .label(description.as_str())
        .a11y_selected(selected)
        .focus_selected(selected)
        .child(words)
        .children(machine_text)
        .children(status_word(status(store, item), &p))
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
            line.fill(p.selected)
        } else {
            sidebar_selected(line, k)
        };
    }
    if member || preview {
        return Some(line);
    }
    line = hover::trigger(line, key(item), 0.4, 0.3);
    if !matches!(kind, Line::Mixed(_)) {
        let renamed = (project.clone(), row.clone());
        line = line.on_double_press(move |app: &mut App, tx: &mut Tx| (rows.edit)(app, &renamed.0, &renamed.1, tx));
    }
    let line = movable(line, Moved::Item(item.clone()), &title);
    if store.is_pinned(item) {
        return Some(pins::sortable(app, line, key(item), item, &p));
    }
    let (target, accepts) = (row.clone(), project.clone());
    let (to, project) = (row.clone(), project.clone());
    Some(between(
        app,
        line,
        key(item),
        &p,
        move |app, moved: &Moved| matches!(moved,Moved::Item(item @ Item::Row(row)) if !app[&STORE].is_pinned(item) && row!=&target && row.address().is_some()==target.address().is_some() && app[&STORE].all_tabs(&accepts).any(|tab|&tab.row==row)),
        move |app, moved, after| {
            if let Moved::Item(Item::Row(row)) = moved {
                app[&STORE].place_group_row(&project, row, &to, after)
            }
        },
    ))
}
