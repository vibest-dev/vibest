//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/new_menu.rs at 03220b032; changed: Rune's menus.
//!
//! The menu of the button that starts an agent: those a project can start, on each of its machines. The start page picks
//! from the same list of harnesses, and a pane opens them and a terminal beside it.

use rune::{icon, text};
use rune_kit::{Kit, MenuEntry, MenuItem};
use vibest_client::store::{Beside, STORE};
use vibest_kernel::App;
use vibest_state::harness::{Availability, harness_view};
use vibest_state::identity::ProjectKey;
use vibest_state::model::{EnvironmentPlace, HERE};
use vibest_state::split_layout::Side;
use vibest_state::start::harness_rows;
use vibest_ui::apps::{harness_label, row_of};
use vibest_ui::choose::{Choice, Choices, choose};
use vibest_ui::icons;
use vibest_ui::parts::{machine_icon, menu_note, thing_in_icon_place};
use vibest_ui::style::{SIZE_ICON, TEXT_XS};
use vibest_ui::theme::Palette;

/// The commands that open the list of [`split_with`].
pub const RIGHT_WITH: &str = "pane.split-right-with";
pub const DOWN_WITH: &str = "pane.split-down-with";

/// A machine's name in a menu.
pub fn machine_label(place: &EnvironmentPlace) -> String {
    place.label.clone().unwrap_or_else(|| HERE.into())
}

/// The harnesses that are installed on a machine. A click picks one, and `picked` has a tick. One that cannot start says
/// why, and runs the command that helps when that is known and the machine is this one.
pub fn harnesses(
    app: &App,
    environment_id: &str,
    picked: Option<&str>,
    pick: impl Fn(&mut App, &str) + Clone + 'static,
    k: &Kit,
) -> Vec<MenuEntry> {
    let state = &app[&STORE].snapshot().state;
    let is_here = state.local_environment_id.as_deref() == Some(environment_id);
    let view = harness_view(state, environment_id);
    let rows = view.harnesses.iter().zip(harness_rows(&view.harnesses));
    let mut rows = rows
        .filter(|(harness, _)| harness.availability != Availability::Missing)
        .peekable();
    if rows.peek().is_none() {
        let words = match (view.loading, view.failed) {
            (true, _) => "Checking harnesses…",
            (_, true) => "Couldn't load harnesses",
            _ if is_here => crate::no_agent::TITLE,
            _ => "No coding agent found",
        };
        return vec![MenuEntry::item(menu_note(words))];
    }
    let rows = rows.map(|(harness, row)| {
        let id = harness.id.clone();
        let item = MenuItem::new(harness_label(&id))
            .key(format!("harness-{id}"))
            .lead(thing_in_icon_place(row_of(&id), k));
        let item = match picked {
            Some(picked) => item.checked(picked == id),
            None => item,
        };
        let fix = harness.fix_label().zip(harness.fix.as_ref()).filter(|_| is_here);
        if let Some((label, fix)) = fix {
            let line = fix.join(" ");
            let item = item.shortcut(format!("{} · {label}", row.hint));
            return MenuEntry::item(item.on_select(move |app: &mut App| app[&STORE].run_line(line.clone())));
        }
        let item = match row.enabled {
            true => item,
            false => item.shortcut(row.hint).disabled(true),
        };
        let pick = pick.clone();
        MenuEntry::item(item.on_select(move |app: &mut App| pick(app, &id)))
    });
    rows.collect()
}

/// What a project can open: an agent on the machine it starts them on, and a terminal or an agent on each other machine it
/// is on. With `to` they open beside a pane, whose machine comes first and has a terminal too.
pub fn entries(app: &App, project: &ProjectKey, to: Option<&Beside>, k: &Kit) -> Vec<MenuEntry> {
    let store = &app[&STORE];
    let on = to.map(|to| to.pane.environment_id());
    let Some((group, at)) = store.group_of(project).zip(store.start_place(project, on)) else {
        return vec![];
    };
    let places = group.members.iter().map(|member| &member.place);
    let (here, others): (Vec<_>, Vec<_>) = places.partition(|place| place.environment_id == at.environment_id);
    let here = here.into_iter().flat_map(|place| match to {
        Some(_) => on_machine(app, project, place, to, k),
        // The project's card has a button of its own for a terminal.
        None => {
            let heading = (!others.is_empty()).then(|| heading(place));
            let agents = agents(app, project, place, None, k);
            heading.into_iter().chain(agents).collect()
        }
    });
    let mut entries: Vec<MenuEntry> = here.collect();
    entries.extend(others.into_iter().map(|place| {
        let on = place.environment_id.as_str();
        let machine = MenuItem::new(machine_label(place))
            .key(format!("machine-{on}"))
            .icon(machine_icon(store.machine_kind(on)));
        MenuEntry::item(machine.submenu_entries(on_machine(app, project, place, to, k)))
    }));
    entries
}

