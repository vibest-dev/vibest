//! The workflows that the conversation in use has started, on Overview, and what both pages of a run share.

use std::collections::HashSet;

use rune::{El, Tx, col, row, text};
use vibest_client::store::{STORE, Store};
use vibest_client::workflows::Workflows;
use vibest_kernel::{App, Slot};
use vibest_state::identity::RowId;
use vibest_state::model::Session;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{PanelFile, WorkflowRef};
use vibest_state::workflow::{Run, RunWords as _, Status, Step, StepState, counts};
use vibest_ui::messages;
use vibest_ui::parts::{raised, section_label, step_mark, step_tone};
use vibest_ui::style::{INLINE_GAP, LIST_ROW_HEIGHT, RADIUS_SM, SIZE_ICON, SPACING_1, TEXT_SM, TEXT_XS};
use vibest_ui::theme::Palette;

/// So many runs show until the person asks for the rest.
const FIRST_RUNS: usize = 3;

pub(crate) static WORKFLOWS: Slot<Workflows> = Slot::new();
#[derive(Clone, PartialEq, Eq, Hash)]
pub(crate) enum Unfolded {
    Step(String),
    Runs(RowId),
}

pub(crate) static UNFOLDED: Slot<HashSet<Unfolded>> = Slot::new();

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let has_news = app[&WORKFLOWS].has_news(&app[&STORE]);
    if has_news {
        let owner = app[&STORE].group().map(|group| group.key.clone());
        if vibest_ui::reading::is_scrolled(app, owner, "overview") {
            tx.keep_on_screen("overview-needs-you");
        }
        let mut workflows = std::mem::take(&mut app[&WORKFLOWS]);
        let refused = workflows.poll(&app[&STORE]);
        app[&WORKFLOWS] = workflows;
        for why in refused {
            messages::failed(app, "Couldn't stop the workflow", why, tx);
        }
    }
    has_news
}

pub(crate) fn toggle(app: &mut App, key: &Unfolded) {
    let unfolded = &mut app[&UNFOLDED];
    if !unfolded.remove(key) {
        unfolded.insert(key.clone());
    }
}

pub(crate) fn agent<'s>(store: &'s Store, environment_id: &str, session_id: &str) -> Option<&'s Session> {
    let state = &store.snapshot().state;
    let mut sessions = state.sessions.iter();
    let live = sessions.find(|session| session.is(environment_id, session_id));
    // An agent of a workflow is stopped once it has handed in its output.
    live.or_else(|| {
        state
            .earlier
            .get(&RowId::session(environment_id, session_id))
            .map(AsRef::as_ref)
    })
}

pub(crate) fn step_state(store: &Store, environment_id: &str, step: &Step) -> StepState {
    let id = step.session_id.as_deref();
    StepState::of(step, id.and_then(|id| agent(store, environment_id, id)))
}

pub(crate) fn run_state(status: Status) -> StepState {
    match status {
        Status::Running => StepState::Working,
        Status::Completed => StepState::Done,
        Status::Failed => StepState::Failed,
        Status::Stopped => StepState::Stopped,
    }
}

/// How many steps of a run stand how, each count in its colour where it asks for a look.
pub(crate) fn counted(store: &Store, environment_id: &str, run: &Run, p: &Palette) -> El {
    let states: Vec<StepState> = run
        .steps
        .iter()
        .map(|step| step_state(store, environment_id, step))
        .collect();
    let said = counts(&states)
        .into_iter()
        .enumerate()
        .flat_map(|(at, (state, words))| {
            let color = match state {
                StepState::Failed | StepState::NeedsYou => step_tone(state, p),
                _ => p.muted_foreground,
            };
            let dot = (at > 0).then(|| {
                let dot = text("·").font(TEXT_XS).color(p.muted_foreground);
                dot.key(format!("dot-{state:?}"))
            });
            let words = text(words).font(TEXT_XS).color(color).key(format!("count-{state:?}"));
            dot.into_iter().chain([words])
        });
    row().gap(SPACING_1).children(said.collect::<Vec<_>>())
}

/// Opens the page of a run in a tab of the panel.
fn open_run(app: &mut App, at: &WorkflowRef) {
    let page = PanelFile {
        path: at.run_id.clone(),
        workflow: Some(at.clone().into()),
        ..PanelFile::default()
    };
    app[&STORE].open_item(PanelItem::File(page), false);
}

/// None where the conversation in use has started no run.
pub(crate) fn section(app: &App, p: &Palette) -> Option<El> {
    let store = &app[&STORE];
    let session = store.session()?;
    let environment_id = session.environment_id();
    let runs = app[&WORKFLOWS].of(environment_id, session.id());
    if runs.is_empty() {
        return None;
    }
    let key = Unfolded::Runs(session.key());
    let shown = match app[&UNFOLDED].contains(&key) {
        true => runs.len(),
        false => runs.len().min(FIRST_RUNS),
    };
    let now = app[&WORKFLOWS].time_on(environment_id);
    let rows = runs[..shown].iter().map(|run| line(store, environment_id, run, now, p));
    let hidden = runs.len() - shown;
    let more = (hidden > 0).then(|| {
        row()
            .key("overview-workflows-more")
            .w_full()
            .h(LIST_ROW_HEIGHT)
            .px(SPACING_1)
            .center_y()
            .radius(RADIUS_SM)
            .hover(p.accent)
            .focusable(true)
            .child(
                text(format!("Show {hidden} more"))
                    .font(TEXT_XS)
                    .color(p.muted_foreground),
            )
            .on_press(move |app: &mut App| toggle(app, &key))
    });
    let card = raised(col(), p)
        .w_full()
        .padding(SPACING_1)
        .children(rows)
        .children(more);
    Some(
        col()
            .key("overview-workflows")
            .w_full()
            .gap(SPACING_1)
            .child(section_label("Workflows", p.muted_foreground))
            .child(card),
    )
}

fn line(store: &Store, environment_id: &str, run: &Run, now: i64, p: &Palette) -> El {
    let state = run_state(run.status);
    let at = WorkflowRef {
        environment_id: environment_id.to_string(),
        run_id: run.workflow_run_id.clone(),
        creator_session_id: run.creator_session_id.to_string(),
        title: run.heading().to_string(),
    };
    let head = row()
        .w_full()
        .h(LIST_ROW_HEIGHT)
        .gap(INLINE_GAP)
        .center_y()
        .child(step_mark(state, p))
        .child(
            text(run.heading())
                .font(TEXT_SM)
                .color(p.foreground)
                .grow(1.0)
                .truncate(),
        )
        .child(text(state.word()).font(TEXT_XS).color(step_tone(state, p)))
        .child(text(run.took(now)).font(TEXT_XS).color(p.muted_foreground));
    let below = (run.status == Status::Running && !run.steps.is_empty()).then(|| {
        row()
            .w_full()
            .pl(SIZE_ICON + INLINE_GAP)
            .pb(SPACING_1)
            .child(counted(store, environment_id, run, p))
    });
    col()
        .key(format!("overview-workflow-{}", run.workflow_run_id))
        .label(run.heading())
        .w_full()
        .px(SPACING_1)
        .radius(RADIUS_SM)
        .hover(p.accent)
        .focusable(true)
        .child(head)
        .children(below)
        .on_press(move |app: &mut App| open_run(app, &at))
}
