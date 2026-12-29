//! The page of one run of a workflow in a tab of its own: how it stands, what came out of it, and its steps in the groups
//! that ran together, each of which opens in place.

use rune::{Cx, El, Tx, col, row, spacer, text};
use rune_kit::markdown::{Block, parse};
use rune_kit::{Kit, KitCx as _};
use serde_json::Value;
use vibest_client::prose_files::scope_workflow;
use vibest_client::store::{STORE, Store};
use vibest_kernel::App;
use vibest_state::model::{environment_down, is_disconnected, millis};
use vibest_state::panel_tabs::{PanelTab, WorkflowRef};
use vibest_state::workflow::{
    Piece, Row, Run, RunWords as _, Status, Step, StepState, StepWords as _, clock, groups, pieces, plain_error,
    records,
};
use vibest_ui::dialog;
use vibest_ui::markdown_files::{self, Layout};
use vibest_ui::parts::{chevron, icon_button, pane_text, pill, step_mark, step_tone, written};
use vibest_ui::prose::{markdown, selectable};
use vibest_ui::style::{
    BORDER_LINE, CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS_MD, SIZE_ICON, SIZE_READ, SIZE_TILE_SM,
    SIZE_TOOLBAR, SPACING_3, SPACING_4, TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{apps, icons};

use crate::agents::can_open;
use crate::workflows::{UNFOLDED, Unfolded, WORKFLOWS, agent, counted, run_state, step_state, toggle};
use crate::{scrolls, unread_tone};

/// How wide the names of a record are.
const NAMES: f32 = 88.0;
const AGE: f32 = 52.0;
/// What a column of a Markdown table takes beside its words.
const CELL_PAD: f32 = 24.0;

/// What the parts of the page have in common.
struct Page<'a> {
    app: &'a App,
    at: &'a WorkflowRef,
    /// How wide the page was drawn the last time.
    room: f32,
    /// Visible height of the workflow pane.
    height: f32,
    /// Until when the times go.
    now: i64,
    k: &'a std::rc::Rc<Kit>,
    p: &'a Palette,
}

pub fn view(app: &App, cx: &mut Cx<App>, at: &WorkflowRef) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let body_key = format!("workflow-body-{}", at.run_id);
    let room_key = format!("workflow-room-{}", at.run_id);
    let room = cx.layout_size(&body_key).map_or(SIZE_READ, |[width, _]| width);
    let height = cx.layout_size(&room_key).map_or(640.0, |[_, height]| height);
    let workflows = &app[&WORKFLOWS];
    let Some(run) = workflows.run(at) else {
        // A machine that is gone is not read: it says so, rather than that it loads.
        let down = environment_down(&app[&STORE].snapshot().state, &at.environment_id);
        let words = match down.as_deref().or_else(|| workflows.problem(at)) {
            Some(why) => pane_text(why, unread_tone(app, &at.environment_id, &p)),
            None => pane_text("Loading workflow…", p.muted_foreground),
        };
        return col().w_full().child(bar(&k).px(EDGE)).child(words);
    };
    let page = Page {
        app,
        at,
        room,
        height,
        now: workflows.time_on(&at.environment_id),
        k: &k,
        p: &p,
    };
    let body = col()
        .key(body_key)
        .w_full()
        .max_w(SIZE_READ)
        .gap(SPACING_4)
        .pt(INLINE_GAP_TIGHT)
        .pb(SPACING_4)
        .child(page.head(run))
        .children(page.result(run).map(|result| result.key("workflow-outcome")))
        .children((!run.steps.is_empty()).then(|| page.steps(run).key("workflow-steps")));
    let body = scrolls(
        app,
        &format!("workflow-page-{}", at.run_id),
        col().label(run.heading()).child(body),
        &k,
    );
    col()
        .key(room_key)
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .px(EDGE)
        .pb(EDGE)
        .child(page.header(run))
        .children(page.away().map(|away| away.key("workflow-away")))
        .child(body)
}

/// The row above the page, with the way back in it.
fn bar(k: &Kit) -> El {
    let back = icon_button(&icons::CHEVRON_LEFT, "Back to Overview", false)
        .on_press(|app: &mut App| app[&STORE].show_tab(PanelTab::Overview))
        .build(k)
        .key("workflow-back");
    row().w_full().h(SIZE_TOOLBAR).center_y().gap(INLINE_GAP).child(back)
}

fn ask_to_stop(app: &mut App, at: &WorkflowRef, working: usize) {
    let title = match working {
        0 => "Stop the workflow?".to_string(),
        1 => "Stop 1 agent?".to_string(),
        n => format!("Stop {n} agents?"),
    };
    let at = at.clone();
    dialog::confirm(
        app,
        title,
        "The finished steps stay.",
        "Stop",
        move |app: &mut App, _: &mut Tx| {
            let mut workflows = std::mem::take(&mut app[&WORKFLOWS]);
            workflows.stop(&app[&STORE], &at);
            app[&WORKFLOWS] = workflows;
        },
    );
}

