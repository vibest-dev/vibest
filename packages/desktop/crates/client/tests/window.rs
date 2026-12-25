//! What the window shows, without a window: the store and the folder of Files over a fixture played from memory.

#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test reads its fixture, and ends where something is not as it should be"
)]

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::runtime::Handle;
use tokio::sync::Notify;
use vibest_api::types::IssueStatus;
use vibest_client::changes::{NO_REPOSITORY, read};
use vibest_client::changes_page::ChangesPage;
use vibest_client::checkout::Checkout;
use vibest_client::cores::Cores;
use vibest_client::exec::{Command, Exec, Output};
use vibest_client::fake::FakeVibestd;
use vibest_client::folder::Folder;
use vibest_client::live::Live;
use vibest_client::pulls_page::{Patch, PullsPage, Section};
use vibest_client::store::{Event, Page, Store};
use vibest_client::work::Work;
use vibest_state::changes::Target;
use vibest_state::comments::{Line, Lines, Side};
use vibest_state::file_meta::TreeRoot;
use vibest_state::model::Session;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{FilePull, PanelFile, PanelTab};
use vibest_state::project_tabs::TabEntry;
use vibest_state::pulls::PullState;
use vibest_state::worktrees::{Place, Repository};

fn fixture(name: &str) -> Value {
    let path = format!(
        "{}/../../../../packages/state/fixtures/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// What the jobs of a window run on, and what they wake.
fn work() -> (Work, Arc<Notify>) {
    let woken = Arc::new(Notify::new());
    let wake = woken.clone();
    (Work::new(Handle::current(), Arc::new(move || wake.notify_one())), woken)
}

/// Ticks as the window does, each time something wakes it, until `tick` says that it is done.
async fn until(woken: &Notify, mut tick: impl FnMut() -> bool) {
    let ticks = async {
        while !tick() {
            woken.notified().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(5), ticks)
        .await
        .expect("it never came");
}

async fn store() -> Store {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    store_over(&vibestd, &json!([])).await.0
}

/// The store over a played vibestd and these programs, once its projects are there, and what wakes it.
async fn store_over(vibestd: &FakeVibestd, programs: &Value) -> (Store, Arc<Notify>) {
    store_running(vibestd, Exec::played(programs)).await
}

async fn store_running(vibestd: &FakeVibestd, exec: Exec) -> (Store, Arc<Notify>) {
    vibestd.data().otherwise = Some(json!({ "_tag": "NoAnswer", "message": "" }));
    let (work, woken) = work();
    let (live, snapshots) = Live::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    tokio::spawn(live.run());
    let cores = Cores::new(|_| None);
    let mut store = Store::new(snapshots, vibestd.client(), cores, exec, work);
    until(&woken, || {
        if store.has_news() {
            store.poll();
        }
        !store.groups().is_empty()
    })
    .await;
    (store, woken)
}

#[tokio::test]
async fn an_issue_gets_another_status_and_another_title_or_says_why_not() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, woken) = store_over(&vibestd, &json!([])).await;
    store.open(Page::Project("h/cards".into()));
    until(&woken, || {
        store.poll();
        store.project().is_some_and(|project| !project.issues.is_empty())
    })
    .await;
    let issue = store.project().unwrap().issues[0].clone();
    let change = format!("PATCH /api/issue/{}", issue.issue_id.as_str());
    vibestd.data().answers.insert(change.clone(), json!(issue));
    store.set_issue_status(&issue, IssueStatus::InReview);
    until(&woken, || vibestd.asked(&change).len() == 1).await;
    vibestd.data().answers.remove(&change);
    store.set_issue_title(&issue, "Cut the film".into());
    until(&woken, || {
        store.poll();
        store
            .take_events()
            .iter()
            .any(|event| matches!(event, Event::Failed { .. }))
    })
    .await;
    let bodies: Vec<Value> = vibestd
        .asked(&change)
        .into_iter()
        .filter_map(|asked| asked.body)
        .collect();
    assert_eq!(
        bodies,
        [json!({ "status": "in_review" }), json!({ "title": "Cut the film" })]
    );
}

#[tokio::test]
async fn an_agent_started_on_an_issue_is_linked_to_it_and_its_tab_has_the_name_of_the_issue() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, woken) = store_over(&vibestd, &json!([])).await;
    store.open(Page::Project("h/cards".into()));
    until(&woken, || {
        store.poll();
        store.project().is_some_and(|project| !project.issues.is_empty())
    })
    .await;
    let issue = store.project().unwrap().issues[0].clone();
    let change = format!("PATCH /api/issue/{}", issue.issue_id.as_str());
    vibestd.data().answers.insert(change.clone(), json!(issue));
    // The new session is one that is listed already.
    let started = store.group().unwrap().tops[1].id().to_string();
    let launched = json!({
        "sessionId": started,
        "projectId": issue.project_id,
        "runtime": "hc",
        "terminal": { "address": "t99" },
        "location": "t99",
        "attach": null,
    });
    vibestd
        .data()
        .answers
        .insert("POST /api/session/launch".into(), launched);
    store.open_start_with("I-1 Cut the film".into(), "Work on it".into(), Some(&issue));
    let task = store.take_task().unwrap();
    assert_eq!(task.words, "Work on it");
    let on = store.start().unwrap().environment_id.clone();
    let job = store.launch("h/cards", &on, "pi", "Work on it", Some(task));
    until(&woken, || {
        store.poll();
        !vibestd.asked(&change).is_empty()
    })
    .await;
    assert!(job.is_some());
    assert_eq!(store.tab().map(TabEntry::label), Some("I-1 Cut the film"));
    let session = json!({ "environmentId": on, "sessionId": started });
    assert_eq!(
        vibestd.asked(&change)[0].body,
        Some(json!({ "addSessions": [session] }))
    );
}

