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

#[test]
fn a_search_goes_round_its_matches() {
    let mut search = IssueSearch::default();
    assert_eq!((search.beside(false, 3), search.beside(true, 3)), (1, 2));
    search.hit = 2;
    assert_eq!((search.beside(false, 3), search.beside(true, 3)), (0, 1));
    assert_eq!((search.beside(false, 0), search.beside(true, 0)), (0, 0));
}
