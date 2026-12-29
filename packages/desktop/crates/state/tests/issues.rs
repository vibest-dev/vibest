//! What Issues shows of an issue, in which order, and where a search finds it.

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{Value, json};
use vibest_api::types::{IssueInfo, SessionState};
use vibest_state::identity::RowId;
use vibest_state::issue_search::IssueSearch;
use vibest_state::issues::{
    FoundIn, IssueLinks, IssueResults, IssueText, PastSession, heading_key, issue_parts, issue_results, whole_columns,
};
use vibest_state::model::{AgentStatus, Session};
use vibest_state::panel_state::{IssuesView, PanelState};
use vibest_state::pulls::{PullRow, PullState};

const HERE: &str = "00000000-0000-4000-8000-000000000001";
const PROJECT: &str = "prj_000000000001FixtureFixture";

fn session_id(number: u64) -> String {
    format!("ses_{number:012}FixtureFixture")
}

/// `changed` is when it changed last.
fn issue(number: u64, title: &str, status: &str, changed: u64, sessions: &[u64], artifacts: &[&str]) -> IssueInfo {
    let of = |number: &u64| json!({ "environmentId": HERE, "sessionId": session_id(*number) });
    serde_json::from_value(json!({
        "issueId": format!("iss_{number:012}FixtureFixture"), "projectId": PROJECT,
        "number": number, "title": title, "status": status, "artifacts": artifacts,
        "sessions": sessions.iter().map(of).collect::<Vec<_>>(), "createdAt": 0, "updatedAt": changed
    }))
    .unwrap()
}

fn agent(number: u64, title: &str, status: AgentStatus, active_at: u64) -> Session {
    let state = if status == AgentStatus::Unknown {
        "stopped"
    } else {
        "running"
    };
    let info = json!({
        "environmentId": HERE, "sessionId": session_id(number), "projectId": PROJECT,
        "parentSessionId": null, "title": title, "agent": "general", "harness": "pi", "provider": null, "model": null,
        "runtime": "hc", "directory": "/work", "terminal": null, "to": [], "task": null, "execution": null,
        "state": state, "createdAt": 0, "activeAt": active_at
    });
    Session {
        session: serde_json::from_value(info).unwrap(),
        limit: None,
        local: true,
        parent: None,
        address: None,
        status,
        branch: String::new(),
        away: false,
        is_starting: false,
    }
}

fn pull(number: u64, title: &str, state: &str) -> PullRow {
    let row: Value = json!({
        "url": url(number), "repository": "Acme/shop", "number": number, "title": title, "state": state,
        "additions": 0, "deletions": 0, "updatedAt": 0, "blockers": [], "agent": null
    });
    serde_json::from_value(row).unwrap()
}

fn url(number: u64) -> String {
    format!("https://github.com/acme/shop/pull/{number}")
}

/// The words that a search marks.
fn marked(text: &IssueText) -> Vec<&str> {
    text.matches.iter().map(|found| &text.value[found.clone()]).collect()
}

#[derive(Default)]
struct Page {
    issues: Vec<IssueInfo>,
    sessions: Vec<Session>,
    earlier: HashMap<RowId, Arc<Session>>,
    past: HashMap<RowId, PastSession>,
    headings: HashMap<String, String>,
    pulls: Vec<PullRow>,
    search: IssueSearch,
    panel: PanelState,
}

impl Page {
    fn of(issues: impl IntoIterator<Item = IssueInfo>) -> Self {
        Self {
            issues: issues.into_iter().collect(),
            ..Self::default()
        }
    }

    /// Puts each agent where the client has it: one that stopped is not among those that run.
    fn with(&mut self, agents: impl IntoIterator<Item = Session>) {
        for agent in agents {
            if agent.is_live() {
                self.sessions.push(agent);
            } else {
                self.earlier.insert(agent.key(), agent.into());
            }
        }
    }