#[tokio::test]
async fn a_new_issue_has_its_title_and_leads_to_its_card() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, woken) = store_over(&vibestd, &json!([])).await;
    store.open(Page::Project("h/cards".into()));
    until(&woken, || {
        store.poll();
        store.project().is_some_and(|project| !project.issues.is_empty())
    })
    .await;
    let mut made = json!(store.project().unwrap().issues[0]);
    made["issueId"] = "iss_00000000000aFixtureFixture".into();
    vibestd.data().answers.insert("POST /api/issue".into(), made);
    store.create_issue("Cut the film".into());
    until(&woken, || {
        store.poll();
        store.leads_to_issue().is_some()
    })
    .await;
    assert_eq!(store.leads_to_issue(), Some("iss_00000000000aFixtureFixture"));
    let asked = vibestd.asked("POST /api/issue");
    assert_eq!(asked[0].body, Some(json!({ "title": "Cut the film" })));
}

/// The store over the conversation of crates/state/fixtures/chat.json, with the key of its pane.
async fn store_with_chat() -> (FakeVibestd, Store, Arc<Notify>, String) {
    let fixture: Value = serde_json::from_str(include_str!("../../state/fixtures/chat.json")).unwrap();
    let vibestd = FakeVibestd::from_state_fixture(&fixture);
    let (mut store, woken) = store_over(&vibestd, &json!([])).await;
    let id = "ses_2ab7c0315001Qm4RtY8uIoPaSd";
    until(&woken, || {
        store.poll();
        store.groups()[0].sessions.iter().any(|session| session.id() == id)
    })
    .await;
    (
        vibestd,
        store,
        woken,
        format!("session:00000000-0000-4000-8000-000000000001:{id}"),
    )
}

const CHAT: &str = "/api/experimental/session/ses_2ab7c0315001Qm4RtY8uIoPaSd";

