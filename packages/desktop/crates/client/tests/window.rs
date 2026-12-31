//! What the window shows, without a window: the store and the folder of Files over a fixture played from memory.

#![allow(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test reads its fixture, and ends where something is not as it should be"
)]

#[path = "window/comments.rs"]
mod comments;
#[path = "window/page_comments.rs"]
mod page_comments;
#[path = "window/pages.rs"]
mod pages;
mod playing;
#[path = "window/sidebar.rs"]
mod sidebar;

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::markdown_files::{Machine, Scope};

use serde_json::{Value, json};
use tokio::sync::Notify;
use vibest_client::changes::{NO_REPOSITORY, read};
use vibest_client::changes_page::ChangesPage;
use vibest_client::exec::{Command, Exec, Output};
use vibest_client::fake::FakeVibestd;
use vibest_client::folder::Folder;
use vibest_client::panel_pages::Pages;
use vibest_client::prose_files::{scope_session, scope_workflow};
use vibest_client::pulls_page::{Patch, PullsPage, PullsWatch, Section};
use vibest_client::store::{Event, Page, STORE, Store};
use vibest_kernel::{App, Slot};
use vibest_state::changes::{Selection, Target};
use vibest_state::comments::{Line, Lines, Side};
use vibest_state::file_meta::TreeRoot;
use vibest_state::model::Session;
use vibest_state::panel_state::{FIRST, PanelItem, TabDrop};
use vibest_state::panel_tabs::{FileMark, FilePull, PanelFile, PanelTab, WorkflowRef};
use vibest_state::pulls::PullState;
use vibest_state::worktrees::{Place, Repository};

use playing::{store_running, until, work};