    fn links(&self) -> IssueLinks<'_> {
        IssueLinks {
            sessions: &self.sessions,
            earlier: &self.earlier,
            past: &self.past,
            headings: &self.headings,
            pulls: &self.pulls,
        }
    }

    fn results(&self, columns: usize) -> IssueResults<'_> {
        issue_results(&self.issues, &self.links(), &self.search.filter(columns, &self.panel))
    }

    /// The numbers of the issues that are shown, group by group.
    fn shown(&self) -> Vec<Vec<u64>> {
        let results = self.results(1);
        let numbers = results.groups.iter().map(|group| group.rows.iter());
        numbers
            .map(|rows| rows.map(|row| row.issue.number.get()).collect())
            .collect()
    }

    fn found(&mut self, words: &str) -> Vec<u64> {
        self.search.search(words);
        let results = self.results(1);
        results.hits.iter().map(|issue| issue.number.get()).collect()
    }
}

#[test]
fn what_needs_the_person_or_failed_comes_first_and_then_the_last_change() {
    let mut page = Page::of([
        issue(1, "Old", "todo", 10, &[], &[]),
        issue(2, "New", "todo", 40, &[], &[]),
        issue(3, "Works", "todo", 30, &[1], &[]),
        issue(4, "Failed", "todo", 20, &[2], &[]),
        issue(5, "Asks", "todo", 25, &[1, 3], &[]),
        issue(6, "Look at it", "in_review", 5, &[], &[]),
    ]);
    page.with([
        agent(1, "Builder", AgentStatus::Working, 0),
        agent(2, "Tester", AgentStatus::Error, 0),
        agent(3, "Writer", AgentStatus::Blocked, 0),
    ]);
    assert_eq!(page.shown(), [vec![6], vec![5, 4, 2, 3, 1]]);
}

#[test]
fn a_card_names_the_agents_that_stand_and_counts_the_rest() {
    let artifacts = [
        "artifacts/plan.md",
        "artifacts/pictures/a.png",
        "https://example.com",
        &url(7),
        &url(9),
        &url(8),
    ];
    let mut page = Page::of([
        issue(1, "Cart", "in_progress", 0, &[1, 2, 3, 4, 5, 6, 7], &artifacts),
        issue(2, "Free", "todo", 0, &[], &[]),
        issue(3, "Over", "done", 0, &[], &[]),
    ]);
    page.with([
        agent(1, "Idle", AgentStatus::Idle, 90),
        agent(2, "Works", AgentStatus::Working, 10),
        agent(3, "Works last", AgentStatus::Working, 20),
        agent(4, "Stopped", AgentStatus::Unknown, 80),
        agent(5, "Failed", AgentStatus::Error, 5),
        agent(6, "Asks", AgentStatus::Blocked, 6),
        agent(7, "Finished", AgentStatus::Done, 70),
    ]);
    page.pulls = vec![pull(7, "Cart total", "open"), pull(9, "Newer", "merged")];
    let results = page.results(1);
    let row = &results.groups[0].rows[0];
    let names = |agents: &[&Session]| agents.iter().map(|s| s.session.title.to_string()).collect::<Vec<_>>();
    assert_eq!(names(&row.agents), ["Asks", "Failed", "Works last"]);
    assert_eq!(row.more_agents, 1);
    assert_eq!((row.files, row.links, row.more_pulls), (2, 1, 2));
    // The open one goes before the newest.
    let pull = row.pull.as_ref().unwrap();
    assert_eq!((pull.number, pull.state()), (7, Some(PullState::Open)));
    assert!(!row.wants_agent);
    let free = &results.groups[1].rows[0];
    assert!(free.wants_agent && free.pull.is_none());
    assert_eq!(results.groups.len(), 3);
}

