//! From the present client, apps/vibest-desktop/crates/app/src/ui/settings/machines.rs at aa0908a79; changed: Rune's
//! elements, the rows are those of `rows`, and what is asked is a job that a tick takes the answer of.
//!
//! The Machines page: the machines whose projects are shown here. A machine is an environment of vibestd.

use rune::{El, Tx, row};
use rune_kit::{Kit, Menu, MenuItem, MenuState};
use serde_json::{Value, json};
use vibest_api::Error;
use vibest_api::types::{EnvironmentInfo, EnvironmentInfoKind, EnvironmentInfoStatus};
use vibest_client::cores::{self, Fix, Refusal};
use vibest_client::store::STORE;
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_state::machine_links::{
    Help, MachineCore, MachineLinkRow, advice, away, core_of, is_newer, machine_link_rows,
};
use vibest_state::model::{HERE, is_connected};
use vibest_ui::dialog::confirm;
use vibest_ui::feedback::copy_button;
use vibest_ui::look::for_menu;
use vibest_ui::messages;
use vibest_ui::parts::{icon_button, machine_icon, pill};
use vibest_ui::style::INLINE_GAP;

use crate::rows::Row;
use crate::{Group, add_machine, is_shown};

pub const NAME: &str = "Machines";

static KINDS: [(EnvironmentInfoKind, &str); 7] = [
    (EnvironmentInfoKind::Laptop, "Laptop"),
    (EnvironmentInfoKind::Desktop, "Desktop"),
    (EnvironmentInfoKind::MacMini, "Mac mini"),
    (EnvironmentInfoKind::MacStudio, "Mac Studio"),
    (EnvironmentInfoKind::Linux, "Linux"),
    (EnvironmentInfoKind::Server, "Server"),
    (EnvironmentInfoKind::Cloud, "Cloud"),
];

pub(crate) static MACHINES: Slot<Machines> = Slot::new();

/// The version of the herdr-core of this computer, or why there is none, and what it says of its machines.
type Core = (Result<String, Refusal>, Vec<Value>);

#[derive(Default)]
pub(crate) struct Machines {
    /// The page was on screen at the last tick.
    is_shown: bool,
    core: Option<Core>,
    reading: Option<Job<Core>>,
    fixing: Option<(Fix, Job<Result<String, String>>)>,
    /// The version of the newest herdr-core, once the person asked for it.
    newest: Option<String>,
    checking: Option<Job<Result<String, String>>>,
    asked: Vec<Asked>,
    icons: MenuState,
    /// The machine whose icon is being chosen.
    icons_of: String,
}

impl Machines {
    /// That there is a newer herdr-core stays true until it is updated; that there was none is asked again.
    fn forget_up_to_date(&mut self) {
        let has = self.core.as_ref().and_then(|(version, _)| version.as_ref().ok());
        let newest = self.newest.take();
        self.newest = newest.filter(|newest| has.is_some_and(|has| is_newer(newest, has)));
    }
}

/// What vibestd was asked about a machine, and has not answered yet.
struct Asked {
    id: String,
    name: String,
    verb: &'static str,
    /// The machine as it is after that; None when it is gone.
    job: Job<Result<Option<EnvironmentInfo>, Error>>,
}

pub fn page(app: &App, k: &Kit) -> Vec<Group> {
    let state = &app[&STORE].snapshot().state;
    let mut links = machine_link_rows(&state.environments);
    let core = app[&MACHINES].core.as_ref();
    let version = core.and_then(|(version, _)| version.as_deref().ok());
    let known = core.map_or(&[][..], |(_, known)| known);
    let here = state.local_environment_id.as_ref();
    let here = here.map(|id| here_row(app, id, k));
    let machines = state.environments.iter().flat_map(|environment| {
        let id = environment.environment_id.as_str();
        let at = links.iter().position(|link| link.environment_id == id);
        let link = at.map(|at| links.swap_remove(at));
        let core = core_of(environment, known, version);
        let stops = core
            .as_ref()
            .and_then(|core| stops(app, core, environment.name.as_str(), k));
        std::iter::once(machine_row(app, environment, link.as_ref(), core.as_ref(), k)).chain(stops)
    });
    let add = pill("Add…", false).on_press(add_machine::open);
    let add = Row::own("another-machine", "Another machine", add.build(k).key("add-machine"));
    let add = add.about("Over SSH, or with an invite code from it.");
    vec![(NAME, here.into_iter().chain(machines).chain([add]).collect())]
}