fn fixture(name: &str) -> Value {
    let path = format!(
        "{}/../../../../packages/state/fixtures/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

async fn store() -> Store {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    store_over(&vibestd, &json!([])).await.0
}

/// The store over a played vibestd and these programs, once its projects are there, and what wakes it.
async fn store_over(vibestd: &FakeVibestd, programs: &Value) -> (Store, Arc<Notify>) {
    store_running(vibestd, Exec::played(programs)).await
}

#[tokio::test]
async fn the_key_that_closes_a_tab_closes_the_panels_after_a_click_there() {
    let mut store = store().await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    store.show_tab(PanelTab::Issues);
    assert!(!store.close_panel_tab());
    store.set_in_panel(true);
    assert!(store.close_panel_tab());
    assert!(
        store
            .panel()
            .layout
            .place_of(&PanelItem::Tab(PanelTab::Issues))
            .is_none()
    );
    // Another tab of the conversation takes the keyboard.
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    assert!(!store.close_panel_tab());
}

#[tokio::test]
async fn a_pull_request_has_a_page_in_a_project_on_github() {
    const PULL: &str = "https://github.com/acme/vibest/pull/31";
    let mut elsewhere = store().await;
    elsewhere.open(Page::Project(ProjectKey::repository("h/cards")));
    assert!(!elsewhere.open_pull(PULL));
    let vibestd = FakeVibestd::from_state_fixture(&fixture("machines"));
    let (mut store, _) = store_over(&vibestd, &json!([])).await;
    store.open(Page::Project(ProjectKey::repository("github.com/acme/vibest")));
    assert!(store.open_pull(PULL));
    assert_eq!(store.panel().focused().active(), &PanelItem::Tab(PanelTab::Prs));
    let page = store.panel().lists.open(PanelTab::Prs).unwrap();
    assert_eq!((page.path.as_str(), page.pull.as_ref().unwrap().number), (PULL, 31));
}

#[tokio::test]
async fn a_link_in_a_terminal_opens_its_file_at_the_line() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let found = json!([{ "words": ["README.md"], "in": "/work", "stdout": "2\0text\0/work/README.md" }]);
    let (mut store, woken) = store_over(&vibestd, &found).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    store.open_link(None, Some("/work".into()), vec!["README.md:3".into()]);
    until(&woken, || {
        store.poll();
        store.panel().focused().active().file().is_some()
    })
    .await;
    let file = store.panel().focused().active().file().unwrap().clone();
    assert_eq!(file.path, "/work/README.md");
    assert!(!store.panel().focused().options.md_source);
    assert_eq!(store.take_lines(&file), Some(FileMark::Lines(3..=3)));
}

#[tokio::test]
async fn of_the_ways_a_path_reads_the_one_on_the_other_machine_opens() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    // The second path asked for is the first reading without its line.
    let found = json!([{
        "words": ["/work/docs/a.md:3", "/work/docs/a.md", "/work/do"],
        "stdout": "2\0text\0/work/docs/a.md"
    }]);
    let (mut store, woken) = store_over(&vibestd, &found).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let readings = vec!["/work/docs/a.md:3".into(), "/work/do".into()];
    store.open_link(Some("m1".into()), Some("/work".into()), readings);
    until(&woken, || {
        store.poll();
        store.panel().focused().active().file().is_some()
    })
    .await;
    let file = store.panel().focused().active().file().unwrap().clone();
    assert_eq!(
        (file.path.as_str(), file.on.as_deref()),
        ("/work/docs/a.md", Some("m1"))
    );
    assert_eq!(store.take_lines(&file), Some(FileMark::Lines(3..=3)));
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
async fn a_page_works_for_another_tab_that_shows_what_it_knows() {
    static LISTS: Slot<Pages<String>> = Slot::new();
    const LIST: PanelItem = PanelItem::Tab(PanelTab::Prs);
    let mut app = App::new(&[|builder| {
        builder.slot(&LISTS);
    }]);
    app.put(&STORE, store().await);
    let sync = |app: &mut App| Pages::sync_for(app, &LISTS, PanelTab::Prs, |_, item| item.page() == PanelTab::Issues);
    app[&STORE].open(Page::Project(ProjectKey::repository("h/cards")));
    app[&STORE].change_panel(|panel| panel.close_item(&LIST));
    app[&STORE].show_tab(PanelTab::Issues);
    let list = sync(&mut app)[0];
    assert_eq!(app[&LISTS].shown(list), Some(&LIST));
    app[&LISTS][list] = "read".into();
    // It stays, and rests, while the other tab is not in front.
    app[&STORE].show_tab(PanelTab::Overview);
    sync(&mut app);
    assert_eq!((app[&LISTS].shown(list), app[&LISTS][list].as_str()), (None, "read"));
    app[&STORE].show_tab(PanelTab::Prs);
    assert!(sync(&mut app) == [list]);
    assert_eq!(app[&LISTS].shown(list), Some(&LIST));
}

#[tokio::test]
async fn the_window_comes_back_as_it_was() {
    let mut before = store().await;
    let last = before.groups().last().unwrap().key.clone();
    before.open(Page::Project(last.clone()));
    before.set_sidebar_width(300.);
    before.change_panel(|panel| {
        panel.layout.move_tab(
            &PanelItem::Tab(PanelTab::Agents),
            FIRST,
            TabDrop::Edge(vibest_state::split_layout::Side::Down),
        )
    });
    assert!(before.shows(PanelTab::Agents) && before.shows(PanelTab::Overview));
    let first = before.groups()[0].key.clone();
    before.open(Page::Project(first));
    assert!(!before.panel().layout.tree.is_split());
    before.open(Page::Project(last.clone()));
    before.keep("agentFolds", ["a"]);
    let mut after = store().await;
    after.restore(before.saved());
    assert_eq!(after.group().unwrap().key, last);
    assert_eq!(after.page(), before.page());
    assert!(after.shows(PanelTab::Agents) && after.shows(PanelTab::Overview));
    assert_eq!(after.kept::<Vec<String>>("agentFolds"), Some(vec!["a".to_string()]));
    assert_eq!(after.saved(), before.saved());
}

#[tokio::test]
async fn a_remote_search_failure_is_not_an_empty_result() {
    use vibest_client::content_search::Search;

    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let programs = json!([
        { "words": ["search", "absent"], "code": 1 },
        { "words": ["search", "broken"], "code": 2 },
    ]);
    let (store, woken) = store_over(&vibestd, &programs).await;
    let root = TreeRoot {
        on: Some("mini".into()),
        cwd: Some("/work".into()),
        ..TreeRoot::default()
    };
    let mut empty = Search::start(&store, &root, "absent", None);
    let mut failed = Search::start(&store, &root, "broken", None);
    until(&woken, || empty.has_news() && failed.has_news()).await;
    empty.poll();
    failed.poll();
    assert!(matches!(empty, Search::Done(Ok(found)) if found.hits.is_empty()));
    assert!(matches!(failed, Search::Done(Err(_))));
}

#[tokio::test]
async fn a_remote_edit_with_the_same_listing_refreshes_hits_without_blanking_them() {
    use vibest_client::content_search::Search;
    use vibest_client::files_page::FilesPage;
    use vibest_state::panel_tabs::FileProject;

    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let searches = AtomicUsize::new(0);
    let exec = Exec::fake(move |command| {
        let stdout = if command.argv.last().is_some_and(|arg| arg == "/work/") {
            "f\0notes.md\0".to_string()
        } else if command.argv.iter().any(|arg| arg == "search") {
            let line = searches.fetch_add(1, Ordering::Relaxed) + 1;
            format!("notes.md\0{line}\0word\n")
        } else {
            String::new()
        };
        Output {
            code: Some(0),
            stdout: stdout.into_bytes(),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    store.open_file(
        PanelFile {
            on: Some("mini".into()),
            path: "/work/notes.md".into(),
            project: Some(FileProject {
                directory: "/work".into(),
                label: "work".into(),
            }),
            ..PanelFile::default()
        },
        None,
    );
    let item = Some(store.panel().focused().active());
    let mut page = FilesPage::default();
    page.poll(&store, item);
    page.search_contents(&store, "word".into());
    let line = |page: &FilesPage| {
        let found = page.search.as_ref()?.result()?.as_ref().ok()?;
        Some(found.hits.first()?.line)
    };
    until(&woken, || {
        page.poll(&store, item);
        line(&page) == Some(1)
    })
    .await;
    // Unlike other window events, the unwatched folder's timer takes ten seconds.
    tokio::time::timeout(std::time::Duration::from_secs(15), async {
        while matches!(page.search, Some(Search::Done(_))) {
            woken.notified().await;
            page.poll(&store, item);
        }
    })
    .await
    .unwrap();
    assert_eq!(line(&page), Some(1));
    until(&woken, || {
        page.poll(&store, item);
        line(&page) == Some(2)
    })
    .await;
    page.search_contents(&store, "different".into());
    assert_eq!(line(&page), None);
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
    let (detail, refusal) = (
        github("pullDetail"),
        Arc::new(Mutex::new("gh: Server Error (HTTP 502)")),
    );
    let refused = refusal.clone();
    let exec = Exec::fake(move |command| {
        let is_diff = command.argv.last().is_some_and(|last| last.starts_with("repos/"));
        let stdout = if is_diff {
            "diff --git a/a b/a\n"
        } else {
            detail.as_str()
        };
        let stderr = if is_diff { *refused.lock().unwrap() } else { "" };
        Output {
            code: Some(i32::from(!stderr.is_empty())),
            stdout: stdout.into(),
            stderr: stderr.into(),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    store.open(Page::Project(ProjectKey::repository("github.com/acme/vibest")));
    let pull = PanelFile {
        path: "https://github.com/acme/vibest/pull/25".into(),
        pull: Some(Box::new(FilePull::new(25, PullState::Open))),
        ..PanelFile::default()
    };
    store.open_item(PanelItem::File(pull), true);
    let mut pulls = PullsPage::default();
    until(&woken, || {
        // GitHub says that it is merged, which its tab shows.
        let update = pulls.poll(&store, Some(store.panel().focused().active()), PullsWatch::Live);
        update.states.values().any(|state| *state == PullState::Merged)
    })
    .await;
    pulls.show_section(&store, Section::Changes);
    until(&woken, || {
        pulls.poll(&store, Some(store.panel().focused().active()), PullsWatch::Live);
        matches!(&pulls.page().unwrap().patch, Patch::Failed(why) if why == "Server Error (HTTP 502)")
    })
    .await;
    *refusal.lock().unwrap() = "gh: Sorry, the diff exceeded the maximum number of files (300). (HTTP 406)";
    pulls.refresh(&store);
    until(&woken, || {
        pulls.poll(&store, Some(store.panel().focused().active()), PullsWatch::Live);
        matches!(pulls.page().unwrap().patch, Patch::Missing)
    })
    .await;
    *refusal.lock().unwrap() = "";
    pulls.refresh(&store);
    until(&woken, || {
        pulls.poll(&store, Some(store.panel().focused().active()), PullsWatch::Live);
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
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    store.show_tab(PanelTab::Changes);
    let mut changes = ChangesPage::default();
    follow(&mut changes, store, woken, |changes, _| !changes.patch().is_empty()).await;
    changes
}

async fn follow(
    changes: &mut ChangesPage,
    store: &mut Store,
    woken: &Notify,
    is_done: impl Fn(&ChangesPage, &Store) -> bool,
) {
    until(woken, || {
        store.poll();
        changes.poll(store);
        is_done(changes, store)
    })
    .await;
}

/// Comments on the first line of the open file.
fn comment(changes: &mut ChangesPage, store: &mut Store, text: &str) {
    let line = Line {
        side: Side::New,
        number: 1,
    };
    changes.write_on(store, Lines { start: line, end: line });
    changes.keep_words(store, text);
    changes.keep_writing(store);
}

#[tokio::test]
async fn the_diff_on_screen_stays_until_the_next_one_is_read() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let exec = Exec::fake(|command| {
        let is = |word: &str| command.argv.iter().any(|arg| arg == word);
        let both = |line: &str| [line, &line.replace("a.rs", "b.rs")].concat();
        let repo = Repo {
            branch: "feature",
            patch: PATCH.replace("a.rs", if is("src/b.rs") { "b.rs" } else { "a.rs" }),
        };
        let said = git(&repo, command);
        let stdout = match is("--numstat") || is("--name-status") {
            true => both(&said),
            false => said,
        };
        Output {
            code: Some(0),
            stdout: stdout.into_bytes(),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    let mut changes = changes_of(&mut store, &woken).await;
    let a = changes.shown().unwrap().clone();
    let b = Selection {
        path: "src/b.rs".into(),
        ..a.clone()
    };
    changes.select(&store, b.clone());
    changes.poll(&mut store);
    assert!(changes.open() == Some(&b) && changes.shown() == Some(&a));
    assert_eq!(changes.patch(), PATCH);
    follow(&mut changes, &mut store, &woken, |changes, _| {
        changes.shown() == Some(&b)
    })
    .await;
    assert_eq!(changes.patch(), PATCH.replace("a.rs", "b.rs"));
    changes.select(&store, b.clone());
    assert!(changes.open() == Some(&b) && changes.shown() == Some(&b));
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
    changes.choose_agent(&mut store, agent.key());
    let file = changes.open().unwrap().clone();
    comment(&mut changes, &mut store, "Say what it does.");
    assert_eq!(changes.comments_on(&store, &file), 1);

    // The agent writes a line above it, which the page has not read yet.
    repo.lock().unwrap().patch = PATCH.replace("+1,2 @@\n", "+1,3 @@\n+// The start.\n");
    changes.send_comments(&mut store);
    follow(&mut changes, &mut store, &woken, |changes, store| {
        !changes.is_sending(store)
    })
    .await;
    assert_eq!(changes.comments_on(&store, &file), 0);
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
    assert!(changes.review(&store).unwrap().unsent().is_empty());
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
    store.open(Page::Project(ProjectKey::repository("h/cards")));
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
async fn a_file_that_is_not_kept_goes_with_the_folder_of_its_agent() {
    let mut focus = fixture("focus");
    let sessions = focus["steps"][2]["lists"]["sessions"].as_array_mut().unwrap();
    let helper = sessions.iter_mut().find(|session| session["title"] == "Helper D");
    helper.unwrap()["directory"] = json!("/work/trees/film");
    let vibestd = FakeVibestd::from_state_fixture(&focus);
    let (mut store, _) = store_over(&vibestd, &json!([])).await;
    store.open(Page::Project(ProjectKey::repository("h/cards")));
    let titled = |store: &Store, title: &str| {
        let mut sessions = store.group().unwrap().sessions.iter();
        let session = sessions.find(|session| session.session.title.as_str() == title);
        session.unwrap().clone()
    };
    let (own, helper) = (store.session().unwrap().clone(), titled(&store, "Helper D"));
    let file = |path: &str| {
        PanelItem::File(PanelFile {
            path: path.into(),
            ..PanelFile::default()
        })
    };
    let has = |store: &Store, path: &str| store.panel().layout.place_of(&file(path)).is_some();
    store.open_item(file("/work/kept.md"), true);
    store.open_item(file("/work/looked.md"), false);
    // One beside it in the same folder leaves it.
    let beside = titled(&store, "Helper B");
    store.open_session(beside.environment_id(), beside.id());
    assert!(has(&store, "/work/looked.md"));
    store.open_session(helper.environment_id(), helper.id());
    assert!(!has(&store, "/work/looked.md") && has(&store, "/work/kept.md"));
    store.open_item(file("/work/trees/film/looked.md"), false);
    store.open_session(own.environment_id(), own.id());
    assert!(!has(&store, "/work/trees/film/looked.md") && has(&store, "/work/kept.md"));
}

#[tokio::test]
async fn a_project_without_a_repository_has_no_pages_of_git() {
    let mut focus = fixture("focus");
    focus["steps"][2]["lists"]["projects"][0]["repositories"] = json!([]);
    let vibestd = FakeVibestd::from_state_fixture(&focus);
    let (mut store, _) = store_over(&vibestd, &json!([])).await;
    store.open(Page::Project(ProjectKey::repository("h/focus")));
    assert!(store.offers(PanelTab::Changes));
    assert!(store.has_changes_of(&store.group().unwrap().sessions[0]));
    let folder = ProjectKey::Folder {
        environment_id: "00000000-0000-4000-8000-000000000001".into(),
        directory: "/work/cards".into(),
    };
    store.open(Page::Project(folder));
    assert!(!store.offers(PanelTab::Changes));
    assert!(!store.offers(PanelTab::Prs));
    assert!(store.offers(PanelTab::Files));
    assert!(!store.has_changes_of(&store.group().unwrap().sessions[0]));
}

#[tokio::test]
async fn comments_and_seen_files_outlive_a_restart() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (repo, exec) = repository();
    let (mut store, woken) = store_running(&vibestd, exec.clone()).await;
    let mut changes = changes_of(&mut store, &woken).await;
    comment(&mut changes, &mut store, "Say what it does.");
    changes.toggle_seen(&mut store);

    // A played vibestd has its events for one window.
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut after, woken) = store_running(&vibestd, exec).await;
    after.restore(store.saved());
    let mut changes = changes_of(&mut after, &woken).await;
    let file = changes.open().unwrap().clone();
    assert_eq!(changes.comments_on(&after, &file), 1);
    assert!(changes.is_seen(&after, &file));

    // They are about their branch alone.
    repo.lock().unwrap().branch = "other";
    changes.refresh(&after);
    follow(&mut changes, &mut after, &woken, |changes, store| {
        changes.review(store).is_none()
    })
    .await;
    // A file that is another one now is not seen any more.
    *repo.lock().unwrap() = Repo {
        branch: "feature",
        patch: PATCH.replace("2222", "3333"),
    };
    changes.refresh(&after);
    follow(&mut changes, &mut after, &woken, |changes, store| {
        changes.review(store).is_some()
    })
    .await;
    assert_eq!(changes.comments_on(&after, &file), 1);
    assert!(!changes.is_seen(&after, &file));
}

#[tokio::test]
async fn workflow_and_markdown_links_bind_to_their_machine_and_stay_confined() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("machines"));
    let calls = Arc::new(AtomicUsize::new(0));
    let count = calls.clone();
    let exec = Exec::fake(move |command| {
        count.fetch_add(1, Ordering::SeqCst);
        if command.argv.get(3).map(String::as_str) == Some("markdown-link")
            && command.argv.iter().any(|arg| arg == "/work/docs/plan.md")
        {
            return Output {
                code: Some(0),
                stdout: b"1\0text\0/work/docs/plan.md".to_vec(),
                ..Output::default()
            };
        }
        Output {
            code: Some(3),
            ..Output::default()
        }
    });
    let (mut store, woken) = store_running(&vibestd, exec).await;
    let remote_creator = RowId::session("00000000-0000-4000-8000-000000000002", "ses_000000000004FixtureFixture");
    until(&woken, || {
        store.poll();
        store.session_at(&remote_creator).is_some()
    })
    .await;
    // Focus the local session, then resolve a workflow that ran on mac-mini.
    store.open(Page::Project(ProjectKey::repository("github.com/acme/vibest")));
    let run = WorkflowRef {
        environment_id: "00000000-0000-4000-8000-000000000002".into(),
        run_id: "wfr_1".into(),
        creator_session_id: "ses_000000000004FixtureFixture".into(),
        title: "Checks".into(),
    };
    let workflow = scope_workflow(&store, &run);
    assert_eq!(workflow.machine, Machine::Remote("mini-hc".into()));
    assert!(workflow.roots.iter().any(|r| r == "/Volumes/SSD/vibest"));
    assert!(!workflow.roots.iter().any(|r| r == "/Users/me/code/vibest"));

    // An unreachable remote never falls back to local and runs no command.
    let away = WorkflowRef {
        environment_id: "00000000-0000-4000-8000-000000000003".into(),
        run_id: "wfr_2".into(),
        creator_session_id: "ses_away".into(),
        title: "Away".into(),
    };
    let away_scope = scope_workflow(&store, &away);
    assert_eq!(away_scope.machine, Machine::Unavailable);
    assert_eq!(
        scope_session(
            &store,
            &RowId::session("00000000-0000-4000-8000-000000000003", "ses_away")
        )
        .machine,
        Machine::Unavailable
    );

    calls.store(0, Ordering::SeqCst);
    store.take_events();
    store.open_markdown_link(away_scope, "README.md".into());
    assert!(matches!(store.take_events().as_slice(), [Event::Failed { .. }]));

    // Escaping paths fail closed without calling exec.
    let local = Scope {
        machine: Machine::Local,
        base: Some("/work".into()),
        roots: vec!["/work".into()],
        ..Scope::default()
    };
    store.open_markdown_link(local.clone(), "../../etc/passwd".into());
    until(&woken, || {
        store.poll();
        !store.take_events().is_empty()
    })
    .await;
    assert_eq!(calls.load(Ordering::SeqCst), 0);

    // A confined link with line numbers opens in Files at those lines.
    store.open_markdown_link(local, "docs/plan.md:3".into());
    until(&woken, || {
        store.poll();
        store
            .panel()
            .focused()
            .active()
            .file()
            .is_some_and(|f| f.path == "/work/docs/plan.md")
    })
    .await;
    let file = store.panel().focused().active().file().unwrap().clone();
    assert_eq!(store.take_lines(&file), Some(FileMark::Lines(3..=3)));
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}