#[test]
fn the_page_of_an_issue_has_all_it_links_to() {
    let artifacts = [
        "artifacts/plan.md",
        "artifacts/notes.md",
        "https://example.com",
        &url(8),
    ];
    let mut page = Page::of([issue(1, "Cart", "todo", 0, &[1, 2, 3, 4], &artifacts)]);
    page.with([
        agent(1, "Idle", AgentStatus::Idle, 90),
        agent(2, "Stopped", AgentStatus::Unknown, 80),
    ]);
    let past = PastSession {
        title: "Put away".into(),
        harness: "pi".into(),
        state: SessionState::Archived,
        active_at: 85,
    };
    page.past.insert(RowId::session(HERE, &session_id(3)), past);
    page.headings.insert(heading_key(PROJECT, "plan.md"), "The plan".into());
    let parts = issue_parts(&page.issues[0], &page.links());
    assert_eq!(parts.agents.len(), 1);
    let ended = parts
        .ended
        .iter()
        .map(|agent| (agent.title, agent.word(), agent.is_listed));
    let ended: Vec<_> = ended.collect();
    // The last one was not read yet.
    let expected = [
        ("Put away", Some("Archived"), false),
        ("Stopped", Some("Stopped"), true),
        ("", None, false),
    ];
    assert_eq!(ended, expected);
    let files: Vec<_> = parts.files.iter().map(|file| (file.path, file.title)).collect();
    assert_eq!(files, [("plan.md", "The plan"), ("notes.md", "notes.md")]);
    assert_eq!((parts.pulls[0].number, parts.pulls[0].state()), (8, None));
    assert_eq!(parts.links, ["https://example.com"]);
}

#[test]
fn a_search_finds_an_issue_by_its_number_its_title_and_what_the_list_knows_of_its_links() {
    let mut page = Page::of([
        issue(12, "Ship login", "todo", 10, &[], &[]),
        issue(
            120,
            "Cart",
            "todo",
            20,
            &[1, 2, 3],
            &["artifacts/login.md", "artifacts/login-old.md", &url(1634)],
        ),
        issue(3, "Fix 12 bugs", "todo", 30, &[], &[]),
        issue(4, "Docs", "done", 40, &[], &[]),
    ]);
    page.with([
        agent(1, "Reviewer", AgentStatus::Idle, 0),
        agent(2, "Builder", AgentStatus::Unknown, 0),
    ]);
    // The number itself, then one that starts with it, then a title that has it.
    assert_eq!(page.found("12"), [12, 120, 3]);
    assert_eq!(page.found(" I-12 "), [12, 120]);
    assert_eq!(page.found("LOGIN"), [12, 120]);
    assert_eq!(page.found("#1634"), [120]);
    assert_eq!(page.found("reviewer"), [120]);
    assert_eq!(page.found("builder"), [120]);
    assert_eq!(page.found("docs"), [4]);
    assert_eq!(page.found("no such words"), [0; 0]);
    // What was read for a page that was open changes nothing.
    let past = PastSession {
        title: "Put away".into(),
        harness: "pi".into(),
        state: SessionState::Archived,
        active_at: 85,
    };
    page.past.insert(RowId::session(HERE, &session_id(3)), past);
    page.headings
        .insert(heading_key(PROJECT, "login.md"), "How people sign in".into());
    page.pulls = vec![pull(1634, "Count the discounts", "merged")];
    let read = ["put away", "sign in", "discounts"].map(|words| page.found(words));
    assert!(read.iter().all(Vec::is_empty));

    page.search.search("12");
    let results = page.results(1);
    let [exact, start, title] = &results.groups[0].rows[..] else {
        panic!("three issues");
    };
    assert_eq!((marked(&exact.number), marked(&exact.title)), (vec!["12"], vec![]));
    assert_eq!(marked(&start.number), ["12"]);
    assert_eq!((marked(&title.number), marked(&title.title)), (vec![], vec!["12"]));

    page.search.search("login");
    let results = page.results(1);
    let [_, elsewhere] = &results.groups[0].rows[..] else {
        panic!("two issues");
    };
    let found = elsewhere.found.as_ref().unwrap();
    assert_eq!(
        (found.place, found.text.value.as_str()),
        (FoundIn::File, "artifacts/login.md")
    );
    assert_eq!((marked(&found.text), found.more), (vec!["login"], 1));
}

#[test]
fn a_search_finds_what_nobody_opened_in_columns_that_are_folded() {
    let mut page = Page::of([
        issue(12, "Ship login", "todo", 10, &[], &["artifacts/plan.md"]),
        issue(4, "Login page", "done", 40, &[], &[]),
    ]);
    page.search
        .toggle(1, vibest_api::types::IssueStatus::Todo, &mut page.panel);
    assert!(page.shown().iter().all(Vec::is_empty));
    assert_eq!(page.found("login"), [12, 4]);
    assert_eq!(page.found("plan.md"), [12]);
    assert_eq!(page.shown(), [[12]]);
}

