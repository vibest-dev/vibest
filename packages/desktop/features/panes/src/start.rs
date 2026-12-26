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
use vibest_state::split_layout::SplitLayout;
use vibest_state::start::{chosen_harness, first_prompt, names, short_path, with_task};
use vibest_ui::apps::{self, harness_label, row_of};
use vibest_ui::icons;
use vibest_ui::parts::{faded, machine_icon, working_mark};
use vibest_ui::style::{
    BORDER_LINE, BUTTON_ICON_XS_ROUNDED, COMPOSER_HEIGHT, COMPOSER_PADDING, COMPOSER_ROUNDED, INLINE_GAP,
    INLINE_GAP_TIGHT, SIZE_ICON, SIZE_ICON_SM, SIZE_READ, SIZE_TILE, SPACING_4, TEXT_LG_SEMIBOLD, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;

use crate::projects::pane_key;
use crate::{MenuOf, PANES, new_menu, opens};

/// The box for the task.
pub const TASK: &str = "start-task";
const ROWS: usize = 3;
const MAX_ROWS: usize = 12;

#[derive(Default)]
pub struct Start {
    /// What was typed for each project and not sent.
    drafts: HashMap<String, Draft>,
    /// The projects whose start page is on screen.
    shown: Vec<String>,
    /// The harness the person chose last.
    picked: Option<String>,
    starting: Vec<Starting>,
}

#[derive(Default)]
struct Draft {
    task: TextEdit,
    /// The issue, the pull request or the branch that the text was begun for.
    begun: Option<Task>,
    /// Why the last start did not work.
    note: Option<String>,
}

/// A session that is being started.
struct Starting {
    project: String,
    harness: String,
    job: Job<Result<(), Error>>,
}

impl Start {
    fn draft(&mut self, project: &str) -> &mut Draft {
        self.drafts.entry(project.into()).or_default()
    }
}

impl Draft {
    fn write(&mut self, words: String) {
        let focused = self.task.focused;
        self.task = TextEdit::new(words);
        self.task.focused = focused;
    }
}

/// Takes the answers of the sessions that started, and what the start page in use is opened for.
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
    let projects = store.shown_projects();
    let projects = projects.iter().flat_map(SplitLayout::shown);
    let shown = projects.filter(|(project, _)| store.start_in(project).is_some());
    let shown: Vec<String> = shown.map(|(project, _)| project.to_string()).collect();
    if task.is_none() && app[&PANES].start.shown == shown {
        return has_changed;
    }
    let used = store.start().and(store.group()).map(|group| group.key.clone());
    let start = &mut app[&PANES].start;
    let before = std::mem::replace(&mut start.shown, shown.clone());
    for project in shown.iter().filter(|project| !before.contains(project)) {
        start.draft(project).note = None;
    }
    let Some(project) = used else { return true };
    let is_asked = task.is_some();
    if let Some(task) = task {
        let draft = start.draft(&project);
        let begun = draft.begun.as_ref().map(|before| before.words.as_str());
        let words = with_task(&draft.task.text, begun, &task.words);
        draft.write(words);
        draft.begun = Some(task);
    }
    // One that comes by itself leaves the keyboard to the field in use.
    let is_typing = tx.focused().is_some_and(|field| tx.input_caret(field).is_some());
    if is_asked || !before.contains(&project) && !is_typing {
        focus(&project, tx);
    }
    true
}

/// Gives the keyboard to the box of a project's start page, as soon as that is drawn.
pub fn focus(project: &str, tx: &mut Tx) {
    tx.focus_when_shown_in(pane_key(project), TASK, false);
}

fn take(start: &mut Start, started: &Starting, answer: Result<(), Error>) {
    let draft = start.draft(&started.project);
    match answer {
        Ok(()) => {
            draft.write(String::new());
            draft.begun = None;
        }
        Err(error) => {
            let harness = harness_label(&started.harness);
            draft.note = Some(format!("Couldn't start {harness}: {}", error.message()));
        }
    }
}

/// The harness that starts: the one the person chose last, when it can on this machine.
fn chosen(app: &App, on: &str) -> Option<String> {
    let view = harness_view(&app[&STORE].snapshot().state, on);
    let picked = app[&PANES].start.picked.as_deref();
    Some(chosen_harness(&view.harnesses, picked)?.id.clone())
}

fn send(app: &mut App, project: &str) {
    let store = &app[&STORE];
    let at = store.start_in(project).filter(|_| store.starting_in(project).is_none());
    let on = at.map(|at| at.environment_id.clone());
    let Some((on, harness)) = on.and_then(|on| Some((on.clone(), chosen(app, &on)?))) else {
        return;
    };
    let draft = app[&PANES].start.draft(project);
    draft.note = None;
    let typed = draft.task.text.clone();
    let begun = draft.begun.clone();
    let begun = begun.filter(|task| task.name.split(' ').next().is_some_and(|what| names(&typed, what)));
    let job = app[&STORE].launch(project, &on, &harness, first_prompt(&typed), begun);
    let project = project.to_string();
    let starting = &mut app[&PANES].start.starting;
    starting.extend(job.map(|job| Starting { project, harness, job }));
}

