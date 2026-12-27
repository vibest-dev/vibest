//! From the present client, apps/vibest-desktop/crates/app/src/ui/sidebar/projects.rs at 281337fb5; changed: Rune's
//! elements and menus, and what was asked of vibestd is a job that a tick takes the answer of.
//!
//! The projects in the sidebar, each an app-icon tile with its status word and a card with more beside it; and what is
//! done with a project here: opening it, adding it, starting a session in it, archiving it.

use rune::{Cx, El, FileDialogOptions, PointerPress, ScrollSpec, Transition, Tx, col, el, icon, row, text};
use rune_kit::{HoverCard, Kit, KitCx as _, MenuEntry, MenuItem, Placement, context_menu};
use vibest_api::types::{ProjectAddInput, ProjectArchiveInput};
use vibest_api::{Error, Target};
use vibest_client::live::now;
use vibest_client::settings::Marks;
use vibest_client::settings::files::FILES;
use vibest_client::store::{Page, STORE, Store};
use vibest_client::work::Job;
use vibest_kernel::{App, Builder, Command};
use vibest_state::automations::ago;
use vibest_state::confirm_text::confirm_title;
use vibest_state::groups::{ProjectGroup, ProjectMember};
use vibest_state::mark::{COLORS, project_mark};
use vibest_state::model::project_status;
use vibest_state::project_card::{self, archive_asks, archive_failure};
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::Side;
use vibest_ui::dialog::confirm;
use vibest_ui::parts::{machine_icon, sidebar_row, sidebar_selected, status_word};
use vibest_ui::split::{MovedProject, between, movable};
use vibest_ui::style::{
    BORDER_LINE, INLINE_GAP, INLINE_GAP_TIGHT, OPACITY_TINT_LIGHT, RADIUS_LG, SIZE_ICON_SM, SIZE_TILE_SM, SPACING_1_5,
    SPACING_4, TEXT_SM_MEDIUM, TEXT_SM_SEMIBOLD, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;
use vibest_ui::{hover, icons, messages, motion};

use super::{ROW, ROW_GAP, SIDE, SIDEBAR, name};

/// The dot that marks a project by its colour, and its room.
const DOT: f32 = 9.0;
const DOT_ROOM: f32 = 14.0;
const CARD_WIDTH: f32 = 280.0;
const CARD_PAD: f32 = 6.0;

/// The id of the project that a folder has become, or why it did not.
pub type Added = Result<String, String>;

/// A project's menu.
pub struct Open {
    project: String,
    at: PointerPress,
    shows_colors: bool,
}

/// A project that is being archived. The job ends with the first machine that refuses, and why.
pub struct Archiving {
    project: String,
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
    let shown = store.group().map(|group| group.key.as_str());
    let next = match groups.iter().position(|group| Some(group.key.as_str()) == shown) {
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
    let shown = app[&STORE].group().map(|group| group.key.as_str());
    if app[&SIDEBAR].shown.as_deref() != shown {
        let shown = shown.map(String::from);
        if let Some(project) = &shown {
            app[&STORE].remember_first_group(project);
            tx.scroll_into_view(row_key(project));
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
fn archive(app: &mut App, project: &str, force: bool) {
    let store = &app[&STORE];
    let Some(group) = store.group_of(project) else { return };
    let (project, name) = (project.to_string(), group.full_name());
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
        if *app[&STORE].page() == Page::Project(archiving.project) {
            app[&STORE].open(Page::Home);
        }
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

fn ask_archive(app: &mut App, project: String, name: &str) {
    confirm(
        app,
        confirm_title("Archive", name),
        "It still has live sessions. Archive them too?",
        "Archive",
        move |app, _| archive(app, &project, true),
    );
}

/// An item of a project's menu, which closes the menu and then does this with the project.
fn item(name: &str, label: &str, act: impl Fn(&mut App, &str, &mut Tx) + 'static) -> MenuItem {
    let item = MenuItem::new(label).key(format!("project-menu-{name}"));
    item.on_select_tx(move |app: &mut App, tx: &mut Tx| {
        if let Some(menu) = app[&SIDEBAR].menu.take() {
            act(app, &menu.project, tx);
        }
    })
}

/// The menu of the right mouse button on a project.
pub fn draw_menu(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(open) = &app[&SIDEBAR].menu else { return };
    let store = &app[&STORE];
    let Some(group) = store.group_of(&open.project) else {
        return;
    };
    // Anchor to the side so a tall menu slides up instead of splitting at the pointer.
    let mut menu = context_menu("project-menu", el(), None)
        .open(true)
        .placement(Placement::RightStart)
        .gutter(0.)
        .on_close(|app: &mut App| app[&SIDEBAR].menu = None)
        .item(item("new", "New session…", |app, project, _| {
            app[&STORE].open_start(project, None);
        }));
    let used = store.group().filter(|used| used.key != group.key);
    let tabs = store.group_rows(&open.project);
    if let ([tab], Some(rows)) = (tabs.as_slice(), app[&SIDEBAR].rows) {
        let entries = (rows.menu)(app, &open.project, &tab.key(), used.is_none());
        menu = menu.separator();
        for entry in entries {
            menu = match entry {
                MenuEntry::Item(item) => menu.item(item.on_select(|app: &mut App| app[&SIDEBAR].menu = None)),
                MenuEntry::Separator => menu.separator(),
                MenuEntry::Label(label) => menu.group_label(label),
                MenuEntry::Custom(content) => menu.custom(content),
            };
        }
    }
    if let Some(used) = used.map(|used| used.key.clone()) {
        let beside = |name, label, side| {
            let used = used.clone();
            item(name, label, move |app, project, _| {
                app[&STORE].put_group(project, &used, Some(side));
            })
        };
        menu = menu
            .item(beside("right", "Open to the right", Side::Right))
            .item(beside("below", "Open below", Side::Down));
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
    if tabs.len() > 1 && store.all_tabs(&open.project).any(TabEntry::closable) {
        menu = menu.item(item("close-extra", "Close extra tabs", |app, project, _| {
            close_extra(app, project)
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

fn close_extra(app: &mut App, project: &str) {
    let extra = app[&STORE].all_tabs(project).filter(|tab| tab.closable());
    let extra: Vec<String> = extra.map(TabEntry::key).collect();
    if let Some(closing) = app[&STORE].close_tabs(project, &extra) {
        let (title, words) = (closing.title.clone(), closing.text.clone());
        confirm(app, title, words, "Close", move |app, _| app[&STORE].close(closing));
    }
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
    let project = hover::open(app).filter(|_| sidebar.menu.is_none());
    let Some(group) = project.and_then(|project| store.group_of(project)) else {
        return;
    };
    let k = cx.kit();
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
            .child(icon(machine_icon(kind), SIZE_ICON_SM).color(p.dim))
            .child(text(place.machine).font(TEXT_XS).color(p.foreground))
            .child(
                text(place.folder)
                    .font(TEXT_XS)
                    .color(p.dim)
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
    let agents = text(agents.join(" · ")).font(TEXT_XS).color(p.dim).wrap();
    let body = col()
        .w_full()
        .padding(CARD_PAD)
        .gap(INLINE_GAP)
        .child(title)
        .children(places)
        .child(el().w_full().h(1.0).fill(p.border))
        .child(agents);
    let tabs = store.group_rows(&group.key);
    let body = if let ([tab], Some(rows)) = (tabs.as_slice(), sidebar.rows) {
        let program = (rows.program)(store, group, &tab.key());
        let machine = group
            .members
            .iter()
            .find(|member| member.place.environment_id == tab.environment_id())
            .and_then(|member| member.place.label.as_deref())
            .unwrap_or(vibest_state::model::HERE);
        col()
            .w_full()
            .padding(CARD_PAD)
            .gap(INLINE_GAP_TIGHT)
            .child(text(tab.label()).font(TEXT_SM_MEDIUM).color(p.foreground).wrap())
            .child(
                text(format!("{} · {machine}", program.name))
                    .font(TEXT_XS)
                    .color(p.muted_foreground)
                    .wrap(),
            )
    } else if tabs.is_empty() || store.group_expanded(&group.key) {
        body
    } else {
        col()
            .key("project-preview")
            .w_full()
            .max_h(360.)
            .padding(INLINE_GAP_TIGHT)
            .gap(INLINE_GAP_TIGHT)
            .scroll(ScrollSpec::default())
            .children(items(app, group, &tabs, &k))
    };
    HoverCard::new("project-card")
        .anchor_key(row_key(&group.key))
        .placement(Placement::Right)
        .width(CARD_WIDTH)
        .open(true)
        .on_hover_tx(hover::content)
        .child(body)
        .build_overlay(&k, over);
}

/// A colour that is written as in a theme's file. Ours all are.
fn hex(color: &str) -> rune::Color {
    rune::hex(color).unwrap_or(rune::Color::BLACK)
}

fn dot(color: &str) -> El {
    el().size(DOT, DOT).radius(DOT / 2.0).fill(hex(color))
}

fn color_of<'s>(store: &'s Store, group: &ProjectGroup) -> &'s str {
    store
        .project_color(group)
        .unwrap_or_else(|| project_mark(&group.name).color)
}

/// A project's app icon.
fn tile(app: &App, group: &ProjectGroup, size: f32) -> El {
    let store = &app[&STORE];
    let (chose, favicon) = (store.project_color(group), store.favicon(group));
    project_tile(app, &group.name, chose, favicon, size)
}

/// What marks a project in the list, as the settings say: a dot in its colour, or its favicon or letters.
fn mark(app: &App, group: &ProjectGroup) -> El {
    match app[&FILES].settings().project_marks {
        Marks::Letter => tile(app, group, SIZE_TILE_SM),
        Marks::Color => row()
            .size(DOT_ROOM, DOT_ROOM)
            .center()
            .child(dot(color_of(&app[&STORE], group))),
    }
}

fn row_key(project: &str) -> String {
    format!("project-{project}")
}

fn items(app: &App, group: &ProjectGroup, tabs: &[&TabEntry], k: &Kit) -> Vec<El> {
    app[&SIDEBAR]
        .rows
        .map_or_else(Vec::new, |rows| (rows.items)(app, group, tabs, k))
}

pub fn list(app: &App, k: &Kit) -> Vec<El> {
    let store = &app[&STORE];
    let mut previous_open = false;
    store
        .groups()
        .iter()
        .map(|group| {
            let tabs = store.group_rows(&group.key);
            let open = tabs.len() > 1 && store.group_expanded(&group.key);
            let mut line = project_row(app, group, &tabs, open, k);
            if open {
                let extra = SPACING_1_5 - ROW_GAP;
                line = line.mb(extra);
                if !previous_open {
                    line = line.mt(extra);
                }
            }
            previous_open = open;
            line
        })
        .collect()
}

fn project_row(app: &App, group: &ProjectGroup, tabs: &[&TabEntry], open: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let project = group.key.clone();
    let asked = project.clone();
    let mut line = sidebar_row(&p)
        .label(group.full_name())
        .key(row_key(&project))
        .child(mark(app, group))
        .on_secondary_press(move |app: &mut App, at, tx| {
            hover::press(app, tx);
            app[&SIDEBAR].menu = Some(Open {
                project: asked.clone(),
                at,
                shows_colors: false,
            });
        });
    if tabs.len() > 1 {
        line = group_title(app, group, line, open, k);
    }
    if let Some(rows) = app[&SIDEBAR].rows {
        line = (rows.header)(app, group, tabs, line, k);
    }
    let line = movable(
        hover::trigger(line, project.clone(), 0.4, 0.3),
        MovedProject(project.clone()),
        &group.label,
    );
    let card = if tabs.len() > 1 {
        group_box(app, group, tabs, line, open, k)
    } else {
        line
    };
    let accepts = project.clone();
    between(
        app,
        card.mx(SIDE),
        row_key(&project),
        &p,
        move |moved: &MovedProject| moved.0 != accepts,
        move |app, moved, after| app[&STORE].place_group(&moved.0, &project, after),
    )
}

fn group_title(app: &App, group: &ProjectGroup, line: El, open: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let on = app[&STORE].group().is_some_and(|shown| shown.key == group.key);
    let project = group.key.clone();
    let arrow = if open {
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
    let line = line.focus_selected(on).child(title).on_press(move |app: &mut App| {
        app[&STORE].expand_group(&project, !open);
        if !open {
            app[&STORE].open(Page::Project(project.clone()));
        }
    });
    if open {
        return line;
    }
    let line = line.children(status_word(project_status(&group.sessions, 0), &p));
    if on { sidebar_selected(line, k) } else { line }
}

fn group_box(app: &App, group: &ProjectGroup, tabs: &[&TabEntry], line: El, open: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let glide = motion::glide(motion::FAST);
    let inset = SPACING_1_5 / 2.;
    let rows = open.then(|| {
        col()
            .key(format!("members-{}", group.key))
            .pl(SPACING_4)
            .pr(inset)
            .pt(ROW_GAP)
            .pb(inset)
            .gap(ROW_GAP)
            .transition(Transition::opacity())
            .transition_motion(glide, glide)
            .children(items(app, group, tabs, k))
    });
    let height = if open {
        tabs.len() as f32 * (ROW + ROW_GAP) + inset
    } else {
        0.
    };
    let frame = col()
        .key(format!("group-{}", group.key))
        .animated_height(ROW + height, glide)
        .radius(RADIUS_LG)
        .clip_rounded(RADIUS_LG)
        .child(line)
        .children(rows);
    if open {
        frame
            .fill(p.accent)
            .outline(BORDER_LINE, -BORDER_LINE, p.border.alpha(OPACITY_TINT_LIGHT))
    } else {
        frame
    }
}
