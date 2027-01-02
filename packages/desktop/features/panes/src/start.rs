//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/start.rs at 03220b032; changed: Rune's elements
//! and menus, the field is that of a conversation, and an agent can start in a role.
//!
//! The start page of a project: what to ask an agent, which one, in which role, and on which machine.

use rune::{Cx, El, Tx, col, icon, row, text};
use rune_kit::{Button, ButtonVariant, Kit, KitCx as _, MenuEntry, MenuItem};
use vibest_client::cores::Fix;
use vibest_client::store::{STORE, Store};
use vibest_kernel::App;
use vibest_state::groups::ProjectGroup;
use vibest_state::harness::{Availability, HarnessView, harness_view};
use vibest_state::identity::{Field, ProjectKey};
use vibest_state::model::{environment_place, is_disconnected};
use vibest_state::project_page::StartPlace;
use vibest_state::start::short_path;
use vibest_ui::apps::{harness_label, row_of};
use vibest_ui::icons;
use vibest_ui::parts::{machine_icon, pill, thing_in_icon_place};
use vibest_ui::style::{
    BUTTON_SM_HEIGHT, BUTTON_SM_PADDING, INLINE_GAP, INLINE_GAP_TIGHT, SIZE_ICON_SM, SIZE_READ, SIZE_TILE,
    SIZE_TILE_SM, SPACING_4, TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;

use crate::{MenuOf, PANES, focus, new_menu, no_agent, opens};

/// Reads what there is to choose from, and gives the keyboard to the start page of the project in use as it comes on
/// screen.
pub fn poll(app: &mut App, tx: &mut Tx) -> bool {
    let reads = app[&STORE].lacks_choices();
    if reads {
        app[&STORE].read_choices();
    }
    let store = &app[&STORE];
    let project = store.start().and(store.group()).map(|group| group.key.clone());
    if app[&PANES].start == project {
        return reads;
    }
    let is_shown = project.is_some();
    app[&PANES].start = project;
    // One that comes by itself leaves the keyboard to the field in use.
    let is_typing = tx.focused().is_some_and(|field| tx.input_caret(field).is_some());
    if is_shown && !is_typing {
        focus(app, tx);
    }
    true
}

pub fn view(app: &App, cx: &mut Cx<App>, group: &ProjectGroup, at: &StartPlace) -> El {
    let (store, key) = (
        &app[&STORE],
        Field::Start {
            project: group.key.clone(),
        },
    );
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let view = harness_view(&store.snapshot().state, &at.environment_id);
    let chosen = store.start_harness(&group.key);
    let is_local = store.snapshot().state.local_environment_id.as_deref() == Some(at.environment_id.as_str());
    let refusal = store.start_refusal(&group.key, &at.environment_id);
    let resolved = refusal.map(|(harness, why)| (harness, Fix::refusal_of_message(why, is_local)));
    let core_fix = resolved.as_ref().and_then(|(_, refusal)| Fix::of(refusal));
    let refused = resolved
        .filter(|_| core_fix.is_none())
        .map(|(harness, refusal)| format!("Couldn't start {}: {}", harness_label(harness), refusal.why));
    let failed = view.failed.then(|| {
        let state = &store.snapshot().state;
        let away = is_disconnected(state, &at.environment_id);
        let machine = away.then(|| environment_place(state, &at.environment_id).label);
        match machine.flatten() {
            Some(machine) => format!("{machine} is disconnected."),
            None => "Couldn't load harnesses".to_string(),
        }
    });
    let missing_here = no_agent::missing_here(&store.snapshot().state, &at.environment_id);
    let status = match store.starting_in(&group.key) {
        Some(harness) => Some(format!("Starting {}…", harness_label(harness))),
        None if view.loading => Some("Loading harnesses…".into()),
        None if chosen.is_none() && !view.harnesses.is_empty() && !missing_here => {
            let programs = view.harnesses.iter().map(|h| harness_label(&h.id)).collect::<Vec<_>>();
            Some(format!(
                "Install one of these programs and sign in to it: {}.",
                programs.join(", ")
            ))
        }
        None => None,
    };
    let problem = refused.or(failed);
    let says = if let Some(fix) = core_fix {
        Some(core_notice(store, fix, &k, &p))
    } else {
        match (problem, status) {
            (Some(problem), _) => Some(
                text(problem)
                    .font(TEXT_SM)
                    .color(p.destructive_foreground)
                    .wrap()
                    .w_full()
                    .key("start-says"),
            ),
            (None, Some(status)) => Some(
                text(status)
                    .font(TEXT_SM)
                    .color(p.muted_foreground)
                    .wrap()
                    .w_full()
                    .key("start-says"),
            ),
            (None, None) if missing_here => Some(no_agent::notice("start-says", &k)),
            (None, None) => None,
        }
    };
    // The words of its buttons stand on the line of the page, their ground around them.
    let choices = row()
        .ml(-BUTTON_SM_PADDING)
        .flex_wrap()
        .gap(INLINE_GAP)
        .children((!view.harnesses.is_empty()).then(|| harness_picker(app, group, &view, chosen.as_deref(), &k, &p)))
        .children(role_picker(app, group, &k, &p))
        .children(machine_picker(app, group, at, &k));
    let chats = app[&PANES].chats;
    let page = col().px(SPACING_4 - BUTTON_SM_PADDING).center().child(
        col()
            .w_full()
            .max_w(SIZE_READ + 2.0 * BUTTON_SM_PADDING)
            .px(BUTTON_SM_PADDING)
            .gap(INLINE_GAP)
            .child(heading(app, group, at, &k, &p))
            .children(chats.map(|chats| (chats.task)(app, cx, &key)))
            .child(choices)
            .children(says),
    );
    match chats {
        Some(chats) => (chats.drops)(page, &key),
        None => page,
    }
}

/// One plain line when local herdr-core is missing, stopped or outdated, with the button to fix it.
fn core_notice(store: &Store, fix: Fix, k: &Kit, p: &Palette) -> El {
    if let Some(fixing) = store.core_fixing() {
        return text(fixing.doing())
            .font(TEXT_SM)
            .color(p.muted_foreground)
            .wrap()
            .w_full()
            .key("start-says");
    }
    let action = store.cores().can_fix().then(|| {
        pill(fix.label(), false)
            .on_press(move |app: &mut App| {
                app[&STORE].fix_core(fix);
            })
            .build(k)
            .key("start-fix-core")
    });
    row()
        .key("start-says")
        .w_full()
        .flex_wrap()
        .center_y()
        .gap(INLINE_GAP)
        .child(
            text(fix.missing_line())
                .font(TEXT_SM)
                .color(p.muted_foreground)
                .wrap()
                .shrink()
                .min_w(0.0),
        )
        .children(action)
}

/// The project, and the folder the session starts in.
fn heading(app: &App, group: &ProjectGroup, at: &StartPlace, k: &Kit, p: &Palette) -> El {
    let store = &app[&STORE];
    let mut members = group.members.iter();
    let here = members.find(|member| member.place.environment_id == at.environment_id);
    let home = store.cores().home().unwrap_or_default();
    let folder = here.map(|member| short_path(&member.project.project.directory, &home.to_string_lossy()));
    let quiet = |words: &str| text(words).font(TEXT_XS).color(p.muted_foreground).truncate();
    let words = row()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(INLINE_GAP)
        .items_baseline()
        .child(text(group.label.as_str()).font(TEXT_BASE_SEMIBOLD).color(p.foreground))
        .children(group.machine.as_deref().map(quiet))
        .children(folder.map(|folder| quiet(&folder).grow(1.0).shrink().min_w(0.0)));
    let tile = row().w(SIZE_TILE).shrink_by(0.0).center().child(project_tile(
        app,
        &group.name,
        store.project_color(group),
        store.favicon(group),
        SIZE_TILE_SM,
        k.dark,
    ));
    row()
        .w_full()
        .pb(INLINE_GAP_TIGHT)
        .gap(INLINE_GAP)
        .center_y()
        .child(tile)
        .child(words)
}

/// A button that says what is chosen and opens the menu to choose another.
fn picker(app: &App, group: &ProjectGroup, of: MenuOf, name: &str, label: &str, button: Button, k: &Kit) -> El {
    let button = button
        .variant(ButtonVariant::GhostMuted)
        .trailing_with(|ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink))
        .build(k);
    opens(app, &group.key, of, button.key(name).label(label), k)
}