#[tokio::test]
async fn a_conversation_is_read_with_its_whole_steps_and_what_is_asked() {
    let (vibestd, mut store, woken, pane) = store_with_chat().await;
    let request = json!({ "requestId": "req_2ab7c0315001Zx3CvB6nMqWeRt", "asked": { "type": "permission", "toolName": "Bash",
        "kind": "command", "title": "Push", "detail": "git push", "facts": [],
        "options": [{ "optionId": "allow", "label": "Yes", "effect": "allow" }] } });
    let list = format!("GET {CHAT}/request");
    vibestd
        .data()
        .answers
        .insert(list.clone(), json!({ "data": [request], "cursor": {} }));
    assert!(store.chat(&pane).is_none());
    store.show_chat(&pane);
    until(&woken, || {
        store.poll();
        store.chat(&pane).is_some_and(|chat| !chat.requests.is_empty())
    })
    .await;
    assert_eq!(store.chat(&pane).unwrap().messages.len(), 4);

    store.read_chat_part(&pane, "c41:2210");
    until(&woken, || {
        store.poll();
        store.chat_part(&pane, "c41:2210").is_some()
    })
    .await;

    let reply = format!("POST {CHAT}/request/req_2ab7c0315001Zx3CvB6nMqWeRt/reply");
    vibestd.data().answers.insert(reply.clone(), json!(""));
    vibestd.data().answers.insert(list, json!({ "data": [], "cursor": {} }));
    let answer = json!({ "type": "option", "optionId": "allow" });
    store.reply(
        &pane,
        "req_2ab7c0315001Zx3CvB6nMqWeRt",
        serde_json::from_value(answer.clone()).unwrap(),
    );
    until(&woken, || {
        store.poll();
        store.chat(&pane).is_some_and(|chat| chat.requests.is_empty())
    })
    .await;
    assert_eq!(vibestd.asked(&reply)[0].body, Some(answer));
}

#[tokio::test]
async fn a_conversation_that_cannot_be_read_says_why() {
    let (vibestd, mut store, woken, pane) = store_with_chat().await;
    let refusal = json!({ "_tag": "EnvironmentUnavailable", "message": "mini does not answer" });
    vibestd.data().answers.insert(format!("GET {CHAT}/transcript"), refusal);
    store.show_chat(&pane);
    until(&woken, || {
        store.poll();
        store.chat(&pane).is_some()
    })
    .await;
    assert_eq!(
        store.chat(&pane).unwrap().unread.as_deref(),
        Some("mini does not answer")
    );
}

#[tokio::test]
async fn the_key_that_closes_a_tab_closes_the_panels_after_a_click_there() {
    let mut store = store().await;
    store.open(Page::Project("h/cards".into()));
    store.show_tab(PanelTab::Issues);
    assert!(!store.close_panel_tab());
    store.set_in_panel(true);
    assert!(store.close_panel_tab());
    assert!(!store.panel().open.contains(&PanelTab::Issues));
    // Another tab of the conversation takes the keyboard.
    store.open(Page::Project("h/cards".into()));
    assert!(!store.close_panel_tab());
}

#[tokio::test]
async fn a_pull_request_has_a_page_in_a_project_on_github() {
    const PULL: &str = "https://github.com/acme/vibest/pull/31";
    let mut elsewhere = store().await;
    elsewhere.open(Page::Project("h/cards".into()));
    assert!(!elsewhere.open_pull(PULL));
    let vibestd = FakeVibestd::from_state_fixture(&fixture("machines"));
    let (mut store, _) = store_over(&vibestd, &json!([])).await;
    store.open(Page::Project("github.com/acme/vibest".into()));
    assert!(store.open_pull(PULL));
    let page = store.panel().visible_doc().unwrap();
    assert_eq!((page.path.as_str(), page.pull.as_ref().unwrap().number), (PULL, 31));
}

#[tokio::test]
async fn a_link_in_a_terminal_opens_its_file_at_the_line() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let found = json!([{ "words": ["README.md"], "in": "/work", "stdout": "2\0text\0/work/README.md" }]);
    let (mut store, woken) = store_over(&vibestd, &found).await;
    store.open(Page::Project("h/cards".into()));
    store.open_link(None, Some("/work".into()), "README.md:3".into());
    until(&woken, || {
        store.poll();
        store.panel().visible_file().is_some()
    })
    .await;
    let file = store.panel().visible_file().unwrap().clone();
    assert_eq!(file.path, "/work/README.md");
    // The source has the line, the document does not.
    assert!(store.panel().md_source);
    assert_eq!(store.take_lines(&file), Some(3..=3));
}