#[test]
fn what_needs_the_person_stays_first_in_a_search() {
    let mut page = Page::of([
        issue(12, "Ship login", "todo", 10, &[], &[]),
        issue(3, "Fix 12 bugs", "todo", 5, &[1], &[]),
    ]);
    page.with([agent(1, "Asks", AgentStatus::Blocked, 0)]);
    assert_eq!(page.found("12"), [3, 12]);
}

#[test]
fn what_is_over_is_folded_and_opens_twenty_at_a_time() {
    let mut page = Page::of((1..=45).map(|number| issue(number, "Over", "done", number, &[], &[])));
    let rows = |page: &Page| {
        let results = page.results(1);
        (results.groups[0].count, results.groups[0].rows.len())
    };
    assert_eq!(rows(&page), (45, 0));
    page.search
        .toggle(1, vibest_api::types::IssueStatus::Done, &mut page.panel);
    assert_eq!(rows(&page), (45, 20));
    page.search.show_more(vibest_api::types::IssueStatus::Done);
    assert_eq!(rows(&page), (45, 40));
    page.search.search("over");
    assert_eq!(rows(&page), (45, 45));
}

#[test]
fn a_board_has_only_whole_columns_and_says_what_is_out_of_sight() {
    let fits = |room| whole_columns(room, 240.0, 8.0);
    assert_eq!([100.0, 487.0, 488.0, 735.0, 736.0].map(fits), [1, 1, 2, 2, 3]);
    let status = ["in_review", "blocked", "in_progress", "todo", "backlog", "done"];
    let issues = (1..)
        .zip(status)
        .map(|(number, status)| issue(number, "One", status, 0, &[], &[]));
    let mut page = Page::of(issues);
    page.search.columns = 3;
    let names = |page: &Page, first: usize| {
        let results = page.results(3);
        let (shown, away) = results.columns(first, 3);
        let names = |groups: Vec<_>| -> Vec<String> {
            let name = |group: &vibest_state::issues::IssueGroup| group.status.to_string();
            groups.into_iter().map(name).collect()
        };
        (names(shown), names(away))
    };
    let (shown, away) = names(&page, 0);
    assert_eq!(shown, ["in_review", "blocked", "in_progress"]);
    assert_eq!(away, ["todo", "backlog", "done"]);
    // The last columns fill the room.
    assert_eq!(names(&page, 9).0, ["in_progress", "todo", "backlog"]);

    use vibest_api::types::IssueStatus;
    page.search.toggle(3, IssueStatus::Done, &mut page.panel);
    let at = page.results(3).open_at(IssueStatus::Done).unwrap();
    page.search.bring(at);
    let (shown, away) = names(&page, page.search.first);
    assert_eq!(shown, ["todo", "backlog", "done"]);
    assert_eq!(away, ["in_review", "blocked", "in_progress"]);
    page.search.bring(0);
    assert_eq!(page.search.first, 0);

    // Folding a group in the side list (1 column) folds only the list without hiding the wide board column.
    page.search.toggle(1, IssueStatus::Todo, &mut page.panel);
    assert!(
        page.results(1)
            .groups
            .iter()
            .find(|group| group.status == IssueStatus::Todo)
            .unwrap()
            .folded
    );
    assert!(
        !page
            .results(3)
            .groups
            .iter()
            .find(|group| group.status == IssueStatus::Todo)
            .unwrap()
            .folded
    );
}

#[test]
fn one_column_is_a_list_and_two_are_one_until_the_board_is_chosen() {
    let (mut search, mut panel) = (IssueSearch::default(), PanelState::default());
    assert_eq!(
        [1, 2, 3].map(|columns| search.view(columns, &panel)),
        [IssuesView::List, IssuesView::List, IssuesView::Board]
    );
    search.columns = 2;
    search.turn(&mut panel);
    assert_eq!(search.view(2, &panel), IssuesView::Board);
    search.columns = 3;
    search.turn(&mut panel);
    assert_eq!(
        [1, 2, 3].map(|columns| search.view(columns, &panel)),
        [IssuesView::List, IssuesView::Board, IssuesView::List]
    );
    assert_eq!(panel.issues_view, IssuesView::List);
}