/// Shows the only choice in place of a menu button when there is nothing else to pick.
fn fixed_choice(name: &str, key: &str, leading: Option<El>, p: &Palette) -> El {
    row()
        .key(key)
        .label(name)
        .h(BUTTON_SM_HEIGHT)
        .px(BUTTON_SM_PADDING)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .children(leading)
        .child(text(name).font(TEXT_SM_MEDIUM).color(p.muted_foreground))
}

fn harness_picker(
    app: &App,
    group: &ProjectGroup,
    view: &HarnessView,
    chosen: Option<&str>,
    k: &Kit,
    p: &Palette,
) -> El {
    let name = chosen.map_or("Choose a program", harness_label);
    let tile = chosen.map(|harness| thing_in_icon_place(row_of(harness), k));
    let mut listed = view
        .harnesses
        .iter()
        .filter(|harness| harness.availability != Availability::Missing);
    let sole =
        chosen.is_some_and(|chosen| listed.next().is_some_and(|only| only.id == chosen) && listed.next().is_none());
    if sole {
        return fixed_choice(name, "start-harness", tile, p);
    }
    let button = match tile {
        Some(tile) => Button::new(name).leading(tile),
        None => Button::new(name),
    };
    let label = format!("Choose harness: {name}");
    picker(app, group, MenuOf::Harness, "start-harness", &label, button, k)
}

