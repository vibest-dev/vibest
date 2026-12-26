//! The workflows that the conversation in use has started, on Overview, and what both pages of a run share.

use std::collections::HashSet;

use rune::{Color, El, Tx, col, icon, row, text};
use vibest_client::store::{STORE, Store};
use vibest_client::workflows::Workflows;
use vibest_kernel::{App, Slot};
use vibest_state::model::{Session, session_key};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{PanelFile, WorkflowRef};
use vibest_state::workflow::{Run, Status, Step, StepState, counts};
use vibest_ui::parts::{raised, section_label, working_mark};
use vibest_ui::style::{INLINE_GAP, RADIUS_XS, SIZE_ICON_SM, TEXT_SM, TEXT_XS};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, messages};

use crate::{CARD_PART_GAP, CARD_STACK_GAP};

/// So many runs show until the person asks for the rest.
const FIRST_RUNS: usize = 3;
const ROW: f32 = 28.0;

pub(crate) static WORKFLOWS: Slot<Workflows> = Slot::new();
/// The open steps by their ids, and the sessions whose runs all show by their keys.
pub(crate) static UNFOLDED: Slot<HashSet<String>> = Slot::new();

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let has_news = app[&WORKFLOWS].has_news(&app[&STORE]);
    if has_news {
        let mut workflows = std::mem::take(&mut app[&WORKFLOWS]);
        let refused = workflows.poll(&app[&STORE]);
        app[&WORKFLOWS] = workflows;
        for why in refused {
            messages::failed(app, "Couldn't stop the workflow", why, tx);
        }
    }
    has_news
}

pub(crate) fn toggle(app: &mut App, key: &str) {
    let unfolded = &mut app[&UNFOLDED];
    if !unfolded.remove(key) {
        unfolded.insert(key.to_string());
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
            .get(&session_key(environment_id, session_id))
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

pub(crate) fn tone(state: StepState, p: &Palette) -> Color {
    match state {
        StepState::Done => p.done,
        StepState::Failed => p.destructive,
        StepState::NeedsYou => p.blocked,
        StepState::Working => p.working,
        StepState::Stopped | StepState::Waiting => p.muted_foreground,
    }
}

/// Every sign takes the place of an icon: the moving dots are narrower by themselves.
pub(crate) fn mark(state: StepState, p: &Palette) -> El {
    let place = row().w(SIZE_ICON_SM).center();
    let glyph = match state {
        StepState::Working => return place.child(working_mark(p)),
        StepState::Done => &icons::CIRCLE_CHECK,
        StepState::Failed => &icons::STATUS_CANCELED,
        StepState::NeedsYou => &icons::ATTENTION,
        StepState::Stopped => &icons::MINUS,
        StepState::Waiting => &icons::STATUS_TODO,
    };
    place.child(icon(glyph, SIZE_ICON_SM).color(tone(state, p)))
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
                StepState::Failed | StepState::NeedsYou => tone(state, p),
                _ => p.dim,
            };
            let dot = (at > 0).then(|| text("·").font(TEXT_XS).color(p.dim).key(format!("dot-{state:?}")));
            let words = text(words).font(TEXT_XS).color(color).key(format!("count-{state:?}"));
            dot.into_iter().chain([words])
        });
    row().gap(CARD_PART_GAP).children(said.collect::<Vec<_>>())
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
    let key = session.key();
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
            .h(ROW)
            .px(INLINE_GAP)
            .center_y()
            .radius(RADIUS_XS)
            .hover(p.accent)
            .focusable(true)
            .child(text(format!("Show {hidden} more")).font(TEXT_XS).color(p.dim))
            .on_press(move |app: &mut App| toggle(app, &key))
    });
    let card = raised(col(), p)
        .w_full()
        .padding(CARD_PART_GAP)
        .children(rows)
        .children(more);
    Some(
        col()
            .key("overview-workflows")
            .w_full()
            .gap(CARD_STACK_GAP)
            .child(section_label("Workflows", p.muted_foreground))
            .child(card),
    )
}

fn line(store: &Store, environment_id: &str, run: &Run, now: i64, p: &Palette) -> El {
    let state = run_state(run.status);
    let at = WorkflowRef {
        environment_id: environment_id.to_string(),
        run_id: run.workflow_run_id.clone(),
        creator_session_id: run.creator_session_id.clone(),
        title: run.title().to_string(),
    };
    let head = row()
        .w_full()
        .h(ROW)
        .gap(INLINE_GAP)
        .center_y()
        .child(mark(state, p))
        .child(text(run.title()).font(TEXT_SM).color(p.foreground).grow(1.0).truncate())
        .child(text(state.word()).font(TEXT_XS).color(tone(state, p)))
        .child(text(run.took(now)).font(TEXT_XS).color(p.dim));
    let below = (run.status == Status::Running && !run.steps.is_empty()).then(|| {
        row()
            .w_full()
            .pl(SIZE_ICON_SM + INLINE_GAP)
            .pb(CARD_PART_GAP)
            .child(counted(store, environment_id, run, p))
    });
    col()
        .key(format!("overview-workflow-{}", run.workflow_run_id))
        .label(run.title())
        .w_full()
        .px(INLINE_GAP)
        .radius(RADIUS_XS)
        .hover(p.accent)
        .focusable(true)
        .child(head)
        .children(below)
        .on_press(move |app: &mut App| open_run(app, &at))
}