#[tokio::test]
async fn changes_are_those_of_the_repository_a_terminal_is_in() {
    let tree = |folder: &str| format!("worktree {folder}\nHEAD aaa\nbranch refs/heads/main\n");
    let exec = Exec::played(&json!([
        { "words": ["--show-toplevel"], "in": "/beside/src", "stdout": "/beside\n" },
        { "words": ["--show-toplevel"], "code": 128, "stderr": "fatal: not a git repository" },
        { "words": ["worktree", "list"], "in": "/work", "stdout": tree("/work") },
        { "words": ["worktree", "list"], "in": "/beside", "stdout": tree("/beside") },
        { "words": ["refs/heads"], "stdout": "main\n" },
        { "words": ["for-each-ref"] },
        { "words": ["--cached"] },
        { "words": ["--name-status"], "in": "/beside", "stdout": "M\0beside.rs\0" },
        { "words": ["--numstat"], "in": "/beside", "stdout": "1\t1\tbeside.rs\0" },
        { "words": ["sh"] },
    ]));
    let target = |folder: &str| Target {
        key: folder.into(),
        place: Place {
            project_id: "prj".into(),
            environment_id: "env".into(),
            project: "h/work".into(),
            key: folder.into(),
            repositories: vec![Repository {
                path: "/work".into(),
                label: None,
            }],
            on: None,
            wanted: folder.into(),
            owners: vec![],
        },
        picked: None,
        terminal: true,
    };
    let beside = read(&exec, &target("/beside/src")).await.unwrap();
    assert_eq!(beside.branch.path, "/beside");
    assert_eq!(beside.groups[0].files[0].path, "beside.rs");
    assert_eq!(read(&exec, &target("/nowhere")).await.unwrap_err(), NO_REPOSITORY);
}

#[tokio::test]
async fn the_window_comes_back_as_it_was() {
    let mut before = store().await;
    let last = before.groups().last().unwrap().key.clone();
    before.open(Page::Project(last.clone()));
    before.set_sidebar_width(300.);
    before.keep("agentFolds", ["a"]);
    let mut after = store().await;
    after.restore(before.saved());
    assert_eq!(after.page(), &Page::Project(last));
    assert_eq!(after.kept::<Vec<String>>("agentFolds"), Some(vec!["a".to_string()]));
    assert_eq!(after.saved(), before.saved());
}

