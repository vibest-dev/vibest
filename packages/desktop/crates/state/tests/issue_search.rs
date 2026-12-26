use vibest_api::types::IssueStatus;
use vibest_state::issue_search::IssueSearch;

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