/// This computer, with its herdr-core and the button that helps it. "Update" is there only for a newer one.
fn here_row(app: &App, id: &str, k: &Kit) -> Row {
    let machines = &app[&MACHINES];
    let core = machines.core.as_ref().map(|(version, _)| version);
    let (says, fix) = match (&machines.fixing, core) {
        (Some((fix, _)), _) => (fix.doing().into(), None),
        (None, Some(Ok(version))) => match machines.newest.as_deref() {
            None => (format!("herdr-core {version}"), None),
            Some(newest) if is_newer(newest, version) => (
                format!("herdr-core {version} · {newest} is available"),
                Some(Fix::Update),
            ),
            Some(_) => (format!("herdr-core {version} · Up to date"), None),
        },
        (None, Some(Err(refusal))) => (refusal.why.clone(), Fix::of(refusal)),
        (None, None) => (String::new(), None),
    };
    let can_check = machines.fixing.is_none() && fix.is_none() && core.is_some_and(Result::is_ok);
    let check = can_check.then(|| {
        pill("Check for herdr-core updates", false)
            .disabled(machines.checking.is_some())
            .on_press(check_core)
            .build(k)
            .key("check-core-here")
    });
    let fix = fix.filter(|_| app[&STORE].cores().can_fix()).map(|fix| {
        pill(fix.label(), false)
            .on_press(move |app: &mut App| help_core(app, fix))
            .build(k)
            .key("fix-core-here")
    });
    let control = row()
        .center_y()
        .gap(INLINE_GAP)
        .child(icon_menu(app, id, k))
        .children(check)
        .children(fix);
    Row::own("machine-here", HERE, control).about(says)
}

/// What to do about a machine that ends the agents with the last login.
fn stops(app: &App, core: &MachineCore, machine: &str, k: &Kit) -> Option<Row> {
    let line = core.linger()?;
    let about = format!("Its server ends your programs with your last login. Run this on {machine} once:\n{line}");
    let name = format!("linger-{}", core.name);
    let copy = copy_button(app, &format!("copy-{name}"), "Copy command", line, k);
    Some(Row::own(name, "Its agents stop when you disconnect", copy).about(about))
}

/// The icon of a machine, which opens a menu with the others.
fn icon_menu(app: &App, environment_id: &str, k: &Kit) -> El {
    let machines = &app[&MACHINES];
    let glyph = machine_icon(app[&STORE].machine_kind(environment_id));
    let button = icon_button(glyph, "Choose its icon", false).build(k);
    let of = environment_id.to_string();
    let is_open = machines.icons.is_open() && machines.icons_of == of;
    Menu::new(icons_key(environment_id))
        .trigger(button.key(format!("machine-icon-{environment_id}")))
        .open(is_open)
        .on_toggle(move |app: &mut App| {
            let machines = &mut app[&MACHINES];
            machines.icons = MenuState::with_open(!is_open);
            machines.icons_of.clone_from(&of);
        })
        .build_trigger(k)
}

fn icons_key(environment_id: &str) -> String {
    format!("machine-icons-{environment_id}")
}