fn heading(words: &str, p: &Palette) -> El {
    let words = text(words).font(TEXT_XS_MEDIUM).color(p.muted_foreground);
    words.selection_enabled(false)
}

/// A button to the agent of a session, where it can be shown.
fn open_agent(store: &Store, environment_id: &str, session_id: &str) -> Option<(String, String)> {
    let session = agent(store, environment_id, session_id)?;
    can_open(store, session).then(|| (environment_id.to_string(), session_id.to_string()))
}

impl Page<'_> {
    fn header(&self, run: &Run) -> El {
        let (k, p) = (self.k, self.p);
        let state = run_state(run.status);
        let is_running = run.status == Status::Running;
        let is_here = !is_disconnected(&self.app[&STORE].snapshot().state, &self.at.environment_id);
        let stop = (is_running && is_here).then(|| {
            let at = self.at.clone();
            let working = run.steps.iter().filter(|step| step.status == Status::Running).count();
            pill("Stop", false)
                .on_press(move |app: &mut App| ask_to_stop(app, &at, working))
                .build(k)
                .key("workflow-stop")
        });
        bar(k)
            .child(step_mark(state, p))
            .child(text(state.word()).font(TEXT_XS).color(step_tone(state, p)))
            .child(text(run.took(self.now)).font(TEXT_XS).color(p.muted_foreground))
            .child(spacer())
            .children(stop)
    }

    /// Why what stands here is not how it is now: its machine is gone, or it could not be read.
    fn away(&self) -> Option<El> {
        let down = environment_down(&self.app[&STORE].snapshot().state, &self.at.environment_id);
        let why = down.or_else(|| self.app[&WORKFLOWS].problem(self.at).map(String::from))?;
        let tone = unread_tone(self.app, &self.at.environment_id, self.p);
        let why = selectable(text(why).font(TEXT_SM).color(tone).wrap().w_full());
        Some(row().w_full().px(CONTROL_INSET_X).pb(INLINE_GAP_TIGHT).child(why))
    }

    fn head(&self, run: &Run) -> El {
        let p = self.p;
        let store = &self.app[&STORE];
        let title = text(run.heading())
            .font(TEXT_BASE_SEMIBOLD)
            .color(p.foreground)
            .wrap_anywhere()
            .w_full();
        let creator = agent(store, &self.at.environment_id, &run.creator_session_id);
        let name = creator.map_or("Session", |session| session.session.title.as_str());
        let tile =
            creator.map(|session| apps::tile(apps::row_of(&session.session.harness), SIZE_TILE_SM, None, self.k));
        let who = row()
            .key("workflow-creator")
            .label(name)
            .shrink()
            .min_w(0.0)
            .gap(INLINE_GAP_TIGHT)
            .center_y()
            .radius(RADIUS_MD)
            .children(tile)
            .child(text(name).font(TEXT_XS).color(p.muted_foreground).truncate());
        let who = match open_agent(store, &self.at.environment_id, &run.creator_session_id) {
            Some((environment_id, session_id)) => who
                .hover_fill(p.accent)
                .focusable(true)
                .on_press(move |app: &mut App| app[&STORE].open_session(&environment_id, &session_id)),
            None => who,
        };
        let started = row()
            .w_full()
            .gap(INLINE_GAP_TIGHT)
            .center_y()
            .child(text("Started by").font(TEXT_XS).color(p.muted_foreground))
            .child(who)
            .child(
                text(format!("· {}", clock(millis(&run.created_at))))
                    .font(TEXT_XS)
                    .color(p.muted_foreground),
            );
        col()
            .w_full()
            .px(CONTROL_INSET_X)
            .gap(INLINE_GAP_TIGHT)
            .child(title)
            .child(started)
    }

    /// What came out of it, or why nothing did.
    fn result(&self, run: &Run) -> Option<El> {
        let p = self.p;
        let section = col().w_full().px(CONTROL_INSET_X).gap(INLINE_GAP_TIGHT);
        let note = |words: &str| text(words).font(TEXT_SM).color(p.muted_foreground).wrap().w_full();
        match run.status {
            Status::Running => None,
            Status::Stopped => Some(
                section.child(
                    text("Stopped before there was a result.")
                        .font(TEXT_SM)
                        .color(p.muted_foreground)
                        .wrap()
                        .w_full(),
                ),
            ),
            Status::Failed => {
                let why = plain_error(run.error.as_deref().unwrap_or("It failed."));
                let why = text(why).font(TEXT_SM).color(p.foreground).wrap_anywhere().w_full();
                Some(
                    section
                        .child(heading("What went wrong", p))
                        .child(why)
                        .child(note("There is no result. What the other steps found is below.")),
                )
            }
            Status::Completed => {
                let output = run.output.as_ref().filter(|output| !output.is_null())?;
                let section = section.child(heading("Result", p));
                Some(section.children(self.output(&format!("result-{}", run.workflow_run_id), output, self.room)))
            }
        }
    }

    /// What a script or a step handed in: text as Markdown, and fields as records.
    fn output(&self, key: &str, output: &Value, room: f32) -> Vec<El> {
        match output {
            Value::String(words) => self.words(key, words, room),
            other => {
                let records = records(other);
                let records = records.iter().enumerate();
                records
                    .map(|(at, rows)| self.record(&format!("{key}-{at}"), at, rows, room))
                    .collect()
            }
        }
    }

    fn record(&self, key: &str, at: usize, rows: &[Row], room: f32) -> El {
        let rows = rows.iter().enumerate().map(|(row, field)| {
            let indent = field.depth as f32 * SPACING_3;
            let value = self.words(&format!("{key}-{row}"), &field.value, room - NAMES - INLINE_GAP);
            self.field(&field.name, indent, col().children(value))
        });
        let line = (at > 0).then(|| col().w_full().h(BORDER_LINE).fill(self.p.border));
        col().w_full().children(line).children(rows)
    }

    fn field(&self, name: &str, indent: f32, value: El) -> El {
        let name = text(name)
            .font(TEXT_XS)
            .color(self.p.muted_foreground)
            .wrap_anywhere()
            .w_full();
        row()
            .w_full()
            .items_start()
            .gap(INLINE_GAP)
            .pl(indent)
            .py(INLINE_GAP_TIGHT)
            // The smaller name stands on the middle of the first line of its value.
            .child(
                row()
                    .w(NAMES - indent)
                    .pt((TEXT_SM.line_height - TEXT_XS.line_height) / 2.0)
                    .child(name),
            )
            .child(value.grow(1.0).shrink().min_w(0.0))
    }

    /// Text in the room it has. A table that does not fit there is drawn row by row.
    fn words(&self, key: &str, words: &str, room: f32) -> Vec<El> {
        let p = self.p;
        if !words.contains(['\n', '|', '`', '*', '[']) {
            let words = text(words).font(TEXT_SM).color(p.foreground);
            return vec![words.wrap_anywhere().w_full()];
        }
        let markdown = |key: String, words: &str| {
            let drawn = markdown(self.app, &key, words, self.k).wrap_anywhere(true);
            markdown_files::attach(
                self.app,
                drawn,
                &key,
                words,
                scope_workflow(&self.app[&STORE], self.at),
                Layout {
                    text_width: room.max(160.0),
                    pane_height: self.height,
                    image_key: format!("wf-img-{key}"),
                    revision: format!("wf:{}:{key}", self.at.run_id),
                    is_live: false,
                },
                self.k,
            )
            .build(self.k)
        };
        pieces(words)
            .iter()
            .enumerate()
            .map(|(at, piece)| {
                let key = format!("{key}-{at}");
                match piece {
                    Piece::Words(words) => markdown(key, words),
                    Piece::Table(source) => match self.narrow_table(&key, source, room) {
                        Some(rows) => rows,
                        None => markdown(key, source),
                    },
                }
            })
            .collect()
    }

    /// The rows of a table as records, where its columns do not fit side by side.
    fn narrow_table(&self, key: &str, source: &str, room: f32) -> Option<El> {
        let blocks = parse(source);
        let table = blocks.iter().find_map(|block| match block {
            Block::Table(table) => Some(table),
            _ => None,
        })?;
        let widest = |at: usize| {
            let cells = table
                .rows
                .iter()
                .filter_map(|row| row.get(at))
                .chain(table.head.get(at));
            let widths = cells.map(|cell| written(&cell.text, TEXT_SM));
            widths.fold(0.0, f32::max) + CELL_PAD
        };
        if (0..table.head.len()).map(widest).sum::<f32>() <= room {
            return None;
        }
        let records = table.rows.iter().enumerate().map(|(at, cells)| {
            let rows: Vec<Row> = table
                .head
                .iter()
                .zip(cells)
                .map(|(name, value)| Row {
                    depth: 0,
                    name: name.text.clone(),
                    value: value.text.clone(),
                })
                .collect();
            self.record(&format!("{key}-row{at}"), at, &rows, room)
        });
        Some(col().w_full().children(records.collect::<Vec<_>>()))
    }

    fn steps(&self, run: &Run) -> El {
        let p = self.p;
        let store = &self.app[&STORE];
        let title = row()
            .w_full()
            .px(CONTROL_INSET_X)
            .gap(INLINE_GAP)
            .center_y()
            .child(heading("Steps", p))
            .child(counted(store, &self.at.environment_id, run, p));
        let groups = groups(&run.steps).into_iter().map(|group| {
            let steps = &run.steps[group];
            let began = clock(millis(&steps[0].created_at));
            let began = match steps.len() {
                1 => began,
                n => format!("{began} · {n} together"),
            };
            col()
                .key(format!("workflow-group-{}", steps[0].workflow_step_id))
                .w_full()
                .child(
                    row()
                        .px(CONTROL_INSET_X)
                        .py(INLINE_GAP_TIGHT)
                        .child(text(began).font(TEXT_XS_MEDIUM).color(p.muted_foreground)),
                )
                .children(steps.iter().map(|step| self.step(step)).collect::<Vec<_>>())
        });
        let more = (run.status == Status::Running).then(|| {
            let words = text("More steps appear here as they begin.")
                .font(TEXT_SM)
                .color(p.muted_foreground);
            let line = row().key("workflow-more").px(CONTROL_INSET_X);
            line.child(words.wrap().w_full())
        });
        col()
            .w_full()
            .gap(INLINE_GAP)
            .child(title)
            .children(groups.collect::<Vec<_>>())
            .children(more)
    }

    fn step(&self, step: &Step) -> El {
        let p = self.p;
        let state = step_state(&self.app[&STORE], &self.at.environment_id, step);
        let toggled = Unfolded::Step(step.workflow_step_id.clone());
        let is_open = self.app[&UNFOLDED].contains(&toggled);
        let word = (state != StepState::Done).then(|| text(state.word()).font(TEXT_XS).color(step_tone(state, p)));
        let word = word.map(|word| word.key("word"));
        let top = row()
            .w_full()
            .gap(INLINE_GAP)
            .center_y()
            .child(text(step.name()).font(TEXT_SM).color(p.foreground).grow(1.0).truncate())
            .children(word)
            .child(
                row()
                    .min_w(AGE)
                    .justify_end()
                    .child(text(step.took(self.now)).font(TEXT_XS).color(p.muted_foreground)),
            )
            .child(chevron(is_open, p));
        let line = step.line().filter(|_| !is_open);
        let line = line.map(|line| {
            text(line)
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .w_full()
                .truncate()
                .key("line")
        });
        let head = row()
            .key(format!("workflow-step-{}", step.workflow_step_id))
            .label(step.name())
            .w_full()
            .px(CONTROL_INSET_X)
            .py(INLINE_GAP_TIGHT)
            .gap(INLINE_GAP)
            .items_start()
            .radius(RADIUS_MD)
            .hover_fill(p.accent)
            .expanded(is_open)
            .focusable(true)
            .child(row().h(TEXT_SM.line_height).center_y().child(step_mark(state, p)))
            .child(col().grow(1.0).shrink().min_w(0.0).child(top).children(line))
            .on_press(move |app: &mut App| toggle(app, &toggled));
        let body = is_open.then(|| self.opened(step).key("body"));
        col().w_full().child(head).children(body)
    }

    /// The task of a step, what it handed in, and the way to its agent.
    fn opened(&self, step: &Step) -> El {
        let p = self.p;
        let inset = CONTROL_INSET_X + SIZE_ICON + INLINE_GAP;
        let room = self.room - inset - SPACING_3;
        let task = step.task.as_deref().map(|task| {
            let task = text(task).font(TEXT_SM).color(p.muted_foreground);
            self.field("Task", 0.0, col().child(task.wrap().max_lines(2).w_full()))
        });
        let problem = step.problem().map(|why| {
            let why = text(why).font(TEXT_SM).color(p.foreground);
            self.field("Problem", 0.0, col().child(why.wrap_anywhere().w_full()))
        });
        let key = format!("step-{}", step.workflow_step_id);
        let output = step.output.as_ref().map(|output| match output {
            Value::String(words) => {
                let words = self.words(&key, words, room - NAMES - INLINE_GAP);
                vec![self.field("Output", 0.0, col().children(words))]
            }
            other => self.output(&key, other, room),
        });
        let session = step.session_id.as_deref();
        let open = session.and_then(|id| open_agent(&self.app[&STORE], &self.at.environment_id, id));
        let open = open.map(|(environment_id, session_id)| {
            let button = pill("Open agent", false)
                .on_press(move |app: &mut App| app[&STORE].open_session(&environment_id, &session_id))
                .build(self.k)
                .key(format!("workflow-agent-{}", step.workflow_step_id));
            row().pt(INLINE_GAP).child(button)
        });
        col()
            .w_full()
            .pl(inset)
            .pr(SPACING_3)
            .pb(SPACING_3)
            .children(task.map(|task| task.key("task")))
            .children(problem.map(|problem| problem.key("problem")))
            .children(output.map(|output| col().key("output").w_full().children(output)))
            .children(open.map(|open| open.key("agent")))
    }
}
