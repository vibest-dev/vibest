//! From the present client, apps/vibest-desktop/crates/app/src/ui/sidebar/projects.rs at 281337fb5; changed: Rune's
//! elements and menus, and what was asked of vibestd is a job that a tick takes the answer of.
//!
//! The projects in the sidebar, each an app-icon tile with its status word and a card with more beside it; and what is
//! done with a project here: opening it, adding it, starting a session in it, archiving it.

use rune::{Cx, El, FileDialogOptions, Icon, PointerPress, ScrollSpec, Tx, col, el, row, text};
use rune_kit::{HoverCard, Kit, KitCx as _, Menu, MenuEntry, MenuItem, Placement, context_menu};
use vibest_api::types::{ProjectAddInput, ProjectArchiveInput};
use vibest_api::{Error, Target};
use vibest_client::live::now;
use vibest_client::store::sidebar::{Row, project_key};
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
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::Side;
use vibest_state::splits::Item;
use vibest_ui::dialog::confirm;
use vibest_ui::parts::{machine_icon, pill, status_word};
use vibest_ui::style::{
    BORDER_LINE, INLINE_GAP, INLINE_GAP_TIGHT, SIDEBAR_MENU_BUTTON_PADDING, SIZE_DOT, SIZE_ICON_SM, SIZE_TILE_SM,
    SPACING_1_5, SPACING_3, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;
use vibest_ui::{hover, icons, messages};

use super::{SIDEBAR, name, pins, placed, rows};

const CARD_WIDTH: f32 = 280.;
const ROW_WIDTH: f32 = 240.;
const CARD_LIMIT: f32 = 424.;
/// From a row to its card, which leaves the edge free that sets the sidebar's width. That ends up to 12 points past a row.
const CARD_GAP: f32 = SPACING_3;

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
    let store = &app[&STORE];
    let shown = match store.sidebar_item() {
        Some(item) => store.sidebar_line(&item),
        None => store.group().map(|group| project_key(&group.key)),
    };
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

/// The entries of a project's only row, in the menu of the project.
fn of_row(menu: Menu, entries: Vec<MenuEntry>) -> Menu {
    entries.into_iter().fold(menu, |menu, entry| match entry {
        MenuEntry::Item(item) => menu.item(item.on_select(|app: &mut App| app[&SIDEBAR].menu = None)),
        MenuEntry::Separator => menu.separator(),
        MenuEntry::Label(label) => menu.group_label(label),
        MenuEntry::Custom(content) => menu.custom(content),
    })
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
        .item(item("new", "Start with a task…", |app, project, _| {
            app[&STORE].open_start(project, None);
        }));
    let mut ends = vec![];
    if let (Some(sole), Some(rows)) = (store.sole_item(&open.project), app[&SIDEBAR].rows) {
        let (does, last) = (rows.menu)(app, &open.project, &sole, cx.window_size());
        menu = of_row(menu.separator(), does);
        ends = last;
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
    let anchor = of_row(menu.item(colors).separator(), ends)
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

/// At the foot of a project's card: an agent from the list of programs, a terminal at once, and the start page.
fn starts(app: &App, project: &ProjectKey, k: &Kit) -> Option<El> {
    let button = |label: &str, word: &'static str, glyph: &'static Icon| {
        let button = pill(label, false).icon(glyph);
        button.label_with(move |font, ink| text(word).font(font).color(ink))
    };
    let agent = button("New agent", "Agent", &icons::PLUS).build(k);
    let agent = agent.key(format!("new-session-{project}")).grow(1.);
    let agent = (app[&SIDEBAR].rows?.add)(app, project, agent, k);
    let owner = project.clone();
    let terminal = button("New terminal", "Terminal", &icons::TERMINAL).on_press(move |app: &mut App, tx: &mut Tx| {
        hover::press(app, tx);
        let on = app[&STORE].start_place(&owner, None).map(|at| at.environment_id);
        app[&STORE].new_terminal(&owner, on.as_deref(), None);
    });
    let owner = project.clone();
    let task = button("Start with a task", "Task", &icons::SQUARE_PEN).on_press(move |app: &mut App, tx: &mut Tx| {
        hover::press(app, tx);
        app[&STORE].open_start(&owner, None);
    });
    let terminal = terminal.build(k).key(format!("new-terminal-{project}"));
    let task = task.build(k).key(format!("start-with-task-{project}"));
    // The one that opens a list comes in a row of its own. With each in one they are equally wide.
    let equal = [agent, terminal, task].map(|button| row().grow(1.).child(button.grow(1.)));
    Some(
        row()
            .w_full()
            .px(SPACING_1_5)
            .pb(SPACING_1_5)
            .gap(INLINE_GAP)
            .children(equal),
    )
}

/// What the card beside a project says: its machines and folders, its agents, and when one was last active. Below them
/// stands what starts a session.
pub fn draw_card(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let sidebar = &app[&SIDEBAR];
    let store = &app[&STORE];
    let Some(anchor) = hover::open(app).filter(|anchor| !super::is_held(app) && cx.layout_size(anchor).is_some())
    else {
        return;
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let rows = store.sidebar_rows();
    let heading = rows
        .projects
        .iter()
        .find(|section| project_key(&section.project) == anchor);
    let pointed = rows.all().find(|row| row.key() == anchor);
    let room = (cx.window_size().1 - SPACING_1_5 * 2.).min(CARD_LIMIT);
    let (width, body, starts) = if let Some(pointed) = pointed {
        let item = pointed.item();
        let Some((project, tab)) = store.item_entry(item) else {
            return;
        };
        let Some((group, rows)) = store.group_of(project).zip(sidebar.rows) else {
            return;
        };
        let names_project = matches!(pointed, Row::Item(_)) && store.is_pinned(item);
        let owner = names_project.then(|| pins::owner(app, group, &p));
        if let Item::Row(row) = item {
            let program = (rows.program)(store, group, row);
            let machine = group
                .members
                .iter()
                .find(|member| member.place.environment_id == tab.environment_id())
                .and_then(|member| member.place.label.as_deref())
                .unwrap_or(HERE);
            let mut about = format!("{} · {machine}", program.name);
            if let Some(why) = store.why_still(row) {
                about.push('\n');
                about.push_str(&why);
            }
            let body = col()
                .w_full()
                .padding(SPACING_1_5)
                .gap(INLINE_GAP_TIGHT)
                .child(text(tab.label()).font(TEXT_SM_MEDIUM).color(p.foreground).wrap())
                .children(owner)
                .child(text(about).font(TEXT_XS).color(p.muted_foreground).wrap());
            // As wide as the card of any project, or the buttons have no room.
            match pointed {
                Row::Project(..) => (CARD_WIDTH, body, starts(app, project, &k)),
                _ => (ROW_WIDTH, body, None),
            }
        } else {
            let body = col()
                .key("split-preview")
                .w_full()
                .shrink()
                .min_h(0.)
                .padding(INLINE_GAP_TIGHT)
                .scroll(ScrollSpec::default())
                .children(owner.map(|owner| owner.px(SIDEBAR_MENU_BUTTON_PADDING).py(INLINE_GAP_TIGHT)))
                .child(rows::panes(store, item, &k));
            match pointed {
                Row::Project(..) => (CARD_WIDTH, body, starts(app, project, &k)),
                _ => (CARD_WIDTH, body, None),
            }
        }
    } else if let Some(section) = heading {
        let Some(group) = store.group_of(&section.project) else {
            return;
        };
        let body = if store.expanded(&section.project) || section.local.is_empty() {
            summary(app, group, &k)
        } else {
            let mixed = rows.all().filter(|row| matches!(row, Row::Mixed(_)));
            let mixed: Vec<_> = mixed.map(Row::item).collect();
            let beside = store.all_tabs(&section.project).map(TabEntry::key);
            let beside = beside.filter(|row| mixed.contains(&&store.item_of(row))).collect();
            col()
                .key("project-preview")
                .w_full()
                .shrink()
                .min_h(0.)
                .padding(INLINE_GAP_TIGHT)
                .scroll(ScrollSpec::default())
                .child(rows::preview(section, beside, &k))
        };
        (CARD_WIDTH, body, starts(app, &section.project, &k))
    } else {
        return;
    };
    HoverCard::new("project-card")
        .anchor_key(anchor.to_owned())
        .placement(Placement::Right)
        .gutter(CARD_GAP)
        .width(width)
        .open(true)
        .on_hover_tx(hover::content)
        .child(col().w_full().max_h(room).child(body).children(starts))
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
            .child(placed(machine_icon(kind), SIZE_ICON_SM, p.muted_foreground))
            .child(text(place.machine).font(TEXT_SM).color(p.foreground))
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

/// Unfolds or folds the rows of a project. What the window shows stays.
pub(super) fn toggle(app: &mut App, project: &ProjectKey) {
    let store = &mut app[&STORE];
    let open = !store.expanded(project);
    store.set_expanded(project, open);
}
