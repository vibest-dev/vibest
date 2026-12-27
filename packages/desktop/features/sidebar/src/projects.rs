//! From the present client, apps/vibest-desktop/crates/app/src/ui/sidebar/projects.rs at 281337fb5; changed: Rune's
//! elements and menus, and what was asked of vibestd is a job that a tick takes the answer of.
//!
//! The projects in the sidebar, each an app-icon tile with its status word and a card with more beside it; and what is
//! done with a project here: opening it, adding it, starting a session in it, archiving it.

use rune::{Cx, El, FileDialogOptions, PointerPress, ScrollSpec, Tx, col, el, icon, row, text};
use rune_kit::{HoverCard, Kit, KitCx as _, MenuEntry, MenuItem, Placement, context_menu};
use vibest_api::types::{ProjectAddInput, ProjectArchiveInput};
use vibest_api::{Error, Target};
use vibest_client::live::now;
use vibest_client::store::{Page, STORE};
use vibest_client::work::Job;
use vibest_kernel::{App, Builder, Command};
use vibest_state::automations::ago;
use vibest_state::confirm_text::confirm_title;
use vibest_state::groups::{ProjectGroup, ProjectMember};
use vibest_state::identity::ProjectKey;
use vibest_state::mark::COLORS;
use vibest_state::model::{HERE, project_status};
use vibest_state::project_card::{self, archive_asks, archive_failure};
use vibest_state::split_layout::Side;
use vibest_state::splits::Item;
use vibest_ui::dialog::confirm;
use vibest_ui::parts::{machine_icon, status_word};
use vibest_ui::style::{
    BORDER_LINE, INLINE_GAP, INLINE_GAP_TIGHT, SIZE_DOT, SIZE_ICON_SM, SIZE_TILE_SM, SPACING_1_5, TEXT_SM_MEDIUM,
    TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;
use vibest_ui::{hover, messages};

use super::{SIDEBAR, name, rows};

const CARD_WIDTH: f32 = 280.;
const ROW_WIDTH: f32 = 240.;
const CARD_LIMIT: f32 = 424.;

/// The id of the project that a folder has become, or why it did not.
pub type Added = Result<String, String>;

/// A project's menu.
pub struct Open {
    pub(super) project: ProjectKey,
    at: PointerPress,
    shows_colors: bool,
}

/// A project that is being archived. The job ends with the first machine that refuses, and why.
pub struct Archiving {
    project: ProjectKey,
    name: String,
    force: bool,
    job: Job<Option<(Option<String>, Error)>>,
}

pub fn register(app: &mut Builder) {
    let commands = [
        Command::new("project.next", "Next project", |app, _| step(app, 1)),
        Command::new("project.previous", "Previous project", |app, _| step(app, -1)),
        Command::new("project.add", "Add project…", add),
        Command::new("project.archive", "Archive project", |app, _| {
            if let Some(project) = app[&STORE].group().map(|group| group.key.clone()) {
                archive(app, &project, false);
            }
        })
        .when(|app| app[&STORE].group().is_some()),
    ];
    for command in commands {
        app.command(command);
    }
}

fn step(app: &mut App, by: isize) {
    let store = &app[&STORE];
    let groups = store.groups();
    let shown = store.group().map(|group| &group.key);
    let next = match groups.iter().position(|group| Some(&group.key) == shown) {
        // After the last one comes the first.
        Some(at) => (at as isize + by).rem_euclid(groups.len() as isize) as usize,
        None => 0,
    };
    if let Some(project) = groups.get(next).map(|group| group.key.clone()) {
        app[&STORE].open(Page::Project(project));
    }
}

/// Takes what vibestd answered, and scrolls to the project on screen.
pub fn tick(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let mut has_changed = false;
    while let Some(at) = app[&SIDEBAR].archiving.iter().position(|each| each.job.is_ready()) {
        let archiving = app[&SIDEBAR].archiving.remove(at);
        archived(app, archiving, tx);
        has_changed = true;
    }
    if app[&SIDEBAR].adding.as_ref().is_some_and(Job::is_ready) {
        match app[&SIDEBAR].adding.take().and_then(|mut job| job.take()) {
            Some(Ok(project)) => app[&SIDEBAR].added = Some(project),
            Some(Err(why)) => messages::failed(app, "Couldn't add the project", why, tx),
            None => {}
        }
        has_changed = true;
    }
    has_changed |= open_added(app);
    let shown = rows::selected(&app[&STORE]);
    if app[&SIDEBAR].shown != shown {
        if let Some(key) = &shown {
            tx.scroll_into_view(format!("line-{key}"));
        }
        app[&SIDEBAR].shown = shown;
    }
    has_changed
}

/// Asks for a folder and makes it a project on this machine.
pub fn add(_: &mut App, tx: &mut Tx) {
    let options = FileDialogOptions {
        title: "Add project".into(),
        ..FileDialogOptions::default()
    };
    tx.open_folder(options, |app: &mut App, picked, tx| {
        let folder = match picked {
            Ok(Some(folder)) => folder,
            Ok(None) => return,
            Err(error) => return messages::failed(app, "Couldn't add the project", error.to_string(), tx),
        };
        let store = &app[&STORE];
        let client = store.client().clone();
        let input = ProjectAddInput {
            directory: folder.to_string_lossy().into_owned(),
        };
        let job = store.work().start(async move {
            let added = client.project_add(&Target::default(), &input).await;
            added
                .map(|project| project.project_id.to_string())
                .map_err(|error| error.message())
        });
        app[&SIDEBAR].adding = Some(job);
    });
}

/// Shows the project that was just added, once the lists have it: its start page while it has no session.
fn open_added(app: &mut App) -> bool {
    let Some(added) = &app[&SIDEBAR].added else {
        return false;
    };
    let listed = app[&STORE].groups().iter().find_map(|group| {
        let here = |m: &&ProjectMember| m.place.label.is_none() && m.project.id() == added;
        let member = group.members.iter().find(here)?;
        let environment_id = member.place.environment_id.clone();
        Some((group.key.clone(), environment_id, group.tops.is_empty()))
    });
    let Some((project, environment_id, is_new)) = listed else {
        return false;
    };
    app[&SIDEBAR].added = None;
    match is_new {
        true => app[&STORE].open_start(&project, Some(&environment_id)),
        false => app[&STORE].open(Page::Project(project)),
    }
    true
}

/// Archives a project on each of its machines. Its live sessions, on any of them, are asked about before the first one.
fn archive(app: &mut App, project: &ProjectKey, force: bool) {
    let store = &app[&STORE];
    let Some(group) = store.group_of(project) else { return };
    let (project, name) = (project.clone(), group.full_name());
    if !force && !group.sessions.is_empty() {
        return ask_archive(app, project, &name);
    }
    let members = group.members.clone();
    let client = store.client().clone();
    let input = ProjectArchiveInput {
        force: force.then_some(true),
    };
    let job = store.work().start(async move {
        for member in members {
            let on = Target::environment(&member.place.environment_id);
            if let Err(error) = client.project_archive(&on, member.project.id(), &input).await {
                return Some((member.place.label, error));
            }
        }
        None
    });
    app[&SIDEBAR].archiving.push(Archiving {
        project,
        name,
        force,
        job,
    });
}

fn archived(app: &mut App, mut archiving: Archiving, tx: &mut Tx) {
    let Some((machine, error)) = archiving.job.take().flatten() else {
        app[&STORE].project_archived(&archiving.project);
        return;
    };
    let asks = matches!(
        &error,
        Error::Api { tag, reason, .. } if archive_asks(archiving.force, tag, reason.as_deref())
    );
    match asks {
        // One that this window does not know of, as when the sessions of a machine could not be read.
        true => ask_archive(app, archiving.project, &archiving.name),
        false => messages::failed(app, archive_failure(machine.as_deref()), error.message(), tx),
    }
}

fn ask_archive(app: &mut App, project: ProjectKey, name: &str) {
    confirm(
        app,
        confirm_title("Archive", name),
        "It still has live sessions. Archive them too?",
        "Archive",
        move |app, _| archive(app, &project, true),
    );
}

/// An item of a project's menu, which closes the menu and then does this with the project.
fn item(name: &str, label: &str, act: impl Fn(&mut App, &ProjectKey, &mut Tx) + 'static) -> MenuItem {
    let item = MenuItem::new(label).key(format!("project-menu-{name}"));
    item.on_select_tx(move |app: &mut App, tx: &mut Tx| {
        if let Some(menu) = app[&SIDEBAR].menu.take() {
            act(app, &menu.project, tx);
        }
    })
}

pub(super) fn open_menu(app: &mut App, project: &ProjectKey, at: PointerPress, tx: &mut Tx) {
    hover::press(app, tx);
    app[&SIDEBAR].menu = Some(Open {
        project: project.clone(),
        at,
        shows_colors: false,
    });
}

/// The menu of the right mouse button on a project.
pub fn draw_menu(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(open) = &app[&SIDEBAR].menu else { return };
    let store = &app[&STORE];
    let Some(group) = store.group_of(&open.project) else {
        return;
    };
    let mut menu = context_menu("project-menu", el(), None)
        .open(true)
        .placement(Placement::RightStart)
        .gutter(0.)
        .on_close(|app: &mut App| app[&SIDEBAR].menu = None)
        .item(item("new", "New session…", |app, project, _| {
            app[&STORE].open_start(project, None);
        }));
    if let ([tab], Some(rows)) = (store.group_rows(&open.project).as_slice(), app[&SIDEBAR].rows)
        && store.split_of(&tab.row).is_none()
    {
        let entries = (rows.menu)(app, &open.project, &Item::Row(tab.key()), cx.window_size());
        menu = menu.separator();
        for entry in entries {
            menu = match entry {
                MenuEntry::Item(item) => menu.item(item.on_select(|app: &mut App| app[&SIDEBAR].menu = None)),
                MenuEntry::Separator => menu.separator(),
                MenuEntry::Label(label) => menu.group_label(label),
                MenuEntry::Custom(content) => menu.custom(content),
            };
        }
    } else if let Some(used) = store.focused_row()
        && let Some(row) = store.free_row(&group.key)
    {
        let source = store.item_of(&row);
        for (name, label, side) in [
            ("right", "Open to the right", Side::Right),
            ("below", "Open below", Side::Down),
        ] {
            if store.offers_side(&source, used, side, cx.window_size()) {
                let used = used.clone();
                menu = menu.item(item(name, label, move |app, project, _| {
                    app[&STORE].put_project(project, &used, Some(side))
                }));
            }
        }
    }
    menu = menu.separator();
    let folder = |member: &ProjectMember| member.project.project.directory.clone();
    if let Some(folder) = group.members.first().map(folder) {
        menu = menu.item(item("copy", "Copy path", move |_, _, tx| tx.copy(folder.as_str())));
    }
    if let Some(folder) = group.members.iter().find(|m| m.place.label.is_none()).map(folder) {
        menu = menu.item(item("finder", "Open in Finder", move |app, _, tx| {
            if let Err(error) = tx.open_path(&folder) {
                messages::failed(app, "Couldn't open the folder", error.to_string(), tx);
            }
        }));
    }
    let colors = MenuItem::new("Color")
        .key("project-menu-color")
        .submenu(color_items(store.project_color(group)), open.shows_colors)
        .on_submenu(|app: &mut App, shows| {
            if let Some(menu) = &mut app[&SIDEBAR].menu {
                menu.shows_colors = shows;
            }
        });
    let anchor = menu
        .item(colors)
        .separator()
        .item(item("archive", "Archive project", |app, project, _| {
            archive(app, project, false)
        }))
        .build(&cx.kit(), over);
    over.push(anchor.absolute(open.at.x, open.at.y).size(0., 0.).a11y_hidden());
}

/// The colours a project can have.
fn color_items(chosen: Option<&str>) -> Vec<MenuEntry> {
    let choose = |label: &str, color: Option<&'static str>| {
        item(
            &label.to_lowercase().replace(' ', "-"),
            label,
            move |app, project, _| {
                app[&STORE].choose_project_color(project, color);
            },
        )
    };
    let names = ["Teal", "Orange", "Blue", "Violet", "Green", "Pink"];
    let colors = COLORS.into_iter().zip(names).map(|(color, name)| {
        let row = choose(name, Some(color))
            .lead(dot(color))
            .checked(chosen == Some(color));
        MenuEntry::item(row)
    });
    let usual = MenuEntry::item(choose("Usual color", None));
    colors.chain([MenuEntry::Separator, usual]).collect()
}

