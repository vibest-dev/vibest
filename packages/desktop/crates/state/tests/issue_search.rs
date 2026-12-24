use std::collections::HashMap;

use serde_json::{Value, json};
use vibest_api::types::{IssueInfo, IssueStatus};
use vibest_state::issue_search::IssueSearch;
use vibest_state::issues::{IssueLinks, IssueTarget, issue_results};
use vibest_state::panel_state::PanelState;

fn issue(status: &str, artifacts: Value) -> IssueInfo {
    serde_json::from_value(json!({
        "issueId": "iss_000000000001FixtureFixture", "projectId": "prj_000000000001FixtureFixture", "number": 1,
        "title": "Ship login", "status": status, "artifacts": artifacts, "sessions": [], "createdAt": 0, "updatedAt": 0
    }))
    .unwrap()
}

fn project(name: &str) -> (String, String) {
    ("here".into(), name.into())
}

#[test]
fn each_project_keeps_its_words_and_its_statuses() {
    let mut search = IssueSearch::default();
    assert!(search.enter(project("shop")));
    search.search("login");
    search.toggle_status(IssueStatus::Todo);
    assert!(search.enter(project("docs")));
    assert_eq!((search.query.as_str(), search.statuses.len()), ("", 0));
    assert!(search.enter(project("shop")));
    assert_eq!(search.query, "login");
    assert!(search.statuses.contains(&IssueStatus::Todo));
    assert!(!search.enter(project("shop")));
}

#[test]
fn an_issue_that_was_left_out_is_shown_and_marked() {
    let issues = [issue("done", json!([]))];
    let (mut search, mut panel) = (IssueSearch::default(), PanelState::default());
    let rows = |search: &IssueSearch, panel: &PanelState| -> usize {
        let (past, headings) = (HashMap::new(), HashMap::new());
        let links = IssueLinks {
            sessions: &[],
            past: &past,
            headings: &headings,
        };
        let results = issue_results(&issues, &links, &search.filter(panel));
        results.groups.iter().map(|group| group.rows.len()).sum()
    };
    search.search("no such words");
    search.toggle_status(IssueStatus::Todo);
    assert_eq!(rows(&search, &panel), 0);
    search.lead_to(&issues[0], &mut panel);
    assert_eq!(rows(&search, &panel), 1);
    assert_eq!(search.marked.as_deref(), Some(issues[0].issue_id.as_str()));
    search.search("login");
    assert_eq!(search.marked, None);
}

#[test]
fn an_issue_with_only_a_link_opens_it() {
    let issues = [issue("todo", json!(["https://example.com/plan"]))];
    let (past, headings) = (HashMap::new(), HashMap::new());
    let links = IssueLinks {
        sessions: &[],
        past: &past,
        headings: &headings,
    };
    let results = issue_results(&issues, &links, &IssueSearch::default().filter(&PanelState::default()));
    let row = results.groups.iter().find_map(|group| group.rows.first()).unwrap();
    assert_eq!(row.opens(), Some(IssueTarget::Url("https://example.com/plan")));
}
