//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/new_menu.rs at 03220b032; changed: Rune's menus,
//! whose items have their own keys.
//!
//! The menu of the button that adds a tab: a terminal and the agents a project can start, on each of its machines. The
//! start page picks from the same list of harnesses, and a pane opens the same beside it.

use rune::{icon, text};
use rune_kit::{Kit, MenuEntry, MenuItem};
use vibest_client::store::{Beside, STORE};
use vibest_kernel::App;
use vibest_state::harness::harness_view;
use vibest_state::model::EnvironmentPlace;
use vibest_state::split_layout::{Side, environment_of};
use vibest_state::start::harness_rows;
use vibest_ui::apps::{harness_label, row_of, tile};
use vibest_ui::choose::{Choice, Choices, choose};
use vibest_ui::icons;
use vibest_ui::parts::{machine_icon, menu_note};
use vibest_ui::style::{CHROME_ICON, META};
use vibest_ui::theme::Palette;

/// The commands that open the list of [`split_with`].
pub const RIGHT_WITH: &str = "pane.split-right-with";
pub const DOWN_WITH: &str = "pane.split-down-with";

/// A machine's name in a menu.
pub fn machine_label(place: &EnvironmentPlace) -> String {
    place.label.clone().unwrap_or_else(|| "This machine".into())
}

/// The harnesses of a machine. A click or its number picks one, and `picked` has a tick. One that cannot start says why,
/// and runs the command that helps when that is known and the machine is this one.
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
    if view.harnesses.is_empty() {
        let words = match (view.loading, view.failed) {
            (true, _) => "Checking harnesses…",
            (_, true) => "Couldn't load harnesses",
            _ => "No harnesses found",
        };
        return vec![MenuEntry::item(menu_note(words))];
    }
    let rows = view.harnesses.iter().zip(harness_rows(&view.harnesses));
    let rows = rows.map(|(harness, row)| {
        let id = harness.id.clone();
        let item = MenuItem::new(harness_label(&id))
            .key(format!("harness-{id}"))
            .lead(tile(row_of(&id), CHROME_ICON, None, k));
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
        let item = match row.hint.chars().next().filter(|_| row.enabled) {
            Some(number) => item.access_key(number),
            None => item,
        };
        let pick = pick.clone();
        let item = item.shortcut(row.hint).disabled(!row.enabled);
        MenuEntry::item(item.on_select(move |app: &mut App| pick(app, &id)))
    });
    rows.collect()
}

/// What a project can open: a terminal or an agent on the machine it starts them on, the same on each other machine it is
/// on, and the start page. With `to` they open beside a pane, whose machine comes first.
pub fn entries(app: &App, project: &str, to: Option<&Beside>, k: &Kit) -> Vec<MenuEntry> {
    let store = &app[&STORE];
    let on = to.and_then(|to| environment_of(&to.pane));
    let Some((group, at)) = store.group_of(project).zip(store.start_place(project, on)) else {
        return vec![];
    };
    let places = group.members.iter().map(|member| &member.place);
    let (here, others): (Vec<_>, Vec<_>) = places.partition(|place| place.environment_id == at.environment_id);
    let here = here
        .into_iter()
        .flat_map(|place| on_machine(app, project, place, to, k));
    let mut entries: Vec<MenuEntry> = here.collect();
    entries.extend(others.into_iter().map(|place| {
        let on = place.environment_id.as_str();
        let machine = MenuItem::new(machine_label(place))
            .key(format!("machine-{on}"))
            .icon(machine_icon(store.machine_kind(on)));
        MenuEntry::item(machine.submenu_entries(on_machine(app, project, place, to, k)))
    }));
    if to.is_some() {
        return entries;
    }
    let task = MenuItem::new("Start with a task…")
        .key("start-with-task")
        .icon(&icons::SQUARE_PEN)
        .on_select({
            let project = project.to_string();
            move |app: &mut App| app[&STORE].open_start(&project, None)
        });
    let keys = app.keys_of("session.new");
    let task = match keys.first().map(|keys| keys.chords()) {
        Some([key]) => task.shortcut(key.to_string()),
        _ => task,
    };
    entries.extend([MenuEntry::Separator, MenuEntry::item(task)]);
    entries
}

/// What the project can open on one machine.
fn on_machine(app: &App, project: &str, place: &EnvironmentPlace, to: Option<&Beside>, k: &Kit) -> Vec<MenuEntry> {
    let (project, on) = (project.to_string(), place.environment_id.clone());
    let terminal = MenuItem::new("Terminal")
        .key("new-terminal")
        .icon(&icons::TERMINAL)
        .shortcut("T")
        .access_key('t')
        .on_select({
            let (project, on, to) = (project.clone(), on.clone(), to.cloned());
            move |app: &mut App| match to.clone() {
                Some(to) => app[&STORE].new_terminal_beside(to, &on),
                None => app[&STORE].new_terminal(&project, Some(&on), None),
            }
        });
    let agents = MenuEntry::Label(match &place.label {
        Some(machine) => format!("Start an agent on {machine}"),
        None => "Start an agent".into(),
    });
    let to = to.cloned();
    let start = move |app: &mut App, harness: &str| launch(app, &project, &on, harness, to.clone());
    let harnesses = harnesses(app, &place.environment_id, None, start, k);
    [MenuEntry::item(terminal), agents]
        .into_iter()
        .chain(harnesses)
        .collect()
}

/// Starts an agent in a tab of its own, or beside a pane.
fn launch(app: &mut App, project: &str, environment_id: &str, harness: &str, to: Option<Beside>) {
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
    let own = environment_of(&to.pane);
    let mut places: Vec<&EnvironmentPlace> = group.members.iter().map(|member| &member.place).collect();
    places.sort_by_key(|place| own != Some(place.environment_id.as_str()));
    let is_on_others = places.len() > 1;
    let sections = places.into_iter().map(|place| {
        let machine = machine_label(place);
        let with_machine = |choice: Choice| {
            let name = machine.clone();
            match is_on_others {
                true => choice
                    .words(&machine)
                    .end(move |_, k| text(name.as_str()).font(META).color(k.ext::<Palette>().dim)),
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
            with_machine(choice.lead(move |_, k| tile(row_of(&row.harness), CHROME_ICON, None, k)))
        });
        let (on, to) = (place.environment_id.clone(), to.clone());
        let id = format!("{on}-terminal");
        let terminal = Choice::new(id, "Terminal", move |app, _| app[&STORE].new_terminal_beside(to, &on));
        let terminal = with_machine(terminal.lead(|_, _| icon(&icons::TERMINAL, CHROME_ICON)));
        let rows = [terminal].into_iter().chain(agents).collect();
        (machine.clone(), rows)
    });
    let choices = Choices {
        own: match side {
            Side::Down => DOWN_WITH,
            _ => RIGHT_WITH,
        },
        heard: &[RIGHT_WITH, DOWN_WITH],
        asks: "Open a terminal or an agent beside this pane",
        sections: sections.collect(),
    };
    choose(app, choices);
}
