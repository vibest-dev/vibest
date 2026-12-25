//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/start.rs at 03220b032; changed: Rune's elements
//! and menus, and a session that starts is a job that a tick takes the answer of.
//!
//! The start page of a project: what to ask an agent, which one, and on which machine.

use std::collections::HashMap;

use rune::{Cx, El, TextEdit, Tx, col, icon, row, text};
use rune_kit::{
    Button, ButtonVariant, ControlSize, IconButton, IconButtonVariant, Kit, KitCx as _, MenuEntry, MenuItem, TextArea,
};
use vibest_api::Error;
use vibest_client::store::{STORE, Store, Task};
use vibest_client::work::Job;
use vibest_kernel::App;
use vibest_state::groups::ProjectGroup;
use vibest_state::harness::harness_view;
use vibest_state::project_page::StartPlace;
use vibest_state::start::{chosen_harness, first_prompt, names, short_path, switch_draft, with_task};
use vibest_ui::apps::{self, harness_label, row_of};
use vibest_ui::icons;
use vibest_ui::parts::{machine_icon, working_mark};
use vibest_ui::style::{CARD_INSET_X, CARD_INSET_Y, CHROME_ICON, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS, TITLE};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;

use crate::{MenuOf, PANES, new_menu, opens};

/// The box for the task.
pub const TASK: &str = "start-task";
const WIDTH: f32 = 720.0;
const INSET: f32 = 16.0;
const TILE: f32 = 24.0;
const CARET: f32 = 12.0;
const ROWS: usize = 3;
const MAX_ROWS: usize = 12;

#[derive(Default)]
pub struct Start {
    task: TextEdit,
    /// What was typed for a project and not sent.
    drafts: HashMap<String, String>,
    /// The issue, the pull request or the branch that a project's text was begun for.
    begun: HashMap<String, Task>,
    /// The project the box has the draft of.
    project: Option<String>,
    is_shown: bool,
    /// The harness the person chose last.
    picked: Option<String>,
    /// Why the last start did not work.
    note: Option<String>,
    starting: Vec<Starting>,
}

/// A session that is being started.
struct Starting {
    project: String,
    harness: String,
    job: Job<Result<(), Error>>,
}

impl Start {
    fn write(&mut self, words: String) {
        let focused = self.task.focused;
        self.task = TextEdit::new(words);
        self.task.focused = focused;
    }
}

/// Takes the answers of the sessions that started, and the draft of the project whose start page is on screen.
pub fn poll(app: &mut App, tx: &mut Tx) -> bool {
    let mut has_changed = false;
    while let Some(at) = app[&PANES].start.starting.iter().position(|each| each.job.is_ready()) {
        let mut started = app[&PANES].start.starting.remove(at);
        if let Some(answer) = started.job.take() {
            take(&mut app[&PANES].start, &started, answer);
        }
        has_changed = true;
    }
    let has_task = app[&STORE].has_task();
    let task = has_task.then(|| app[&STORE].take_task()).flatten();
    let store = &app[&STORE];
    let project = store.start().and(store.group()).map(|group| group.key.clone());
    let start = &app[&PANES].start;
    let was_shown = start.is_shown;
    if task.is_none() && was_shown == project.is_some() && (project.is_none() || start.project == project) {
        return has_changed;
    }
    let start = &mut app[&PANES].start;
    start.is_shown = project.is_some();
    let Some(project) = project else { return true };
    if start.project.as_ref() != Some(&project) {
        let typed = std::mem::take(&mut start.task.text);
        let draft = switch_draft(&mut start.drafts, start.project.as_deref(), &typed, &project);
        start.write(draft);
        start.project = Some(project);
        start.note = None;
    }
    let is_asked = task.is_some();
    if let Some((task, project)) = task.zip(start.project.clone()) {
        let before = start.begun.get(&project).map(|before| before.words.as_str());
        let draft = with_task(&start.task.text, before, &task.words);
        start.write(draft);
        start.begun.insert(project, task);
    }
    // One that comes by itself leaves the keyboard to the field in use.
    let is_typing = tx.focused().is_some_and(|field| tx.input_caret(field).is_some());
    if is_asked || !was_shown && !is_typing {
        tx.focus_when_shown(TASK, false);
    }
    true
}

fn take(start: &mut Start, started: &Starting, answer: Result<(), Error>) {
    let is_on_screen = start.project.as_ref() == Some(&started.project);
    match answer {
        Ok(()) => {
            start.drafts.remove(&started.project);
            start.begun.remove(&started.project);
            if is_on_screen {
                start.write(String::new());
            }
        }
        Err(error) if is_on_screen => {
            let harness = harness_label(&started.harness);
            start.note = Some(format!("Couldn't start {harness}: {}", error.message()));
        }
        Err(_) => {}
    }
}

/// The harness that starts: the one the person chose last, when it can on the page's machine.
fn chosen(app: &App) -> Option<String> {
    let store = &app[&STORE];
    let view = harness_view(&store.snapshot().state, &store.start()?.environment_id);
    let picked = app[&PANES].start.picked.as_deref();
    Some(chosen_harness(&view.harnesses, picked)?.id.clone())
}