/// The open menu with the icons, over the page.
pub fn open_icons(app: &App, k: &Kit, over: &mut Vec<El>) {
    let machines = &app[&MACHINES];
    if !machines.icons.is_open() {
        return;
    }
    let now = app[&STORE].machine_kind(&machines.icons_of);
    let menu = Menu::new(icons_key(&machines.icons_of));
    let menu = KINDS.iter().fold(menu, |menu, (kind, label)| {
        let (of, kind) = (machines.icons_of.clone(), *kind);
        let item = MenuItem::new(*label).icon(machine_icon(kind)).checked(kind == now);
        menu.item(item.on_select(move |app: &mut App| app[&STORE].choose_machine_kind(&of, kind)))
    });
    menu.open_state(&machines.icons, |app: &mut App| &mut app[&MACHINES].icons)
        .build_overlay(&for_menu(k), over);
}

/// Where the machine is, how it is doing, and what helps.
fn about(
    environment: &EnvironmentInfo,
    link: Option<&MachineLinkRow>,
    help: Option<&Help>,
    core: Option<&MachineCore>,
) -> String {
    let status = match environment.status {
        EnvironmentInfoStatus::Connected => "Connected",
        EnvironmentInfoStatus::Unreachable => "Cannot be reached",
        _ => link.map_or("", |link| link.note),
    };
    let target = json!(environment.target);
    let address = target["destination"].as_str().unwrap_or("added with an invite code");
    let version = environment.version.as_ref().map(|version| format!("vibest {version}"));
    let core = core.map(|core| format!("herdr-core {}", core.version));
    let facts = [Some(status.to_string()), Some(address.to_string()), version, core];
    let facts = facts.into_iter().flatten().collect::<Vec<_>>().join(" · ");
    match help.map(|help| help.line.clone()).or_else(|| advice(environment)) {
        Some(helps) => format!("{facts}\n{helps}"),
        None => facts,
    }
}

fn machine_row(
    app: &App,
    environment: &EnvironmentInfo,
    link: Option<&MachineLinkRow>,
    core: Option<&MachineCore>,
    k: &Kit,
) -> Row {
    let is_connected = is_connected(environment);
    let help = link.and_then(MachineLinkRow::help);
    let help = help.or_else(|| core.filter(|_| is_connected)?.update());
    let about = about(environment, link, help.as_ref(), core);
    let (id, name) = (environment.environment_id.to_string(), environment.name.to_string());
    let is_asked = app[&MACHINES].asked.iter().any(|asked| asked.id == id);
    let help = help.map(|help| command(app, &format!("{}-{id}", help.name), &help.label, help.line, k));
    let machine = (id.clone(), name.clone());
    let connect = (!is_connected).then(|| {
        pill("Connect", false)
            .disabled(is_asked)
            .on_press(move |app: &mut App| connect(app, machine.clone()))
            .build(k)
            .key(format!("connect-{id}"))
    });
    let machine = (id.clone(), name.clone());
    let remove = pill("Remove", false)
        .disabled(is_asked)
        .on_press(move |app: &mut App| ask_remove(app, machine.clone()))
        .build(k)
        .key(format!("remove-{id}"));
    let control = row()
        .center_y()
        .gap(INLINE_GAP)
        .child(icon_menu(app, &id, k))
        .children(help)
        .children(connect)
        .child(remove);
    Row::own(format!("machine-{id}"), &name, control).about(about)
}

/// A command for the person: one button runs it in a terminal, the one beside it copies it.
pub fn command(app: &App, name: &str, label: &str, line: String, k: &Kit) -> El {
    let copy = copy_button(app, &format!("copy-{name}"), "Copy command", line.clone(), k);
    let run = pill(label, false).on_press(move |app: &mut App| {
        add_machine::close(app);
        app[&STORE].run_line(line.clone());
    });
    row()
        .center_y()
        .gap(INLINE_GAP)
        .child(run.build(k).key(name.to_string()))
        .child(copy)
}

/// The id and the name of a machine.
type Machine = (String, String);

fn connect(app: &mut App, (id, name): Machine) {
    let (client, machine) = (app[&STORE].client().clone(), id.clone());
    let job = app[&STORE]
        .work()
        .start(async move { client.environment_connect(&machine).await.map(Some) });
    let verb = "connect";
    app[&MACHINES].asked.push(Asked { id, name, verb, job });
}