#[tokio::test]
async fn a_hidden_window_reads_nothing() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let asked = Arc::new(AtomicUsize::new(0));
    let count = asked.clone();
    let exec = Exec::fake(move |command| {
        if command.argv.iter().any(|word| word == "status") {
            count.fetch_add(1, Ordering::Relaxed);
        }
        Output {
            code: Some(0),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project("h/cards".into()));
    store.open_item(PanelItem::Tab(PanelTab::Overview), true);
    store.set_visible(false);
    let mut checkout = Checkout::default();
    checkout.poll(&store);
    assert!(!checkout.has_news(&store));
    assert_eq!(asked.load(Ordering::Relaxed), 0);
    store.set_visible(true);
    until(&woken, || {
        checkout.poll(&store);
        checkout.said(&store).is_some()
    })
    .await;
    assert_eq!(asked.load(Ordering::Relaxed), 1);
}

#[tokio::test]
async fn a_project_that_got_a_remote_keeps_its_page_and_its_tabs() {
    let mut before = store().await;
    before.open(Page::Project("h/cards".into()));
    before.show_tab(PanelTab::Issues);
    before.move_tab(1);
    let saved = json!(before.saved()).to_string();
    let folder = "environment:00000000-0000-4000-8000-000000000001:/work/cards";
    let earlier = saved.replace("\"h/cards\"", &format!("\"{folder}\""));
    assert_ne!(earlier, saved);
    let mut after = store().await;
    after.restore(serde_json::from_str(&earlier).unwrap());
    assert_eq!(after.saved(), before.saved());
}

#[tokio::test]
async fn a_page_without_a_project_leads_back_to_the_one_before() {
    let mut store = store().await;
    let last = Page::Project(store.groups().last().unwrap().key.clone());
    store.open(last.clone());
    assert!(!store.leave_page());
    store.open(Page::Settings);
    store.open(Page::Attention);
    assert!(store.leave_page());
    assert_eq!(store.page(), &last);
}

#[tokio::test]
async fn a_state_file_of_the_present_client_is_read_and_written_as_it_is() {
    let mut store = store().await;
    let first = store.groups()[0].key.clone();
    let file = json!({
        "page": { "project": first },
        "tabs": store.saved()["tabs"],
        "splits": store.saved()["splits"],
        "terminalNumbers": store.saved()["terminalNumbers"],
        "panels": store.saved()["panels"],
        "panelMode": "hidden",
        "mainShare": 0.5,
        "sidebarOpen": false,
        "sidebarWidth": 300.0,
        "agentFolds": { "a": true },
        "of a later version": [1],
    });
    store.restore(file.as_object().unwrap().clone());
    assert_eq!(store.page(), &Page::Project(first));
    assert!(!store.sidebar_open());
    assert_eq!(Value::Object(store.saved()), file);
}

#[tokio::test]
async fn the_panel_starts_as_wide_as_the_conversation_and_stays_where_it_was_dragged() {
    let mut store = store().await;
    assert_eq!(store.main_share(), 0.5);
    let mut restored = |share: f32| {
        let saved = json!({ "mainShare": share });
        store.restore(saved.as_object().unwrap().clone());
        store.main_share()
    };
    assert_eq!(restored(0.6), 0.6);
    // Nobody dragged it in a version that began with another width.
    assert_eq!(restored(1. / 2.4), 0.5);
}

#[tokio::test]
async fn a_folder_shows_what_is_in_it_and_reads_a_folder_that_is_opened() {
    let (work, woken) = work();
    let exec = Exec::played(&json!([
        { "words": ["sh", "files", "/work/"], "stdout": "d\0src\0f\0README.md\0" },
        { "words": ["sh", "files", "/work/src"], "stdout": "f\0main.rs\0" },
        { "words": ["git", "rev-parse"], "stdout": "/work\n" },
        { "words": ["git", "status"], "stdout": " M src/main.rs\0" },
    ]));
    let mut folder = Folder::new(exec, work);
    // On another machine, so that nothing here is watched.
    folder.follow(TreeRoot {
        key: "mini".into(),
        on: Some("mini".into()),
        cwd: Some("/work".into()),
        ..TreeRoot::default()
    });
    until(&woken, || folder.poll()).await;
    let names = |folder: &Folder, of: &str| -> Vec<String> {
        let entries = folder.entries(of).unwrap_or_default().iter();
        entries.map(|entry| entry.name.clone()).collect()
    };
    assert_eq!(names(&folder, ""), ["src", "README.md"]);
    assert!(folder.mark("src/main.rs").is_some());
    folder.open("src");
    until(&woken, || folder.poll()).await;
    assert_eq!(names(&folder, "src"), ["main.rs"]);
}

/// What GitHub replied in a case of the logic fixture.
fn github(call: &str) -> String {
    let cases = fixture("logic/pulls");
    let case = cases.as_array().unwrap().iter().find(|case| case["call"] == call);
    case.unwrap()["input"]["reply"].to_string()
}

#[tokio::test]
async fn a_refresh_reads_a_diff_again_that_github_did_not_give() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("machines"));
    let (detail, refuses) = (github("pullDetail"), Arc::new(AtomicBool::new(true)));
    let refused = refuses.clone();
    let exec = Exec::fake(move |command| {
        let is_diff = command.argv.last().is_some_and(|last| last.starts_with("repos/"));
        let stdout = if is_diff {
            "diff --git a/a b/a\n"
        } else {
            detail.as_str()
        };
        Output {
            code: Some(i32::from(is_diff && refused.load(Ordering::Relaxed))),
            stdout: stdout.into(),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project("github.com/acme/vibest".into()));
    let pull = PanelFile {
        path: "https://github.com/acme/vibest/pull/25".into(),
        pull: Some(FilePull {
            number: 25,
            state: PullState::Open,
        }),
        ..PanelFile::default()
    };
    store.open_item(PanelItem::File(pull), true);
    let mut pulls = PullsPage::default();
    until(&woken, || {
        // GitHub says that it is merged, which its tab shows.
        let states = pulls.poll(&store);
        states.values().any(|state| *state == PullState::Merged)
    })
    .await;
    pulls.show_section(&store, Section::Changes);
    until(&woken, || {
        pulls.poll(&store);
        matches!(pulls.page().unwrap().patch, Patch::Missing(_))
    })
    .await;
    refuses.store(false, Ordering::Relaxed);
    pulls.refresh(&store);
    until(&woken, || {
        pulls.poll(&store);
        matches!(pulls.page().unwrap().patch, Patch::Read(_))
    })
    .await;
}

const PATCH: &str = "diff --git a/src/a.rs b/src/a.rs
index 1111..2222 100644
--- a/src/a.rs
+++ b/src/a.rs
@@ -1,2 +1,2 @@
 fn main() {
-    old();
+    new();
";

/// A repository with one edited file.
struct Repo {
    /// The one that is checked out, of `feature` and `other`.
    branch: &'static str,
    patch: String,
}

/// Git in that repository, and a way to change it.
fn repository() -> (Arc<Mutex<Repo>>, Exec) {
    let repo = Arc::new(Mutex::new(Repo {
        branch: "feature",
        patch: PATCH.into(),
    }));
    let now = repo.clone();
    let exec = Exec::fake(move |command| Output {
        code: Some(0),
        stdout: git(&now.lock().unwrap(), command).into_bytes(),
        ..Output::default()
    });
    (repo, exec)
}

fn git(repo: &Repo, command: &Command) -> String {
    let is = |word: &str| command.argv.iter().any(|arg| arg == word);
    let folder = command.cwd.as_deref().unwrap_or_default();
    if is("worktree") {
        format!("worktree {folder}\nHEAD aaa\nbranch refs/heads/{}\n", repo.branch)
    } else if is("refs/heads") {
        "feature\nother\n".into()
    } else if is("--no-color") {
        repo.patch.clone()
    } else if is("--cached") {
        String::new()
    } else if is("--numstat") {
        "1\t1\tsrc/a.rs\0".into()
    } else if is("--name-status") {
        "M\0src/a.rs\0".into()
    } else {
        String::new()
    }
}

/// The Changes page on that repository, once the diff of its file is there.
async fn changes_of(store: &mut Store, woken: &Notify) -> ChangesPage {
    store.open(Page::Project("h/cards".into()));
    store.show_tab(PanelTab::Changes);
    let mut changes = ChangesPage::default();
    follow(&mut changes, store, woken, |changes| !changes.patch().is_empty()).await;
    changes
}

async fn follow(changes: &mut ChangesPage, store: &Store, woken: &Notify, is_done: impl Fn(&ChangesPage) -> bool) {
    until(woken, || {
        changes.poll(store);
        is_done(changes)
    })
    .await;
}

/// Comments on the first line of the open file.
fn comment(changes: &mut ChangesPage, text: &str) {
    let line = Line {
        side: Side::New,
        number: 1,
    };
    changes.write_on(Lines { start: line, end: line });
    changes.keep_words(text);
    changes.keep_writing();
}

#[tokio::test]
async fn the_comments_go_to_the_agent_with_their_lines_as_they_are_then() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (repo, exec) = repository();
    let (mut store, woken) = store_running(&vibestd, exec).await;
    let mut changes = changes_of(&mut store, &woken).await;
    let agent = store.group().unwrap().sessions[0].clone();
    let send = format!("POST /api/session/{}/send", agent.id());
    let ack = json!({ "sessionId": agent.id(), "environmentId": agent.environment_id() });
    vibestd.data().answers.insert(send.clone(), ack);
    changes.choose_agent(agent.key());
    comment(&mut changes, "Say what it does.");

    // The agent writes a line above it, which the page has not read yet.
    repo.lock().unwrap().patch = PATCH.replace("+1,2 @@\n", "+1,3 @@\n+// The start.\n");
    changes.send_comments(&store);
    follow(&mut changes, &store, &woken, |changes| !changes.is_sending()).await;
    let asked = vibestd.asked(&send);
    assert_eq!(asked.len(), 1);
    let text = asked[0].body.as_ref().unwrap()["text"].as_str().unwrap();
    assert_eq!(
        text,
        "Please go through these comments on the changes of feature in /work/cards.

src/a.rs, line 2:
```diff
 fn main() {
```
Say what it does.
"
    );
    assert!(changes.review().unwrap().unsent().is_empty());
}

#[tokio::test]
async fn the_comments_are_for_the_agent_whose_changes_are_open() {
    let mut focus = fixture("focus");
    let helpers = focus["steps"][2]["lists"]["sessions"].as_array_mut().unwrap();
    let helper = helpers.iter_mut().find(|helper| helper["title"] == "Helper D").unwrap();
    helper["directory"] = json!("/work/cards/src");
    let vibestd = FakeVibestd::from_state_fixture(&focus);
    let (mut store, woken) = store_running(&vibestd, repository().1).await;
    let changes = changes_of(&mut store, &woken).await;
    let title = |session: Option<&Session>| session.map(|session| session.session.title.to_string());
    assert_ne!(title(store.session()), Some("Helper D".into()));
    assert_eq!(title(changes.agent(&store)), Some("Helper D".into()));
}

#[tokio::test]
async fn the_changes_of_a_helper_are_those_of_its_folder_until_others_are_shown() {
    let mut focus = fixture("focus");
    let sessions = focus["steps"][2]["lists"]["sessions"].as_array_mut().unwrap();
    let helper = sessions.iter_mut().find(|session| session["title"] == "Helper D");
    helper.unwrap()["directory"] = json!("/trees/film");
    let vibestd = FakeVibestd::from_state_fixture(&focus);
    let (mut store, _) = store_running(&vibestd, repository().1).await;
    store.open(Page::Project("h/cards".into()));
    let folder = |store: &Store| store.changes_target().unwrap().place.wanted;
    let own = folder(&store);
    let mut sessions = store.group().unwrap().sessions.iter();
    let helper = sessions.find(|session| session.session.title.as_str() == "Helper D");
    let helper = helper.unwrap().clone();
    store.show_changes_of(&helper);
    assert!(store.shows(PanelTab::Changes));
    assert_eq!(folder(&store), "/trees/film");
    store.show_changes();
    assert_eq!(folder(&store), own);
}

#[tokio::test]
async fn comments_and_seen_files_outlive_a_restart() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (repo, exec) = repository();
    let (mut store, woken) = store_running(&vibestd, exec.clone()).await;
    let mut changes = changes_of(&mut store, &woken).await;
    comment(&mut changes, "Say what it does.");
    changes.toggle_seen();
    changes.keep(&mut store);

    // A played vibestd has its events for one window.
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut after, woken) = store_running(&vibestd, exec).await;
    after.restore(store.saved());
    let mut changes = changes_of(&mut after, &woken).await;
    let file = changes.open().unwrap().clone();
    assert_eq!(changes.comments_on(&file), 1);
    assert!(changes.is_seen(&file));

    // They are about their branch alone.
    repo.lock().unwrap().branch = "other";
    changes.refresh(&after);
    follow(&mut changes, &after, &woken, |changes| changes.review().is_none()).await;
    // A file that is another one now is not seen any more.
    *repo.lock().unwrap() = Repo {
        branch: "feature",
        patch: PATCH.replace("2222", "3333"),
    };
    changes.refresh(&after);
    follow(&mut changes, &after, &woken, |changes| changes.review().is_some()).await;
    assert_eq!(changes.comments_on(&file), 1);
    assert!(!changes.is_seen(&file));
}
