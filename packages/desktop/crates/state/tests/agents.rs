use std::sync::Arc;

use serde_json::{Value, json};
use vibest_api::types::{ProjectInfo, SessionHandoffInput, SessionInfo, SessionNeeds};
use vibest_state::Watched;
use vibest_state::agents::{Statuses, agent_after, agent_order, agent_status};
use vibest_state::groups::{ProjectGroup, agents_under, group_agents, main_session, project_groups};
use vibest_state::handoff::Handoff;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::model::{AgentStatus, Session, mark_away, running_agents, shown_status};
use vibest_state::project_tabs::{Inventory, LiveSession, LiveSessions, LiveTerminal, TabEntry};
use vibest_state::terminal_tabs::{CoreTerminals, labels};
use vibest_state::watch::{apply_event, empty_state, projects_read, sessions_read, statuses_read};

const HERE: &str = "00000000-0000-4000-8000-000000000001";

fn id(number: u8) -> String {
    format!("ses_{number:012}FixtureFixture")
}

fn pane(number: u8) -> RowId {
    RowId::session(HERE, &id(number))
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
        limit: None,
        local: true,
        parent: started_by.map(id),
        address: None,
        status: AgentStatus::Idle,
        branch: String::new(),
        away: false,
        is_starting: false,
    }
}

fn group(key: &str, tops: &[u8], helpers: &[(u8, u8)]) -> ProjectGroup {
    let tops: Vec<Session> = tops.iter().map(|top| session(*top, None)).collect();
    let helpers = helpers.iter().map(|(helper, by)| session(*helper, Some(*by)));
    ProjectGroup {
        key: ProjectKey::repository(key),
        label: key.into(),
        name: key.into(),
        machine: None,
        members: vec![],
        earlier: vec![],
        sessions: tops.iter().cloned().chain(helpers).collect(),
        tops,
    }
}

/// 1 and 2 of the shop, where 2 started 3, and 4 of the blog.
fn groups() -> [ProjectGroup; 2] {
    [group("shop", &[1, 2], &[(3, 2)]), group("blog", &[4], &[])]
}

/// A main session of the shop, as the tabs follow it.
fn live(number: u8) -> LiveSession {
    LiveSession {
        project_key: ProjectKey::repository("shop"),
        environment_id: HERE.into(),
        session_id: id(number),
        title: "Agent".into(),
        is_top: true,
        running: true,
        has_agents: false,
        parent_id: None,
        parent_environment_id: None,
    }
}

#[test]
fn only_main_sessions_in_the_sidebar_order_are_visited() {
    let groups = groups();
    let agents = agent_order(&groups, &[pane(4), pane(3), pane(2)]);
    assert_eq!(
        agents.iter().map(|agent| agent.id().to_string()).collect::<Vec<_>>(),
        [id(4), id(2)]
    );
}

#[test]
fn the_next_agent_comes_after_the_one_on_screen_and_the_row_goes_round() {
    let groups = groups();
    let agents = agent_order(&groups, &[pane(1), pane(2), pane(4)]);
    let helper = session(3, Some(2));
    let from = |group: usize, session: &Session, by| agent_after(&agents, Some((&groups[group], session)), by);
    assert_eq!(from(0, agents[0], 1), 1);
    assert_eq!(from(0, agents[0], -1), 2);
    assert_eq!(from(1, agents[2], 1), 0);
    assert_eq!(from(0, &helper, 1), 2, "a helper counts as the one it is under");
    assert_eq!([agent_after(&agents, None, 1), agent_after(&agents, None, -1)], [0, 2]);
}