fn ask_remove(app: &mut App, (id, name): Machine) {
    let title = format!("Remove {name}?");
    let words = "Its projects are no longer shown here. Nothing on the machine changes.";
    confirm(app, title, words, "Remove", move |app, _| {
        let (client, machine) = (app[&STORE].client().clone(), id.clone());
        let job = app[&STORE]
            .work()
            .start(async move { client.environment_remove(&machine).await.map(|()| None) });
        let verb = "remove";
        app[&MACHINES].asked.push(Asked { id, name, verb, job });
    });
}

/// Installs the herdr-core of this computer, starts it or updates it.
fn help_core(app: &mut App, fix: Fix) {
    let store = &app[&STORE];
    if let Some(job) = store.cores().fix(fix, store.work()) {
        app[&MACHINES].fixing = Some((fix, job));
    }
}

/// Asks which herdr-core is the newest.
fn check_core(app: &mut App) {
    let exec = app[&STORE].exec().clone();
    let job = app[&STORE].work().start(async move { cores::newest(&exec).await });
    let machines = &mut app[&MACHINES];
    (machines.newest, machines.checking) = (None, Some(job));
}

fn read_core(app: &mut App) {
    let cores = app[&STORE].cores().clone();
    let job = app[&STORE].work().start(async move {
        let version = cores.version().await;
        let known = cores.ask("machine.list", json!({})).await.unwrap_or_default();
        let known = known["machines"].as_array().cloned().unwrap_or_default();
        (version, known)
    });
    app[&MACHINES].reading = Some(job);
}

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let mut has_changed = false;
    let is_shown = is_shown(app, NAME);
    if app[&MACHINES].is_shown != is_shown {
        app[&MACHINES].is_shown = is_shown;
        if is_shown {
            app[&MACHINES].forget_up_to_date();
            read_core(app);
        }
        has_changed = true;
    }
    if app[&MACHINES].reading.as_ref().is_some_and(Job::is_ready) {
        let machines = &mut app[&MACHINES];
        machines.core = machines.reading.take().and_then(|mut job| job.take());
        has_changed = true;
    }
    if app[&MACHINES].checking.as_ref().is_some_and(Job::is_ready) {
        match app[&MACHINES].checking.take().and_then(|mut job| job.take()) {
            Some(Ok(newest)) => app[&MACHINES].newest = Some(newest),
            Some(Err(why)) => messages::failed(app, "Couldn't check for updates", why, tx),
            None => {}
        }
        has_changed = true;
    }
    if app[&MACHINES].fixing.as_ref().is_some_and(|(_, job)| job.is_ready()) {
        if let Some((fix, mut job)) = app[&MACHINES].fixing.take() {
            match job.take() {
                Some(Ok(version)) => messages::done(app, format!("herdr-core {version} is running"), tx),
                Some(Err(why)) => {
                    let failed = format!("Couldn't {} herdr-core", fix.label().to_lowercase());
                    messages::failed(app, failed, why, tx);
                }
                None => {}
            }
        }
        read_core(app);
        has_changed = true;
    }
    while let Some(at) = app[&MACHINES].asked.iter().position(|asked| asked.job.is_ready()) {
        let asked = app[&MACHINES].asked.swap_remove(at);
        tell(app, asked, tx);
        has_changed = true;
    }
    has_changed
}

/// Says how it went. The list of machines changes by itself.
fn tell(app: &mut App, asked: Asked, tx: &mut Tx) {
    let Asked {
        name, verb, mut job, ..
    } = asked;
    let why = match job.take() {
        Some(Ok(Some(environment))) if is_connected(&environment) => {
            return messages::done(app, format!("{name} is connected"), tx);
        }
        Some(Ok(Some(environment))) => {
            let environments = &app[&STORE].snapshot().state.environments;
            away(environments, &environment).unwrap_or_default()
        }
        Some(Ok(None)) | None => return,
        Some(Err(error)) => error.message(),
    };
    messages::failed(app, format!("Couldn't {verb} {name}"), why, tx);
}
