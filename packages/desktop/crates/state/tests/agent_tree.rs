use serde_json::json;
use vibest_state::agent_tree::{AgentFolds, Earlier, Helpers, agent_tree, helpers_at_work};
use vibest_state::focus::{AgentCard, AgentCards, focus_of, working_among};
use vibest_state::groups::ProjectGroup;
use vibest_state::identity::ProjectKey;
use vibest_state::model::{AgentStatus, Session};

const HERE: &str = "00000000-0000-4000-8000-000000000001";

#[test]
fn earlier_opens_twenty_at_a_time_in_one_project() {
    let mut earlier = Earlier::default();
    assert_eq!(earlier.shown(&ProjectKey::repository("shop")), 0);
    earlier.toggle(ProjectKey::repository("shop"));
    assert_eq!(earlier.shown(&ProjectKey::repository("shop")), 20);
    earlier.more();
    assert_eq!(earlier.shown(&ProjectKey::repository("shop")), 40);
    assert_eq!(earlier.shown(&ProjectKey::repository("docs")), 0);
    earlier.toggle(ProjectKey::repository("shop"));
    assert_eq!(earlier.shown(&ProjectKey::repository("shop")), 0);
}

fn id(number: u8) -> String {
    format!("ses_{number:012}FixtureFixture")
}

fn agent(number: u8, started_by: Option<u8>, status: AgentStatus) -> AgentCard {
    let info = json!({
        "environmentId": HERE, "sessionId": id(number), "projectId": "prj_000000000001FixtureFixture",
        "parentSessionId": started_by.map(id), "title": "Agent", "agent": "general", "harness": "pi",
        "provider": null, "model": null, "runtime": "hc", "directory": "/work", "terminal": null, "to": [],
        "task": null, "execution": null, "state": "running", "createdAt": 0, "activeAt": 0
    });
    AgentCard {
        session: Session {
            session: serde_json::from_value(info).unwrap(),
            limit: None,
            local: true,
            parent: started_by.map(id),
            address: None,
            status,
            branch: String::new(),
            away: false,
            is_starting: false,
        },
        role: None,
        started_by: None,
        issues: vec![],
    }
}

/// 1 started 4 and 2, and 2 started 3, which waits for the person.
fn agents() -> [AgentCard; 4] {
    [
        agent(1, None, AgentStatus::Working),
        agent(4, Some(1), AgentStatus::Idle),
        agent(3, Some(2), AgentStatus::Blocked),
        agent(2, Some(1), AgentStatus::Idle),
    ]
}

fn agent_of(card: &AgentCard, status: AgentStatus) -> AgentCard {
    let mut card = card.clone();
    card.session.status = status;
    card
}

fn shown(pinned: &[u8], folded: &[u8]) -> Vec<(u8, usize, usize, usize)> {
    shown_of(&agents(), pinned, folded)
}

/// The rows, each as its agent, its depth, how many are under it and how many of those wait.
fn shown_of(agents: &[AgentCard], pinned: &[u8], folded: &[u8]) -> Vec<(u8, usize, usize, usize)> {
    let is_in = |numbers: &[u8], session: &Session| numbers.iter().any(|number| id(*number) == session.id());
    let rows = agent_tree(agents, |s| is_in(pinned, s), |s| is_in(folded, s));
    let number = |session: &Session| (1..=4).find(|number| id(*number) == session.id()).unwrap();
    rows.iter()
        .map(|row| (number(&row.card.session), row.depth, row.under, row.waiting))
        .collect()
}

#[test]
fn an_agent_stands_under_the_one_that_started_it_in_the_order_of_the_list() {
    let quiet = agents().map(|card| agent_of(&card, AgentStatus::Idle));
    assert_eq!(
        shown_of(&quiet, &[], &[]),
        [(1, 0, 3, 0), (4, 1, 0, 0), (2, 1, 1, 0), (3, 2, 0, 0)]
    );
}

#[test]
fn a_pinned_agent_comes_first_in_its_level() {
    let quiet = agents().map(|card| agent_of(&card, AgentStatus::Idle));
    assert_eq!(
        shown_of(&quiet, &[2], &[]),
        [(1, 0, 3, 0), (2, 1, 1, 0), (3, 2, 0, 0), (4, 1, 0, 0)]
    );
}

#[test]
fn an_agent_that_waits_for_the_person_stands_on_top_with_the_one_that_started_it() {
    let expected = [(1, 0, 3, 1), (2, 1, 1, 1), (3, 2, 0, 0), (4, 1, 0, 0)];
    assert_eq!(shown(&[], &[]), expected);
    assert_eq!(shown(&[4], &[]), expected);
}

#[test]
fn the_helpers_of_a_main_agent_are_told_while_one_works_or_waits() {
    use AgentStatus::{Blocked, Done, Error, Idle, Working};
    let said = |statuses: [AgentStatus; 3]| {
        let [main, helpers @ ..] = agents();
        let helpers = helpers.iter().zip(statuses);
        let group = ProjectGroup {
            key: ProjectKey::repository("shop"),
            label: "shop".into(),
            name: "shop".into(),
            machine: None,
            members: vec![],
            tops: vec![main.session.clone()],
            sessions: helpers.map(|(card, status)| agent_of(card, status).session).collect(),
            earlier: vec![],
        };
        helpers_at_work(&group, &main.session)
    };
    let needs = |words: &str, need: Option<&str>| {
        Some(Helpers {
            total: 3,
            words: words.to_string(),
            need: need.map(String::from),
        })
    };
    assert_eq!(
        said([Working, Blocked, Working]),
        needs("3 agents · 2 working", Some("1 needs you"))
    );
    assert_eq!(said([Error, Blocked, Idle]), needs("3 agents", Some("2 need you")));
    assert_eq!(said([Working, Done, Idle]), needs("3 agents · 1 working", None));
    assert_eq!(said([Idle, Done, Idle]), None);
}

#[test]
fn an_agent_is_folded_as_the_person_left_it_and_else_as_the_settings_say() {
    let [first, second, ..] = agents().map(|card| card.session);
    let mut folds = AgentFolds::default();
    folds.set(&first.key(), false);
    assert!(!folds.is_folded(&first, true));
    assert!(folds.is_folded(&second, true));
    let kept = serde_json::to_value(&folds).unwrap();
    assert_eq!(kept, json!([{ "row": first.key(), "folded": false }]));
}

#[test]
fn a_folded_agent_counts_those_under_it_and_the_ones_that_wait() {
    assert_eq!(shown(&[], &[2]), [(1, 0, 3, 1), (2, 1, 1, 1), (4, 1, 0, 0)]);
    assert_eq!(shown(&[], &[2, 1]), [(1, 0, 3, 1)]);
}

#[test]
fn the_overview_counts_the_working_agents_that_the_page_lists() {
    let [main, idle, blocked, helper] = agents();
    let helper = agent_of(&helper, AgentStatus::Working);
    let all = AgentCards {
        active: vec![main, helper.clone()],
        finished: vec![],
    };
    let focus = focus_of(&all, &[]);
    assert_eq!(focus.working.len(), 2);
    assert_eq!(working_among(&focus, &[idle, blocked, helper]), 1);
    assert_eq!(working_among(&focus, &[]), 0);
}