/// The harnesses of the machine of a start page, to pick one.
pub fn harnesses(app: &App, project: &ProjectKey, k: &Kit) -> Vec<MenuEntry> {
    let Some(at) = app[&STORE].start_in(project) else {
        return vec![];
    };
    let pick = |app: &mut App, harness: &str| app[&STORE].choose_harness(harness);
    let chosen = app[&STORE].start_harness(project).unwrap_or_default();
    new_menu::harnesses(app, &at.environment_id, Some(&chosen), pick, k)
}

/// Offers the roles of the page's machine when it has some.
fn role_picker(app: &App, group: &ProjectGroup, k: &Kit, p: &Palette) -> Option<El> {
    let store = &app[&STORE];
    let roles = store.roles(&group.key);
    let chosen = store.start_role(&group.key);
    let name = chosen.or_else(|| roles.first())?.agent_id.as_str();
    if roles.len() == 1 && roles[0].agent_id == name {
        return Some(fixed_choice(name, "start-role", None, p));
    }
    let label = format!("Choose role: {name}");
    Some(picker(
        app,
        group,
        MenuOf::Role,
        "start-role",
        &label,
        Button::new(name),
        k,
    ))
}

/// The roles an agent can start in, each with what it is for. The first is the one it gets when the person picks none.
pub fn roles(app: &App, project: &ProjectKey) -> Vec<MenuEntry> {
    let store = &app[&STORE];
    let chosen = store.start_role(project).or_else(|| store.roles(project).first());
    let chosen = chosen.map(|role| role.agent_id.as_str());
    let rows = store.roles(project).iter().enumerate().map(|(index, role)| {
        let (project, picked) = (project.clone(), role.agent_id.clone());
        let row = MenuItem::new(role.agent_id.as_str())
            .key(format!("role-{picked}"))
            .checked(chosen == Some(picked.as_str()))
            .on_select(move |app: &mut App| {
                let store = &mut app[&STORE];
                store.choose_role(&project, Some(&picked));
                if index == 0 {
                    store.choose_role(&project, None);
                }
            });
        row.description(&role.description).wrap(true).help(&role.description)
    });
    rows.map(MenuEntry::item).collect()
}

/// Offers the machines a project is on when there are several.
fn machine_picker(app: &App, group: &ProjectGroup, at: &StartPlace, k: &Kit) -> Option<El> {
    let mut places = group.members.iter().map(|member| &member.place);
    let here = places.find(|place| place.environment_id == at.environment_id);
    let here = here.filter(|_| group.members.len() > 1)?;
    let name = new_menu::machine_label(here);
    let label = format!("Choose machine: {name}");
    let kind = app[&STORE].machine_kind(&here.environment_id);
    let button = Button::new(name).icon(machine_icon(kind));
    Some(picker(app, group, MenuOf::Machine, "start-place", &label, button, k))
}

/// The machines the project in use is on.
pub fn machines(app: &App) -> Vec<MenuEntry> {
    let store: &Store = &app[&STORE];
    let at = store.start().map(|at| at.environment_id.as_str());
    let Some(group) = store.group() else { return vec![] };
    let rows = group.members.iter().map(|member| {
        let (project, on) = (group.key.clone(), member.place.environment_id.clone());
        let row = MenuItem::new(new_menu::machine_label(&member.place))
            .key(format!("machine-{on}"))
            .icon(machine_icon(store.machine_kind(&on)))
            .checked(at == Some(on.as_str()));
        MenuEntry::item(row.on_select(move |app: &mut App| app[&STORE].open_start(&project, Some(&on))))
    });
    rows.collect()
}
