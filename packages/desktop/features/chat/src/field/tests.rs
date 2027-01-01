use std::sync::Arc;

use serde_json::{Value, json};
use tokio::sync::watch;
use vibest_client::cores::Cores;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::live::Snapshot;
use vibest_client::store::Store;
use vibest_client::work::Work;
use vibest_kernel::testing::Window;
use vibest_state::identity::ProjectKey;
use vibest_state::watch::{
    List, apply_event, earlier_read, empty_state, projects_read, read_ended, sessions_read, with_inventory,
};

use super::*;

const ENV: &str = "00000000-0000-4000-8000-000000000001";
const PROJECT_ID: &str = "prj_00000000000bFixtureFixture";
const SESSION_ID: &str = "ses_000000000016FixtureFixture";

fn test_app() -> (App, tokio::runtime::Runtime, watch::Sender<Arc<Snapshot>>) {
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let (snapshots_tx, snapshots) = watch::channel(Arc::new(Snapshot::default()));
    let work = Work::new(rt.handle().clone(), Arc::new(|| {}));
    let store = Store::new(
        snapshots,
        FakeVibestd::default().client(),
        Cores::new(|_| None),
        Exec::played(&json!([])),
        work,
    );
    let mut app = App::new(&[vibest_ui::register, crate::register]);
    app.put(&STORE, store);
    (app, rt, snapshots_tx)
}

fn tick(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    if app[&STORE].has_news() {
        app[&STORE].poll();
    }
    follow_unsent(app, now, tx);
    false
}

fn session_json(id: &str) -> Value {
    json!({
        "environmentId": ENV,
        "sessionId": id,
        "projectId": PROJECT_ID,
        "parentSessionId": null,
        "title": "Main",
        "agent": "general",
        "harness": "pi",
        "provider": null,
        "model": null,
        "runtime": "hc",
        "directory": "/work/shop",
        "terminal": { "runtime": "hc", "target": { "address": "t1" } },
        "to": [],
        "task": null,
        "execution": null,
        "state": "running",
        "createdAt": 1,
        "activeAt": 1,
    })
}

fn project_json(repositories: Value) -> Value {
    json!({
        "projectId": PROJECT_ID,
        "directory": "/work/shop",
        "archivedAt": null,
        "repositories": repositories,
    })
}

#[test]
fn words_that_were_there_before_the_agent_asked_stay_a_message() {
    let mut draft = Draft::default();
    draft.write("Then open a pull request".into());
    draft.asked();
    assert!(draft.is_message);
    draft.write("Then open a pull request.".into());
    assert!(draft.is_message);
    assert_eq!(draft.take().text, "Then open a pull request.");
    draft.write("Not that file".into());
    assert!(!draft.is_message);
}

#[test]
fn a_message_that_was_taken_back_while_the_agent_asks_stays_a_message() {
    let mut draft = Draft::default();
    draft.asked();
    let letter = Letter {
        text: "Then open a pull request".into(),
        files: vec![],
    };
    draft.put_back(letter);
    assert!(draft.is_message);
    draft.take();
    draft.write("Not that file".into());
    assert!(!draft.is_message);
}

#[test]
fn the_words_of_an_answer_go_once_it_went_through_and_other_ones_stay() {
    let mut draft = Draft::default();
    draft.write("No ".into());
    assert!(draft.answered("No"));
    assert!(draft.is_empty());
    draft.write("Now run the tests".into());
    assert!(!draft.answered("No"));
    assert_eq!(draft.edit.text, "Now run the tests");
}

#[test]
fn the_words_and_files_that_were_not_sent_are_in_their_fields_again_after_a_restart() {
    let (mut before, _tokio, _snapshots) = test_app();
    let one = Field::Message {
        row: RowId::session("here", "one"),
    };
    let two = Field::Message {
        row: RowId::session("here", "two"),
    };
    let start = Field::Start {
        project: ProjectKey::repository("shop"),
    };
    write(&mut before, &one, "Look at @src".into());
    editor(&mut before, &two).files.push(Attached {
        name: "poster.png".into(),
        bytes: Arc::default(),
        path: Some(PathBuf::from("/tmp/poster.png")),
    });
    editor(&mut before, &two).files.push(Attached {
        name: "picture-2.png".into(),
        bytes: Arc::default(),
        path: None,
    });
    mark_dirty(&mut before, &two);
    write(
        &mut before,
        &Field::Message {
            row: RowId::session("there", "one"),
        },
        " ".into(),
    );
    write(&mut before, &start, "Fix the tests".into());
    write(
        &mut before,
        &Field::Answer {
            row: RowId::session("here", "one"),
        },
        "Only print it".into(),
    );
    keep_unsent(&mut before);
    let saved = before[&STORE].saved();
    assert_eq!(
        saved["unsent"],
        json!([
            { "field": one, "words": "Look at @src" },
            { "field": two, "words": "", "files": ["/tmp/poster.png"] },
            { "field": start, "words": "Fix the tests" }
        ])
    );

    let (mut after, _tokio2, _snapshots2) = test_app();
    after[&STORE].restore(saved);
    assert!(after[&DRAFTS].by_pane.is_empty());
    assert_eq!(editor(&mut after, &one).edit.text, "Look at @src");
    assert_eq!(editor(&mut after, &start).edit.text, "Fix the tests");
}