fn send(app: &mut App) {
    let store = &app[&STORE];
    let page = store.group().zip(store.start()).filter(|_| store.starting().is_none());
    let page = page.map(|(group, at)| (group.key.clone(), at.environment_id.clone()));
    let Some(((project, on), harness)) = page.zip(chosen(app)) else {
        return;
    };
    let typed = app[&PANES].start.task.text.clone();
    let begun = app[&PANES].start.begun.get(&project);
    let begun = begun.filter(|task| task.name.split(' ').next().is_some_and(|what| names(&typed, what)));
    let begun = begun.cloned();
    let job = app[&STORE].launch(&project, &on, &harness, first_prompt(&typed), begun);
    let start = &mut app[&PANES].start;
    start.note = None;
    start.starting.extend(job.map(|job| Starting { project, harness, job }));
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let page = col().px(INSET).center();
    let store = &app[&STORE];
    let Some((group, at)) = store.group().zip(store.start()) else {
        return page;
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let start = &app[&PANES].start;
    let view = harness_view(&store.snapshot().state, &at.environment_id);
    let chosen = chosen(app);
    let failed = view.failed.then(|| "Couldn't load harnesses".to_string());
    let status = match store.starting() {
        Some(harness) => Some(format!("Starting {}…", harness_label(harness))),
        None if view.loading => Some("Loading harnesses…".into()),
        None if chosen.is_none() && !view.harnesses.is_empty() => {
            let programs = view.harnesses.iter().map(|h| harness_label(&h.id)).collect::<Vec<_>>();
            Some(format!(
                "Install one of these programs and sign in to it: {}.",
                programs.join(", ")
            ))
        }
        None => None,
    };
    let (says, tone) = match start.note.clone().or(failed) {
        Some(problem) => (Some(problem), p.blocked),
        None => (status, p.dim),
    };
    let says = says.map(|says| {
        let says = text(says).font(META).color(tone).wrap().w_full();
        says.key("start-says")
    });
    let task = TextArea::new(&start.task)
        .label("Task")
        .placeholder("What should the agent do?")
        .auto_grow(ROWS, MAX_ROWS)
        .plain()
        .width(None)
        .on_edit(|app: &mut App| &mut app[&PANES].start.task)
        .on_submit(|app: &mut App, _: &mut Tx| send(app))
        .build(&k);
    let is_starting = store.starting().is_some();
    let arrow = match is_starting {
        true => IconButton::from_el(working_mark(&p)),
        false => IconButton::new(&icons::ARROW_UP),
    };
    let arrow = arrow
        .variant(IconButtonVariant::Contrast)
        .help("Send")
        .disabled(is_starting || chosen.is_none())
        .on_press(send)
        .build(&k);
    let task = row()
        .w_full()
        .items_end()
        .gap(INLINE_GAP)
        .px(CARD_INSET_X)
        .py(CARD_INSET_Y)
        .radius(RADIUS)
        .border(1.0, p.border)
        .child(task.key(TASK).grow(1.0).shrink().min_w(0.0))
        .child(arrow.key("start-send"));
    let harness = (!view.harnesses.is_empty()).then(|| harness_picker(app, chosen.as_deref(), &k));
    let choices = row()
        .gap(INLINE_GAP_TIGHT)
        .children(harness)
        .children(machine_picker(app, group, at, &k));
    page.child(
        col()
            .w_full()
            .max_w(WIDTH)
            .gap(INLINE_GAP)
            .child(heading(app, group, at, &p))
            .child(task)
            .child(choices)
            .children(says),
    )
}

/// The project, and the folder the session starts in.
fn heading(app: &App, group: &ProjectGroup, at: &StartPlace, p: &Palette) -> El {
    let store = &app[&STORE];
    let mut members = group.members.iter();
    let here = members.find(|member| member.place.environment_id == at.environment_id);
    let home = store.cores().home().unwrap_or_default();
    let folder = here.map(|member| short_path(&member.project.project.directory, &home.to_string_lossy()));
    let quiet = |words: &str| text(words).font(META).color(p.dim).truncate();
    row()
        .w_full()
        .pb(INLINE_GAP_TIGHT)
        .gap(INLINE_GAP)
        .center_y()
        .child(project_tile(
            app,
            &group.name,
            store.project_color(group),
            store.favicon(group),
            TILE,
        ))
        .child(text(group.label.as_str()).font(TITLE).color(p.foreground))
        .children(group.machine.as_deref().map(quiet))
        .children(folder.map(|folder| quiet(&folder).grow(1.0).shrink().min_w(0.0)))
}

/// A button that says what is chosen and opens the menu to choose another.
fn picker(app: &App, of: MenuOf, name: &str, label: &str, button: Button, k: &Kit) -> El {
    let button = button
        .variant(ButtonVariant::GhostMuted)
        .control_size(ControlSize::Small)
        .trailing_with(|ink| icon(&icons::CHEVRON_DOWN, CARET).color(ink))
        .build(k);
    opens(app, of, button.key(name).label(label), k)
}

fn harness_picker(app: &App, chosen: Option<&str>, k: &Kit) -> El {
    let name = chosen.map_or("Choose a program", harness_label);
    let button = Button::new(name);
    let button = match chosen {
        Some(harness) => button.leading(apps::tile(row_of(harness), CHROME_ICON, None, k)),
        None => button,
    };
    let label = format!("Choose harness: {name}");
    picker(app, MenuOf::Harness, "start-harness", &label, button, k)
}

/// The harnesses of the page's machine, to pick one.
pub fn harnesses(app: &App, k: &Kit) -> Vec<MenuEntry> {
    let Some(at) = app[&STORE].start() else { return vec![] };
    let pick = |app: &mut App, harness: &str| app[&PANES].start.picked = Some(harness.into());
    let chosen = chosen(app).unwrap_or_default();
    new_menu::harnesses(app, &at.environment_id, Some(&chosen), pick, k)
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
    Some(picker(app, MenuOf::Machine, "start-place", &label, button, k))
}

/// The machines the project on screen is on.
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