#[test]
fn a_tab_that_was_put_away_comes_back_once_something_in_it_calls_for_the_person() {
    let (mut groups, mut terminals) = (groups(), CoreTerminals::default());
    let says = |terminals: &mut CoreTerminals, status: Value| {
        terminals.put(&json!({
            "address": "t9", "state": "live", "created_ms": 1, "cwd": "/", "labels": labels("prj_shop"),
            "status": status,
        }));
    };
    let shell = LiveTerminal {
        environment_id: HERE.into(),
        terminal_id: "t9".into(),
        project_key: ProjectKey::repository("shop"),
        title: "Terminal 1".into(),
        session_id: None,
    };
    let mut tabs = Inventory::default();
    tabs.prune(&LiveSessions {
        sessions: vec![live(1), live(2)],
        terminals: Some(vec![shell.clone()]),
        ..LiveSessions::default()
    });
    let away = |tabs: &Inventory| {
        let away = tabs.by_project[&ProjectKey::repository("shop")]
            .rows
            .iter()
            .filter(|tab| tab.away);
        away.map(TabEntry::key).collect::<Vec<_>>()
    };

    groups[0].tops[0].status = AgentStatus::Working;
    says(&mut terminals, Value::Null);
    tabs.put_away(&ProjectKey::repository("shop"), &pane(1));
    tabs.put_away(&ProjectKey::repository("shop"), &shell.key());
    let mut statuses = Statuses::default();
    statuses.follow(&mut tabs, &groups, Some(&terminals));
    assert_eq!(away(&tabs), [pane(1), shell.key()]);

    says(&mut terminals, json!({ "state": "blocked", "app": "pi" }));
    statuses.follow(&mut tabs, &groups, Some(&terminals));
    assert_eq!(away(&tabs), [pane(1)], "the program in the shell needs the person");

    groups[0].tops[0].status = AgentStatus::Done;
    statuses.follow(&mut tabs, &groups, Some(&terminals));
    assert!(away(&tabs).is_empty(), "the agent is through");

    tabs.put_away(&ProjectKey::repository("shop"), &shell.key());
    Statuses::default().follow(&mut tabs, &groups, Some(&terminals));
    assert_eq!(away(&tabs), [shell.key()], "what was so before the start is no news");
}

#[test]
fn an_open_attention_item_changes_nothing_on_the_tab_and_in_the_conversation() {
    let mut groups = groups();
    for status in [AgentStatus::Idle, AgentStatus::Working, AgentStatus::Blocked] {
        let agent = &mut groups[0].sessions[0];
        agent.status = status;
        agent.session.needs = Some(Some(SessionNeeds::Answer));
        assert_eq!(shown_status(&groups[0].sessions[0]), status);
        assert_eq!(agent_status(&groups, &pane(1)), Some(status));
    }
}

#[test]
fn an_agent_started_from_another_machine_is_a_helper_of_the_one_that_started_it() {
    const THERE: &str = "00000000-0000-4000-8000-000000000002";
    let main = session(1, None).session;
    let mut helper = session(2, None).session;
    helper.environment_id = serde_json::from_value(json!(THERE)).unwrap();
    let by_person = helper.clone();
    helper.remote_parent = serde_json::from_value(json!({ "environmentId": HERE, "sessionId": id(1) })).unwrap();

    let project: ProjectInfo = serde_json::from_value(json!({
        "projectId": main.project_id, "directory": "/work/shop", "archivedAt": null,
        "repositories": [{ "path": "/work/shop", "identity": "github.com/acme/shop" }]
    }))
    .unwrap();
    let projects = [project];
    let shop = |there| {
        let mut state = empty_state("");
        state.local_environment_id = Some(HERE.into());
        for (machine, info) in [(HERE, main.clone()), (THERE, there)] {
            projects_read(&mut state, machine, &projects, 0);
            sessions_read(&mut state, machine, &[info]);
        }
        project_groups(&state).remove(0)
    };
    let ids = |sessions: &[Session]| sessions.iter().map(|s| s.id().to_string()).collect::<Vec<_>>();

    assert_eq!(
        shop(by_person).tops.len(),
        2,
        "without the field it is one of the person's"
    );
    let shop = shop(helper);
    assert_eq!(ids(&shop.tops), [id(1)]);
    let helpers = group_agents(&shop, &shop.tops[0]);
    assert_eq!(ids(&helpers), [id(2)]);
    assert!(main_session(&helpers).is_none());
    assert!(running_agents(&shop.sessions, &shop.tops[0]).is_empty());
    let handoff = Handoff::new(&helpers[0], SessionHandoffInput::default());
    assert!(matches!(handoff, Handoff::Helper(..)));
}

#[test]
fn what_a_session_that_changed_does_is_not_known_before_its_status_comes() {
    let mut state = empty_state("");
    let listed = |n| session(n, None).session;
    sessions_read(&mut state, HERE, &[listed(1), listed(2)]);
    let status = |n, branch: &str| {
        let git = json!({ "type": "known", "branch": branch, "pushed": true, "saved": true, "why": "" });
        let status = json!({ "environmentId": HERE, "sessionId": id(n), "status": "blocked", "git": git });
        serde_json::from_value(status).unwrap()
    };
    statuses_read(&mut state, &[status(1, "one"), status(2, "two")]);

    // Read again after a lost connection.
    let mut went_on = listed(2);
    went_on.title = "It went on".into();
    sessions_read(&mut state, HERE, &[listed(1), went_on]);
    let shown = |s: &Session| (shown_status(s), s.branch.clone());
    let shown: Vec<_> = state.sessions.iter().map(shown).collect();
    let as_before = (AgentStatus::Blocked, "one".to_string());
    assert_eq!(shown, [as_before, (AgentStatus::Working, "two".to_string())]);
}