/// What the project can open on one machine.
fn on_machine(
    app: &App,
    project: &ProjectKey,
    place: &EnvironmentPlace,
    to: Option<&Beside>,
    k: &Kit,
) -> Vec<MenuEntry> {
    let terminal = MenuItem::new("Terminal")
        .key("new-terminal")
        .icon(&icons::TERMINAL)
        .on_select({
            let (project, on, to) = (project.clone(), place.environment_id.clone(), to.cloned());
            move |app: &mut App| match to.clone() {
                Some(to) => app[&STORE].new_terminal_beside(to, &on),
                None => app[&STORE].new_terminal(&project, Some(&on), None),
            }
        });
    [MenuEntry::item(terminal), heading(place)]
        .into_iter()
        .chain(agents(app, project, place, to, k))
        .collect()
}

fn heading(place: &EnvironmentPlace) -> MenuEntry {
    MenuEntry::Label(match &place.label {
        Some(machine) => format!("Start an agent on {machine}"),
        None => "Start an agent".into(),
    })
}

/// The agents the project can start on one machine.
fn agents(app: &App, project: &ProjectKey, place: &EnvironmentPlace, to: Option<&Beside>, k: &Kit) -> Vec<MenuEntry> {
    let (project, on, to) = (project.clone(), place.environment_id.clone(), to.cloned());
    let start = move |app: &mut App, harness: &str| launch(app, &project, &on, harness, to.clone());
    harnesses(app, &place.environment_id, None, start, k)
}

/// Starts an agent in a tab of its own, or beside a pane.
fn launch(app: &mut App, project: &ProjectKey, environment_id: &str, harness: &str, to: Option<Beside>) {
    let failed = format!("Couldn't start {}", harness_label(harness));
    app[&STORE].launch_from_menu(project, environment_id, harness, to, failed);
}

/// Lets the person choose by typing what opens beside the pane with the keyboard: a terminal or an agent, on each machine
/// of the project.
pub fn split_with(app: &mut App, side: Side) {
    let store = &app[&STORE];
    let Some((group, to)) = store.group().zip(store.beside(side)) else {
        return;
    };
    let own = to.pane.environment_id();
    let mut places: Vec<&EnvironmentPlace> = group.members.iter().map(|member| &member.place).collect();
    places.sort_by_key(|place| own != place.environment_id);
    let is_on_others = places.len() > 1;
    let sections = places.into_iter().map(|place| {
        let machine = machine_label(place);
        let with_machine = |choice: Choice| {
            let name = machine.clone();
            match is_on_others {
                true => choice.words(&machine).end(move |_, k| {
                    text(name.as_str())
                        .font(TEXT_XS)
                        .color(k.ext::<Palette>().muted_foreground)
                }),
                false => choice,
            }
        };
        let view = harness_view(&store.snapshot().state, &place.environment_id);
        let ready = harness_rows(&view.harnesses).into_iter().filter(|row| row.enabled);
        let agents = ready.map(|row| {
            let (harness, on, to) = (row.harness.clone(), place.environment_id.clone(), to.clone());
            let id = format!("{on}-{harness}");
            let choice = Choice::new(id, harness_label(&row.harness), move |app, _| {
                let project = to.project.clone();
                launch(app, &project, &on, &harness, Some(to));
            });
            with_machine(choice.lead(move |_, k| thing_in_icon_place(row_of(&row.harness), k)))
        });
        let (on, to) = (place.environment_id.clone(), to.clone());
        let id = format!("{on}-terminal");
        let terminal = Choice::new(id, "Terminal", move |app, _| app[&STORE].new_terminal_beside(to, &on));
        let terminal = with_machine(terminal.lead(|_, _| icon(&icons::TERMINAL, SIZE_ICON)));
        let rows = [terminal].into_iter().chain(agents).collect();
        (machine.clone(), rows)
    });
    let choices = Choices {
        own: match side {
            Side::Down => DOWN_WITH,
            _ => RIGHT_WITH,
        },
        asks: "Open a terminal or an agent beside this pane",
        sections: sections.collect(),
    };
    choose(app, choices);
}