/// What the card beside a project says: its machines and folders, its agents, and when one was last active.
pub fn draw_card(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let sidebar = &app[&SIDEBAR];
    let store = &app[&STORE];
    let Some(anchor) = hover::open(app).filter(|_| {
        sidebar.menu.is_none() && store.sidebar_open() && !sidebar.rows.is_some_and(|rows| (rows.editing)(app))
    }) else {
        return;
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let sections = store.sidebar_rows();
    let heading = sections.iter().find(|section| row_key(&section.project) == anchor);
    let item = sections
        .iter()
        .flat_map(|s| s.mixed.iter().chain(&s.local))
        .find(|item| rows::key(item) == anchor)
        .or_else(|| heading.filter(|s| s.single)?.local.first());
    let room = (cx.window_size().1 - SPACING_1_5 * 2.).min(CARD_LIMIT);
    let (width, body) = if let Some(item) = item {
        let Some((project, tab)) = store.item_entry(item) else {
            return;
        };
        let Some((group, rows)) = store.group_of(project).zip(sidebar.rows) else {
            return;
        };
        if let Item::Row(row) = item {
            let program = (rows.program)(store, group, row);
            let machine = group
                .members
                .iter()
                .find(|member| member.place.environment_id == tab.environment_id())
                .and_then(|member| member.place.label.as_deref())
                .unwrap_or(HERE);
            let body = col()
                .w_full()
                .padding(SPACING_1_5)
                .gap(INLINE_GAP_TIGHT)
                .child(text(tab.label()).font(TEXT_SM_MEDIUM).color(p.foreground).wrap())
                .child(
                    text(format!("{} · {machine}", program.name))
                        .font(TEXT_XS)
                        .color(p.muted_foreground)
                        .wrap(),
                );
            (ROW_WIDTH, body)
        } else {
            let body = col()
                .key("split-preview")
                .w_full()
                .max_h(room)
                .padding(INLINE_GAP_TIGHT)
                .scroll(ScrollSpec::default())
                .child(rows::panes(store, item, &k));
            (CARD_WIDTH, body)
        }
    } else if let Some(section) = heading {
        let Some(group) = store.group_of(&section.project) else {
            return;
        };
        let body = if store.expanded(&section.project) || section.local.is_empty() {
            summary(app, group, &k)
        } else {
            let related = sections
                .iter()
                .flat_map(|s| s.mixed.iter())
                .filter(|item| store.item_projects(item).iter().any(|g| g.key == section.project))
                .cloned()
                .collect::<Vec<_>>();
            let other = (!related.is_empty()).then(|| {
                col()
                    .child(name("Side by side", &p).font(TEXT_XS))
                    .child(rows::preview("related-rows", related, &k))
            });
            let mut items = col()
                .key("project-preview")
                .w_full()
                .max_h(room)
                .padding(INLINE_GAP_TIGHT)
                .scroll(ScrollSpec::default())
                .child(rows::preview("preview-rows", section.local.clone(), &k))
                .children(other);
            if let Some(rows) = sidebar.rows {
                items = items.child(
                    row()
                        .center_y()
                        .child((rows.add)(app, &section.project, true, &k))
                        .child(name("New session", &p)),
                );
            }
            items
        };
        (CARD_WIDTH, body)
    } else {
        return;
    };
    HoverCard::new("project-card")
        .anchor_key(anchor.to_owned())
        .placement(Placement::Right)
        .width(width)
        .open(true)
        .on_hover_tx(hover::content)
        .child(body)
        .build_overlay(&k, over);
}

fn summary(app: &App, group: &ProjectGroup, k: &Kit) -> El {
    let store = &app[&STORE];
    let p = k.ext::<Palette>();
    let home = store.cores().home().unwrap_or_default();
    let card = project_card::project_card(group, &home.to_string_lossy());
    let active = card.last_active.map(|at| format!("Active {}", ago(at as i64, now())));
    let places = group.members.iter().zip(card.places).map(|(member, place)| {
        let kind = store.machine_kind(&member.place.environment_id);
        row()
            .w_full()
            .gap(INLINE_GAP)
            .center_y()
            .child(icon(machine_icon(kind), SIZE_ICON_SM).color(p.muted_foreground))
            .child(text(place.machine).font(TEXT_XS).color(p.foreground))
            .child(
                text(place.folder)
                    .font(TEXT_XS)
                    .color(p.muted_foreground)
                    .truncate()
                    .shrink()
                    .min_w(0.0),
            )
    });
    let title = row()
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .child(tile(app, group, SIZE_TILE_SM))
        .child(name(&group.label, &p).grow(1.0))
        .children(status_word(project_status(&group.sessions, 0), &p));
    let agents: Vec<String> = [Some(card.agents), active].into_iter().flatten().collect();
    let agents = text(agents.join(" · ")).font(TEXT_XS).color(p.muted_foreground).wrap();
    col()
        .w_full()
        .padding(SPACING_1_5)
        .gap(INLINE_GAP)
        .child(title)
        .children(places)
        .child(el().w_full().h(BORDER_LINE).fill(p.border))
        .child(agents)
}

/// A colour that is written as in a theme's file. Ours all are.
fn hex(color: &str) -> rune::Color {
    rune::hex(color).unwrap_or(rune::Color::BLACK)
}

fn dot(color: &str) -> El {
    el().size(SIZE_DOT, SIZE_DOT).radius(SIZE_DOT / 2.0).fill(hex(color))
}

/// A project's app icon.
pub(super) fn tile(app: &App, group: &ProjectGroup, size: f32) -> El {
    let store = &app[&STORE];
    let (chose, favicon) = (store.project_color(group), store.favicon(group));
    project_tile(app, &group.name, chose, favicon, size)
}

pub(super) fn row_key(project: &ProjectKey) -> String {
    format!("project-{project}")
}

pub(super) fn toggle(app: &mut App, project: &ProjectKey) {
    let store = &mut app[&STORE];
    let open = !store.expanded(project);
    store.set_expanded(project, open);
    if open {
        store.open(Page::Project(project.clone()));
    }
}