#[test]
fn typing_flushes_at_most_once_a_second_ignores_arrow_keys_and_counts_pending_in_ready() {
    let (app, _tokio, _snapshots) = test_app();
    let mut rt = Window::new(app, |_, _| el(), (100., 40.)).with_poll(tick);
    let pane = Field::Message {
        row: RowId::session("here", "one"),
    };

    rt.advance(0.0);
    assert!(ready(&rt.state));
    let store_version = rt.state.version(&STORE);

    write(&mut rt.state, &pane, "H".into());
    assert!(!ready(&rt.state));
    rt.advance(0.25);
    assert!(!ready(&rt.state));
    assert!(rt.state[&STORE].unsent().is_empty());
    assert_eq!(rt.state.version(&STORE), store_version);

    write(&mut rt.state, &pane, "He".into());
    rt.advance(0.25);
    assert!(!ready(&rt.state));
    assert!(rt.state[&STORE].unsent().is_empty());
    assert_eq!(rt.state.version(&STORE), store_version);

    write(&mut rt.state, &pane, "Hel".into());
    rt.advance(0.5);
    assert!(ready(&rt.state));
    assert_eq!(rt.state[&STORE].draft(&pane).unwrap().words, "Hel");
    let after_first_flush = rt.state.version(&STORE);

    // Moving the caret without editing text does not schedule a save or touch Store.
    editor(&mut rt.state, &pane).edit.focus = 1;
    rt.advance(0.125);
    assert!(ready(&rt.state));
    assert_eq!(rt.state.version(&STORE), after_first_flush);
    assert_eq!(rt.wake_deadline(), None);

    write(&mut rt.state, &pane, "Hell".into());
    // At t = 1.125, SAVE_DELAY alone would flush at 1.725, while SAVE_INTERVAL from the 0.85 flush holds it until 1.85.
    rt.advance(0.0);
    assert!(!ready(&rt.state));
    rt.advance(0.625);
    assert!(!ready(&rt.state));
    assert_eq!(rt.state[&STORE].draft(&pane).unwrap().words, "Hel");
    assert_eq!(rt.state.version(&STORE), after_first_flush);

    write(&mut rt.state, &pane, "Hello".into());
    rt.advance(0.125);
    assert!(ready(&rt.state));
    assert_eq!(rt.state[&STORE].draft(&pane).unwrap().words, "Hello");

    write(&mut rt.state, &pane, "Hello!".into());
    assert!(!ready(&rt.state));
    keep_unsent(&mut rt.state);
    assert!(ready(&rt.state));
    assert_eq!(rt.state[&STORE].draft(&pane).unwrap().words, "Hello!");

    write(&mut rt.state, &pane, String::new());
    rt.advance(0.25);
    assert!(!ready(&rt.state));
    rt.advance(0.75);
    assert!(ready(&rt.state));
    assert!(rt.state[&STORE].unsent().is_empty());
}