pub fn view(app: &App, cx: &mut Cx<App>, group: &ProjectGroup, at: &StartPlace) -> El {
    let page = col().px(SPACING_4).center();
    let store = &app[&STORE];
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let empty = Draft::default();
    let draft = app[&PANES].start.drafts.get(&group.key).unwrap_or(&empty);
    let view = harness_view(&store.snapshot().state, &at.environment_id);
    let chosen = chosen(app, &at.environment_id);
    let failed = view.failed.then(|| "Couldn't load harnesses".to_string());
    let starting = store.starting_in(&group.key);
    let status = match starting {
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
    let (says, tone) = match draft.note.clone().or(failed) {
        Some(problem) => (Some(problem), p.destructive_foreground),
        None => (status, p.muted_foreground),
    };
    let says = says.map(|says| {
        let says = text(says).font(TEXT_XS).color(tone).wrap().w_full();
        says.key("start-says")
    });
    let (edited, submitted, sent) = (group.key.clone(), group.key.clone(), group.key.clone());
    let task = TextArea::new(&draft.task)
        .label("Task")
        .placeholder("What should the agent do?")
        .auto_grow(ROWS, MAX_ROWS)
        .plain()
        .width(None)
        .on_edit(move |app: &mut App| &mut app[&PANES].start.draft(&edited).task)
        .on_submit(move |app: &mut App, _: &mut Tx| send(app, &submitted))
        .build(&k);
    let is_starting = starting.is_some();
    let arrow = match is_starting {
        true => IconButton::from_el(working_mark(&p)),
        false => IconButton::new(&icons::ARROW_UP),
    };
    let arrow = arrow
        .variant(IconButtonVariant::Contrast)
        .skin_with(faded)
        .help("Send")
        .control_size(ControlSize::Large)
        .disabled(is_starting || chosen.is_none())
        .on_press(move |app: &mut App| send(app, &sent))
        .build(&k)
        .radius(BUTTON_ICON_XS_ROUNDED);
    let task = row()
        .w_full()
        .items_end()
        .gap(INLINE_GAP)
        .min_h(COMPOSER_HEIGHT)
        .padding(COMPOSER_PADDING)
        .radius(COMPOSER_ROUNDED)
        .border(BORDER_LINE, p.input)
        .fill(p.raised)
        .child(task.key(TASK).grow(1.0).shrink().min_w(0.0))
        .child(arrow.key("start-send"));
    let harness = (!view.harnesses.is_empty()).then(|| harness_picker(app, group, chosen.as_deref(), &k));
    let choices = row()
        .gap(INLINE_GAP_TIGHT)
        .children(harness)
        .children(machine_picker(app, group, at, &k));
    page.child(
        col()
            .w_full()
            .max_w(SIZE_READ)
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
    let quiet = |words: &str| text(words).font(TEXT_XS).color(p.muted_foreground).truncate();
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
            SIZE_TILE,
        ))
        .child(text(group.label.as_str()).font(TEXT_LG_SEMIBOLD).color(p.foreground))
        .children(group.machine.as_deref().map(quiet))
        .children(folder.map(|folder| quiet(&folder).grow(1.0).shrink().min_w(0.0)))
}

/// A button that says what is chosen and opens the menu to choose another.
fn picker(app: &App, group: &ProjectGroup, of: MenuOf, name: &str, label: &str, button: Button, k: &Kit) -> El {
    let button = button
        .variant(ButtonVariant::GhostMuted)
        .control_size(ControlSize::Small)
        .trailing_with(|ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink))
        .build(k);
    opens(
        app,
        &group.key,
        app[&STORE].focused_row(&group.key),
        of,
        button.key(name).label(label),
        k,
    )
}

fn harness_picker(app: &App, group: &ProjectGroup, chosen: Option<&str>, k: &Kit) -> El {
    let name = chosen.map_or("Choose a program", harness_label);
    let button = Button::new(name);
    let button = match chosen {
        Some(harness) => button.leading(apps::tile(row_of(harness), SIZE_ICON, None, k)),
        None => button,
    };
    let label = format!("Choose harness: {name}");
    picker(app, group, MenuOf::Harness, "start-harness", &label, button, k)
}

/// The harnesses of the machine of the start page in use, to pick one.
pub fn harnesses(app: &App, k: &Kit) -> Vec<MenuEntry> {
    let Some(at) = app[&STORE].start() else { return vec![] };
    let pick = |app: &mut App, harness: &str| app[&PANES].start.picked = Some(harness.into());
    let chosen = chosen(app, &at.environment_id).unwrap_or_default();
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
