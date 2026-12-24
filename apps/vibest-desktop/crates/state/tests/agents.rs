use serde_json::json;
use vibest_state::agents::{agent_after, agent_order};
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{AgentStatus, Session};
use vibest_state::project_tabs::{LiveSession, LiveSessions, ProjectTabs, session_tab_key};
use vibest_state::split_layout::Splits;

const HERE: &str = "00000000-0000-4000-8000-000000000001";

fn id(number: u8) -> String {
    format!("ses_{number:012}FixtureFixture")
}

fn pane(number: u8) -> String {
    session_tab_key(HERE, &id(number))
}

fn session(number: u8, started_by: Option<u8>) -> Session {
    let info = json!({
        "environmentId": HERE, "sessionId": id(number), "projectId": "prj_000000000001FixtureFixture",
        "parentSessionId": started_by.map(id), "title": "Agent", "agent": "general", "harness": "pi",
        "provider": null, "model": null, "runtime": "hc", "directory": "/work", "terminal": null, "to": [],
        "task": null, "execution": null, "state": "running", "createdAt": 0, "activeAt": 0
    });
    Session {
        session: serde_json::from_value(info).unwrap(),
        local: true,
        parent: started_by.map(id),
        address: None,
        status: AgentStatus::Idle,
        branch: String::new(),
    }
}

fn group(key: &str, tops: &[u8], helpers: &[(u8, u8)]) -> ProjectGroup {
    let tops: Vec<Session> = tops.iter().map(|top| session(*top, None)).collect();
    let helpers = helpers.iter().map(|(helper, by)| session(*helper, Some(*by)));
    ProjectGroup {
        key: key.into(),
        label: key.into(),
        name: key.into(),
        machine: None,
        members: vec![],
        sessions: tops.iter().cloned().chain(helpers).collect(),
        tops,
    }
}

/// 1 and 2 of the shop, where 2 started 3, and 4 of the blog.
fn groups() -> [ProjectGroup; 2] {
    [group("shop", &[1, 2], &[(3, 2)]), group("blog", &[4], &[])]
}

#[test]
fn the_pinned_agents_come_first_and_those_put_away_are_left_out() {
    let groups = groups();
    let mut tabs = ProjectTabs::default();
    let order = |tabs: &ProjectTabs| {
        let agents = agent_order(&groups, tabs, &Splits::default(), |of| of == pane(4));
        agents.iter().map(|agent| agent.id().to_string()).collect::<Vec<_>>()
    };
    assert_eq!(order(&tabs), [id(4), id(1), id(2)]);
    tabs.prune(&LiveSessions {
        sessions: vec![LiveSession {
            project_key: "shop".into(),
            environment_id: HERE.into(),
            session_id: id(1),
            title: "Agent".into(),
            is_top: true,
            running: true,
            parent_id: None,
        }],
        ..LiveSessions::default()
    });
    tabs.put_away("shop", &pane(1));
    assert_eq!(order(&tabs), [id(4), id(2)]);
}

#[test]
fn the_next_agent_comes_after_the_one_on_screen_and_the_row_goes_round() {
    let groups = groups();
    let agents = agent_order(&groups, &ProjectTabs::default(), &Splits::default(), |_| false);
    let helper = session(3, Some(2));
    let from = |group: usize, session: &Session, by| agent_after(&agents, Some((&groups[group], session)), by);
    assert_eq!(from(0, agents[0], 1), 1);
    assert_eq!(from(0, agents[0], -1), 2);
    assert_eq!(from(1, agents[2], 1), 0);
    assert_eq!(from(0, &helper, 1), 2, "a helper counts as the one it is under");
    assert_eq!([agent_after(&agents, None, 1), agent_after(&agents, None, -1)], [0, 2]);
}