#[test]
fn archiving_a_project_or_session_or_adding_a_remote_stays_in_store_when_the_editor_flushes() {
    let (mut app, _tokio, snapshots_tx) = test_app();
    let folder = ProjectKey::Folder {
        environment_id: ENV.into(),
        directory: "/work/shop".into(),
    };
    let repo = ProjectKey::repository("github.com/me/shop");
    let start_folder = Field::Start { project: folder };
    let start_repo = Field::Start { project: repo.clone() };
    let msg = Field::Message {
        row: RowId::session(ENV, SESSION_ID),
    };

    let mut state = empty_state("");
    with_inventory(&mut state, ENV, &[]);
    let project: vibest_api::types::ProjectInfo = serde_json::from_value(project_json(json!([]))).unwrap();
    let session: vibest_api::types::SessionInfo = serde_json::from_value(session_json(SESSION_ID)).unwrap();
    projects_read(&mut state, ENV, std::slice::from_ref(&project), 0);
    sessions_read(&mut state, ENV, std::slice::from_ref(&session));
    earlier_read(&mut state, ENV, std::slice::from_ref(&session));
    read_ended(&mut state, ENV, List::Projects, Ok(()));
    read_ended(&mut state, ENV, List::Sessions, Ok(()));
    read_ended(&mut state, ENV, List::Earlier, Ok(()));
    snapshots_tx
        .send(Arc::new(Snapshot {
            state: state.clone(),
            ..Snapshot::default()
        }))
        .unwrap();
    app[&STORE].poll();

    // Write a task with a file on the folder project, then add a remote: flushing moves it to the repo key.
    write(&mut app, &start_folder, "Ship the fix".into());
    editor(&mut app, &start_folder).files.push(Attached {
        name: "spec.md".into(),
        bytes: Arc::default(),
        path: Some(PathBuf::from("/tmp/spec.md")),
    });
    mark_dirty(&mut app, &start_folder);
    let with_remote: vibest_api::types::ProjectInfo = serde_json::from_value(project_json(json!([
        { "path": "/work/shop", "identity": "github.com/me/shop" }
    ])))
    .unwrap();
    projects_read(&mut state, ENV, &[with_remote], 1);
    snapshots_tx
        .send(Arc::new(Snapshot {
            state: state.clone(),
            ..Snapshot::default()
        }))
        .unwrap();
    app[&STORE].poll();
    keep_unsent(&mut app);
    assert!(app[&STORE].draft(&start_folder).is_none());
    assert_eq!(
        app[&STORE].draft(&start_repo),
        Some(&Unsent {
            field: start_repo.clone(),
            words: "Ship the fix".into(),
            files: vec![PathBuf::from("/tmp/spec.md")],
        })
    );

    // Write a message draft (flushed + dirty), archive the session, then flush on quit: stays gone.
    write(&mut app, &msg, "Wait for CI".into());
    keep_unsent(&mut app);
    write(&mut app, &msg, "Wait for CI first".into());
    let removed = serde_json::from_value(json!({
        "type": "session.removed",
        "eventId": "evt_000000000002FixtureFixture",
        "createdAt": 2,
        "environmentId": ENV,
        "data": { "sessionId": SESSION_ID, "projectId": PROJECT_ID }
    }))
    .unwrap();
    assert!(apply_event(&mut state, &removed, 2));
    snapshots_tx
        .send(Arc::new(Snapshot {
            state,
            ..Snapshot::default()
        }))
        .unwrap();
    app[&STORE].poll();
    keep_unsent(&mut app);
    assert!(app[&STORE].draft(&msg).is_none());
    assert!(!app[&DRAFTS].by_pane.contains_key(&msg));

    // Edit the task again so the editor is dirty, archive the project, then flush on quit: stays gone.
    write(&mut app, &start_repo, "Ship the fix now".into());
    app[&STORE].project_archived(&repo);
    keep_unsent(&mut app);
    assert!(app[&STORE].draft(&start_repo).is_none());
    assert!(!app[&DRAFTS].by_pane.contains_key(&start_repo));
    assert!(app[&STORE].unsent().is_empty());
}

fn layers_view(app: &App, cx: &mut Cx<App>) -> El {
    vibest_ui::look::wear(app, cx, |cx| el().size(600.0, 400.0).children(app.layers(cx)))
}

#[test]
fn open_terminal_after_refused_command_clears_only_that_sole_command() {
    let (mut app, _tokio, _snapshots) = test_app();
    let row = RowId::session(ENV, SESSION_ID);
    let pane = Field::Message { row: row.clone() };
    let button = format!("chat-to-terminal-{row}");
    app[&STORE].switch_chat(&row, true);
    let mut rt = Window::new(app, layers_view, (600.0, 400.0));

    write(&mut rt.state, &pane, " /model ".into());
    keep_unsent(&mut rt.state);
    rt.update(|app, tx| commands::refuse(app, &row, "model", tx));
    rt.advance(0.0);
    rt.settle();
    assert!(rt.has_element(&button));
    rt.click(&button);
    rt.settle();
    assert!(!rt.state[&STORE].is_chat(&row));
    assert_eq!(editor(&mut rt.state, &pane).edit.text, "");
    keep_unsent(&mut rt.state);
    assert!(rt.state[&STORE].draft(&pane).is_none());

    rt.state[&STORE].switch_chat(&row, true);
    write(&mut rt.state, &pane, "/model sonnet".into());
    rt.update(|app, tx| commands::refuse(app, &row, "model", tx));
    rt.advance(0.0);
    rt.settle();
    rt.click(&button);
    rt.settle();
    assert_eq!(editor(&mut rt.state, &pane).edit.text, "/model sonnet");

    rt.state[&STORE].switch_chat(&row, true);
    write(&mut rt.state, &pane, "/model".into());
    rt.update(|app, tx| commands::refuse(app, &row, "model", tx));
    write(&mut rt.state, &pane, "Check the tests".into());
    rt.advance(0.0);
    rt.settle();
    rt.click(&button);
    rt.settle();
    assert_eq!(editor(&mut rt.state, &pane).edit.text, "Check the tests");

    rt.state[&STORE].switch_chat(&row, true);
    write(&mut rt.state, &pane, "/model".into());
    editor(&mut rt.state, &pane).files.push(Attached {
        name: "notes.txt".into(),
        bytes: Arc::default(),
        path: None,
    });
    rt.update(|app, tx| commands::refuse(app, &row, "model", tx));
    rt.advance(0.0);
    rt.settle();
    rt.click(&button);
    rt.settle();
    assert_eq!(editor(&mut rt.state, &pane).edit.text, "/model");
    assert_eq!(editor(&mut rt.state, &pane).files.len(), 1);
}