/// The agent, in this state, after its last turn has ended so.
fn after_turn(turn: u8, outcome: &str, state: &str) -> SessionInfo {
    let mut info = serde_json::to_value(session(1, None).session).unwrap();
    info["state"] = state.into();
    info["execution"] = json!({ "executionId": turn, "outcome": outcome, "summary": "", "endedAt": 1 });
    serde_json::from_value(info).unwrap()
}

/// Whether the agent runs after each of these changes.
fn runs_after(state: &mut Watched, changes: &[SessionInfo]) -> Vec<bool> {
    let runs = changes.iter().map(|changed| {
        let event = json!({
            "type": "session.updated", "eventId": "evt_000000000001FixtureFixture", "createdAt": 1,
            "environmentId": HERE, "data": { "session": changed }
        });
        apply_event(state, &serde_json::from_value(event).unwrap(), 0);
        assert_eq!(state.sessions.len() + state.earlier.len(), 1);
        state.sessions.iter().any(Session::is_live)
    });
    runs.collect()
}

#[test]
fn an_agent_that_a_message_starts_again_runs_from_the_queue_on() {
    let waits = after_turn(1, "completed", "queued");
    let starts = after_turn(1, "completed", "open");
    let not_started = after_turn(2, "not_started", "open");

    let mut state = empty_state("");
    let changes = [
        starts.clone(),
        waits,
        starts.clone(),
        starts.clone(),
        not_started.clone(),
    ];
    assert_eq!(runs_after(&mut state, &changes), [false, true, true, true, false]);

    // The list has it while it starts, and none that has ended.
    let mut state = empty_state("");
    sessions_read(&mut state, HERE, std::slice::from_ref(&starts));
    assert_eq!(runs_after(&mut state, &[starts, not_started]), [true, false]);
}

#[test]
fn an_agent_that_ended_is_under_the_main_agent_above_it_and_no_other() {
    let ended = |number, by, active_at: u8| {
        let mut ended = session(number, Some(by));
        let mut info = serde_json::to_value(&ended.session).unwrap();
        info["state"] = "stopped".into();
        info["activeAt"] = active_at.into();
        ended.session = serde_json::from_value(info).unwrap();
        Arc::new(ended)
    };
    // 1 started 7. 2 started 3, which runs, and 5, which had started 6.
    let [mut shop, _] = groups();
    shop.earlier = vec![ended(7, 1, 9), ended(6, 5, 8), ended(5, 2, 4)];
    let under = |main: usize| {
        let (live, ended) = agents_under(&shop, &shop.tops[main]);
        let live: Vec<_> = live.iter().map(|s| s.id().to_string()).collect();
        let ended: Vec<_> = ended.iter().map(|s| s.id().to_string()).collect();
        (live, ended)
    };
    assert_eq!(under(0), (vec![], vec![id(7)]));
    assert_eq!(under(1), (vec![id(3)], vec![id(6), id(5)]));
}

#[test]
fn an_agent_of_a_machine_that_is_away_has_no_live_state() {
    let mut state = empty_state("");
    let mini = json!({
        "name": "mac-mini", "environmentId": HERE, "target": { "type": "ssh", "destination": "mac-mini" },
        "status": "unreachable"
    });
    state.environments = vec![serde_json::from_value(mini).unwrap()];
    state.sessions = vec![session(1, None)];
    state.sessions[0].status = AgentStatus::Working;
    mark_away(&mut state);
    assert_eq!(shown_status(&state.sessions[0]), AgentStatus::Unknown);
    let mut away = group("shop", &[1], &[]);
    away.sessions = state.sessions.clone();
    assert_eq!(agent_status(&[away.clone()], &pane(1)), None);
    state.environments.clear();
    mark_away(&mut state);
    assert_eq!(shown_status(&state.sessions[0]), AgentStatus::Working);
    away.sessions = state.sessions.clone();
    assert_eq!(agent_status(&[away], &pane(1)), Some(AgentStatus::Working));
}
