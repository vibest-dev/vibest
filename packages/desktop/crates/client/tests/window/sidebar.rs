//! Sidebar order and what the desktop keeps between starts.

use super::*;
use vibest_state::groups::group_agents;
use vibest_state::identity::{Field, RowId};
use vibest_state::model::AgentStatus;
use vibest_state::project_tabs::TabEntry;
use vibest_state::splits::Item;

#[tokio::test]
async fn row_commands_follow_the_sidebar_order_across_panels() {
    let vibestd = FakeVibestd::from_state_fixture(&fixture("focus"));
    let (mut store, woken) = store_over(&vibestd, &json!([])).await;
    let project = &ProjectKey::repository("h/cards");
    store.open(Page::Project(project.clone()));
    until(&woken, || {
        store.poll();
        store.group_rows(project).len() == 3
    })
    .await;
    let order = |store: &Store| {
        store
            .group_rows(project)
            .into_iter()
            .map(|tab| tab.key())
            .collect::<Vec<_>>()
    };
    let [a, b, c]: [RowId; 3] = order(&store).try_into().unwrap();
    store.select_tab(project, &a);
    store.put(store.item_of(&c), &a, Some(vibest_state::split_layout::Side::Right));
    store.place_group_row(project, &b, &a, false);
    store.step_group_row(1);
    assert_eq!(store.shown_key().as_ref(), Some(&b));
    store.step_group_row(-1);
    assert_eq!(store.shown_key().as_ref(), Some(&c));
    store.move_group_row(-1);
    assert_eq!(store.focused_row(), Some(&c));
    assert_eq!(order(&store), [a, b, c]);
}

#[tokio::test]
async fn sessions_that_ended_keep_their_home_and_open_their_conversation_after_a_restart() {
    let mut data = fixture("focus");
    let sessions = &mut data["steps"][2]["lists"]["sessions"];
    let sample = sessions[0].clone();
    let on = sample["environmentId"].as_str().unwrap();
    let cards = ProjectKey::repository("h/cards");
    let rows = (1..=100)
        .map(|n| {
            let mut session = sample.clone();
            session["sessionId"] = json!(format!("ses_{n:012x}FixtureFixture"));
            session["parentSessionId"] = Value::Null;
            session["title"] = json!(format!("Stall {n:03}"));
            session["terminal"]["target"]["address"] = json!(format!("t{n}"));
            session
        })
        .collect();
    *sessions = Value::Array(rows);
    let service = FakeVibestd::from_state_fixture(&data);
    let (mut before, _) = store_over(&service, &json!([])).await;
    let order = |store: &Store| {
        store
            .group_rows(&cards)
            .into_iter()
            .map(|tab| tab.key())
            .collect::<Vec<_>>()
    };
    let first = order(&before);
    before.place_group_row(&cards, &first[5], &first[2], false);
    let home = order(&before);
    assert_eq!(home[2], first[5]);
    assert_eq!(home.len(), 100);
    let last = RowId::session(on, "ses_000000000064FixtureFixture");
    before.select_tab(&cards, &last);
    assert_eq!(before.shown_key(), Some(last.clone()));
    before.open(Page::Attention);
    let sessions = data["steps"][2]["lists"]["sessions"].as_array_mut().unwrap();
    for session in &mut sessions[10..] {
        session["state"] = json!("stopped");
        session["terminal"] = Value::Null;
    }
    let restarted = FakeVibestd::from_state_fixture(&data);
    let (mut after, woken) = store_over(&restarted, &json!([])).await;
    after.restore(before.saved());
    until(&woken, || {
        after.poll();
        after.group_of(&cards).unwrap().earlier.len() == 90
    })
    .await;
    assert!(after.leave_page());
    assert_eq!(after.shown_key(), Some(last.clone()));
    assert!(after.is_chat(&last));
    assert_eq!(order(&after), home);
    let row = &home[2];
    after.put_away(&cards, row);
    let saved = after.saved();
    let rows = &saved["inventory"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["project"] == json!(cards))
        .unwrap()["value"]["rows"];
    assert_eq!(rows[2]["row"], json!(row));
    assert_eq!(rows[2]["away"], true);
    after.restore(saved);
    assert!(!order(&after).contains(row));
    assert!(after.away(&cards).any(|tab| &tab.row == row));
    after.select_tab(&cards, row);
    assert_eq!(order(&after), home);
    after.select_tab(&cards, &last);
    after.put_away(&cards, &last);
    assert_ne!(after.shown_key().as_ref(), Some(&last));
    assert_eq!(order(&after).len(), 99);
    after.select_tab(&cards, &last);
    assert_eq!(order(&after), home);
}

#[tokio::test]
async fn only_what_the_person_started_or_runs_without_its_starter_has_a_row() {
    let cards = ProjectKey::repository("h/cards");
    let mut data = fixture("focus");
    let sessions = &mut data["steps"][2]["lists"]["sessions"];
    let on = sessions[0]["environmentId"].as_str().unwrap().to_owned();
    let row = |n: usize| RowId::session(&on, &format!("ses_{n:012x}FixtureFixture"));
    let entry = |n: usize, away: bool| json!({ "row": row(n), "title": "", "topLevel": true, "away": away });
    // 9 is archived.
    let list = [
        (1, None, true),
        (2, Some(1), true),
        (3, Some(2), false),
        (4, None, false),
        (5, Some(9), true),
        (6, Some(5), false),
        (7, Some(6), false),
        (8, None, true),
        // In a project where nothing runs.
        (10, Some(9), true),
        (11, None, true),
        (12, Some(11), true),
    ];
    let idle = ProjectKey::repository("h/idle");
    let sample = sessions[0].clone();
    *sessions = list
        .into_iter()
        .map(|(n, by, has_ended)| {
            let mut session = sample.clone();
            session["sessionId"] = json!(row(n).session_ids().unwrap().1);
            session["parentSessionId"] = json!(by.map(|by| row(by).session_ids().unwrap().1.to_owned()));
            session["terminal"]["target"]["address"] = json!(format!("t{n}"));
            session["title"] = json!(format!("Agent {n}"));
            session["createdAt"] = json!(1_800_000_000_000_usize - n);
            if n >= 10 {
                session["projectId"] = json!("prj_00000000000eFixtureFixture");
            }
            if has_ended {
                session["state"] = json!("stopped");
                session["terminal"] = Value::Null;
            }
            session
        })
        .collect();
    let service = FakeVibestd::from_state_fixture(&data);
    let (mut store, woken) = store_over(&service, &json!([])).await;
    let keys = |tabs: Vec<&TabEntry>| tabs.into_iter().map(TabEntry::key).collect::<Vec<_>>();
    let away = |store: &Store, project: &ProjectKey| store.away(project).map(|tab| tab.key()).collect::<Vec<_>>();
    // An earlier version kept a row for 5, and one that was put away for 2.
    let rows = [entry(5, false), entry(2, true)];
    let saved = json!({ "inventory": [{ "project": cards, "value": { "rows": rows, "recent": [] } }] });
    store.restore(saved.as_object().unwrap().clone());
    until(&woken, || {
        store.poll();
        store.group_of(&cards).unwrap().earlier.len() == 4
    })
    .await;
    assert_eq!(keys(store.group_rows(&cards)), [row(6), row(4), row(1)]);
    assert_eq!(away(&store, &cards), [row(8)]);
    assert_eq!(store.group_row_key(row(3)), row(1));
    assert_eq!(store.group_row_key(row(7)), row(6));
    let group = store.group_of(&cards).unwrap();
    let agents = group_agents(group, store.session_at(&row(1)).unwrap());
    assert_eq!(agents.iter().map(Session::key).collect::<Vec<_>>(), [row(3)]);
    store.open(Page::Project(idle.clone()));
    assert!(store.start().is_some());
    // The starter of 10 is archived, and that of 12 was never opened.
    for n in [10, 12] {
        store.open_session(&on, row(n).session_ids().unwrap().1);
        assert_eq!(store.group().map(|group| &group.key), Some(&idle));
        assert!(store.project().is_some());
        assert_eq!(store.shown_key(), Some(row(n)));
        assert!(store.is_chat(&row(n)));
        assert!(store.start().is_none());
        assert!(store.group_rows(&idle).is_empty());
        assert_eq!(away(&store, &idle), [row(11)]);
    }
    store.select_tab(&idle, &row(11));
    assert_eq!(keys(store.group_rows(&idle)), [row(11)]);
    store.put_away(&idle, &row(11));
    store.open_session(&on, row(12).session_ids().unwrap().1);
    assert_eq!(store.group().map(|group| &group.key), Some(&idle));
    assert_eq!(store.shown_key(), Some(row(12)));
    assert_eq!(away(&store, &idle), [row(11)]);
    store.select_tab(&cards, &row(8));
    assert_eq!(store.shown_key(), Some(row(8)));
    assert_eq!(keys(store.group_rows(&cards)), [row(8), row(6), row(4), row(1)]);
}

#[tokio::test]
async fn one_that_ended_gets_its_row_when_the_computer_of_its_agent_answers() {
    let cards = ProjectKey::repository("h/cards");
    let there = "00000000-0000-4000-8000-000000000002";
    let machine = |status: &str| {
        let target = json!({ "type": "ssh", "destination": "mini" });
        json!({ "name": "mini", "environmentId": there, "target": target, "status": status })
    };
    let mut data = fixture("focus");
    data["steps"][0]["inventory"]["data"] = json!([machine("connecting")]);
    let lists = data["steps"][2]["lists"].clone();
    let here = lists["environmentId"].as_str().unwrap();
    let row = |on: &str, n: usize| RowId::session(on, &format!("ses_{n:012x}FixtureFixture"));
    // 1 and 4 are of the person. 1 started 2 on the other computer, and that one 3. Only 3 runs.
    let session = |on: &str, n: usize| {
        let mut session = lists["sessions"][0].clone();
        session["environmentId"] = json!(on);
        session["sessionId"] = json!(row(on, n).session_ids().unwrap().1);
        session["parentSessionId"] = Value::Null;
        session["state"] = json!("stopped");
        session["terminal"] = Value::Null;
        session
    };
    let [mut middle, mut agent] = [2, 3].map(|n| session(there, n));
    middle["remoteParent"] = json!({ "environmentId": here, "sessionId": session(here, 1)["sessionId"] });
    agent["parentSessionId"] = middle["sessionId"].clone();
    agent["state"] = json!("running");
    agent["terminal"] = lists["sessions"][0]["terminal"].clone();
    let mut of_there = lists.clone();
    of_there["environmentId"] = json!(there);
    of_there["statuses"] = json!([]);
    of_there["sessions"] = json!([middle, agent]);
    data["steps"][2]["lists"]["statuses"] = json!([]);
    data["steps"][2]["lists"]["sessions"] = json!([session(here, 1), session(here, 4)]);
    data["steps"].as_array_mut().unwrap().push(json!({ "lists": of_there }));
    let rows = |store: &Store| {
        store
            .group_rows(&cards)
            .into_iter()
            .map(TabEntry::key)
            .collect::<Vec<_>>()
    };
    let ended = |store: &Store| store.group_of(&cards).unwrap().earlier.len();

    let service = FakeVibestd::from_state_fixture(&data);
    let (mut store, woken) = store_over(&service, &json!([])).await;
    until(&woken, || {
        store.poll();
        ended(&store) == 2
    })
    .await;
    assert!(rows(&store).is_empty());
    assert_eq!(store.away(&cards).count(), 2);
    let said = |kind: &str, on: &str, data: Value| {
        let id = "evt_000000000099FixtureFixture";
        json!({ "type": kind, "eventId": id, "createdAt": 99, "environmentId": on, "data": data })
    };
    service.say(&[
        said(
            "environment.updated",
            here,
            json!({ "environment": machine("connected") }),
        ),
        said("server.connected", there, json!({ "stream": "s2" })),
    ]);
    until(&woken, || {
        store.poll();
        assert!(!rows(&store).contains(&row(there, 3)));
        ended(&store) == 3
    })
    .await;
    assert_eq!(rows(&store), [row(here, 1)]);
    assert_eq!(store.group_row_key(row(there, 3)), row(here, 1));
    assert_eq!(
        store.away(&cards).map(|tab| tab.key()).collect::<Vec<_>>(),
        [row(here, 4)]
    );

    // It is kept while that computer connects at the next start.
    let (mut again, woken) = store_over(&FakeVibestd::from_state_fixture(&data), &json!([])).await;
    again.restore(store.saved());
    until(&woken, || {
        again.poll();
        ended(&again) == 2
    })
    .await;
    assert_eq!(rows(&again), [row(here, 1)]);
}

#[tokio::test]
async fn a_project_that_got_a_remote_keeps_its_page_and_its_tabs() {
    let mut before = store().await;
    before.open(Page::Project(ProjectKey::repository("h/cards")));
    before.show_tab(PanelTab::Issues);
    before.move_group_row(1);
    let saved = json!(before.saved()).to_string();
    let folder = ProjectKey::Folder {
        environment_id: "00000000-0000-4000-8000-000000000001".into(),
        directory: "/work/cards".into(),
    };
    let earlier = saved.replace(
        &json!(ProjectKey::repository("h/cards")).to_string(),
        &json!(folder).to_string(),
    );
    assert_ne!(earlier, saved);
    let mut after = store().await;
    after.restore(serde_json::from_str(&earlier).unwrap());
    assert_eq!(after.saved(), before.saved());
}

#[tokio::test]
async fn a_page_without_a_project_leads_back_to_the_one_before() {
    let mut store = store().await;
    let last = Page::Project(store.groups().last().unwrap().key.clone());
    store.open(last);
    let last = store.page().clone();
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
        "page": store.page(),
        "splits": [],
        "presenting": [],
        "inventory": store.saved()["inventory"],
        "terminalNumbers": store.saved()["terminalNumbers"],
        "chats": store.saved()["chats"],
        "start": store.saved()["start"],
        "panels": store.saved()["panels"],
        "panelMode": "hidden",
        "mainShare": 0.5,
        "sidebar": { "open": false, "width": 300.0, "projects": store.saved()["sidebar"]["projects"], "pinned": [] },
        "projectColors": [],
        "agentFolds": [{ "row": RowId::session("machine", "a"), "folded": true }],
        "of a later version": [1],
    });
    store.restore(file.as_object().unwrap().clone());
    assert_eq!(store.group().unwrap().key, first);
    assert!(!store.sidebar_open());
    assert_eq!(Value::Object(store.saved()), file);
}

#[tokio::test]
async fn the_panel_starts_as_wide_as_the_conversation_and_stays_where_it_was_dragged() {
    let mut store = store().await;
    assert_eq!(store.main_share().0, 0.5);
    let mut restored = |share: f32| {
        let saved = json!({ "mainShare": share });
        store.restore(saved.as_object().unwrap().clone());
        store.main_share().0
    };
    assert_eq!(restored(0.6), 0.6);
    // Nobody dragged it in a version that began with another width.
    assert_eq!(restored(1. / 2.4), 0.5);
}

#[tokio::test]
async fn the_old_layout_goes_but_not_the_words_or_the_project_panel() {
    let mut window = store().await;
    let project = ProjectKey::repository("h/cards");
    let row = window.group_of(&project).unwrap().tops[0].key();
    let old = json!({
        "sidebarOpen": false, "sidebarWidth": 400, "openProjectGroups": ["h/cards"],
        "projectOrder": ["h/cards"], "groupOrder-h/cards": [row.to_string()],
        "agentFolds": {"a":true}, "tabs": {"byProject":{}}, "splits":{"h/cards": {}},
        "projectColors": {"h/cards":"#ffcc00"},
        "unsent": { (row.to_string()): "Ready?", "start:h/cards": "Check the bill" },
        "untouched": {"name":"a"}
    });
    window.restore(old.as_object().unwrap().clone());
    assert!(window.sidebar_open());
    assert_eq!(window.sidebar_width(), vibest_client::store::SIDEBAR_WIDTH);
    assert_eq!(
        window.project_color(window.group_of(&project).unwrap()),
        Some("#ffcc00")
    );
    let saved = window.saved();
    assert_eq!(saved["untouched"], old["untouched"]);
    assert!(saved.keys().all(|key| !matches!(
        key.as_str(),
        "agentFolds"
            | "groupOrder-h/cards"
            | "projectOrder"
            | "openProjectGroups"
            | "sidebarOpen"
            | "sidebarWidth"
            | "tabs"
            | "arrangements"
    )));
    assert_eq!(saved["splits"], json!([]));
    let drafts: Vec<_> = window
        .take_returned()
        .into_iter()
        .map(|(field, letter)| (field, letter.text))
        .collect();
    assert_eq!(
        drafts,
        [
            (Field::Start { project }, "Check the bill".into()),
            (Field::Message { row }, "Ready?".into())
        ]
    );
}

#[tokio::test]
async fn unsent_drafts_round_trip_and_older_state_files_without_files_still_load() {
    use std::path::PathBuf;
    use vibest_state::composer::Unsent;

    let mut before = store().await;
    let project = ProjectKey::repository("h/cards");
    let first = before.group_of(&project).unwrap().tops[0].key();
    let second = before.group_of(&project).unwrap().tops[1].key();
    let drafts = vec![
        Unsent {
            field: Field::Message { row: first.clone() },
            words: "Hold the rye loaf update".into(),
            files: vec![PathBuf::from("/tmp/poster.png")],
        },
        Unsent {
            field: Field::Message { row: second },
            words: "Not open right now".into(),
            files: vec![],
        },
    ];
    for draft in &drafts {
        before.keep_draft(draft.clone());
    }
    let saved = before.saved();

    let mut after = store().await;
    after.restore(saved);
    assert_eq!(after.unsent().len(), drafts.len());
    for draft in &drafts {
        assert_eq!(after.draft(&draft.field), Some(draft));
    }

    let older = json!({
        "sidebar": { "open": true, "width": 260.0, "projects": [], "pinned": [] },
        "unsent": [{ "field": Field::Message { row: first.clone() }, "words": "From before files existed" }]
    });
    after.restore(older.as_object().unwrap().clone());
    assert_eq!(
        after.unsent(),
        [Unsent {
            field: Field::Message { row: first },
            words: "From before files existed".into(),
            files: vec![],
        }]
    );
}

#[tokio::test]
async fn a_working_helper_shows_working_while_its_starter_rests_behind_needs_error_and_unread_done() {
    use vibest_api::types::SessionNeeds;
    use vibest_client::cores::Cores;
    use vibest_client::live::Snapshot;
    use vibest_state::split_layout::Side;

    let service = FakeVibestd::from_state_fixture(&fixture("focus"));
    let base = store_over(&service, &json!([])).await.0.snapshot().as_ref().clone();
    let helper = base
        .state
        .sessions
        .iter()
        .find(|s| s.session.title == "Reviewer")
        .unwrap();
    let starter_title = base.state.root_of(helper).unwrap().session.title.clone();
    let starter = Item::Row(base.state.root_of(helper).unwrap().key());
    let helper = Item::Row(helper.key());

    let receive = |first: Snapshot| {
        let (tx, rx) = tokio::sync::watch::channel(Arc::new(first));
        let (runner, _) = work();
        let store = Store::new(
            rx,
            service.client(),
            Cores::new(|_| None),
            Exec::played(&json!([])),
            runner,
        );
        (store, tx)
    };

    let snapshot_with =
        |starter_status: AgentStatus, starter_needs: Option<Option<SessionNeeds>>, helper_status: AgentStatus| {
            let mut next = base.clone();
            for session in &mut next.state.sessions {
                session.session.needs = None;
                session.session.execution = None;
                session.status = if session.session.title == "Reviewer" {
                    helper_status
                } else if session.session.title == starter_title {
                    session.session.needs = starter_needs;
                    starter_status
                } else {
                    AgentStatus::Idle
                };
            }
            next
        };

    // Resting starter (idle, or already-read Done) + working helper -> Working; kept beside splits them cleanly.
    let (mut store, _tx) = receive(snapshot_with(AgentStatus::Done, Some(None), AgentStatus::Working));
    let (Item::Row(starter_row), Item::Row(helper_row)) = (&starter, &helper) else {
        unreachable!()
    };
    store.focus_row(starter_row);
    assert_eq!(store.item_status(&starter), AgentStatus::Working);
    store.keep_beside(helper_row, Side::Right);
    assert_eq!(store.item_status(&starter), AgentStatus::Idle);
    assert_eq!(store.item_status(&helper), AgentStatus::Working);
    assert_eq!(store.item_status(&store.item_of(starter_row)), AgentStatus::Working);

    // Unread Done, Error, and Blocked on the starter stay ahead of a working helper.
    let (store, _tx) = receive(snapshot_with(
        AgentStatus::Done,
        Some(Some(SessionNeeds::Look)),
        AgentStatus::Working,
    ));
    assert_eq!(store.item_status(&starter), AgentStatus::Done);

    let (store, _tx) = receive(snapshot_with(AgentStatus::Error, None, AgentStatus::Working));
    assert_eq!(store.item_status(&starter), AgentStatus::Error);

    let (store, _tx) = receive(snapshot_with(AgentStatus::Blocked, None, AgentStatus::Working));
    assert_eq!(store.item_status(&starter), AgentStatus::Blocked);

    // A helper that needs you still beats unread Done on the starter.
    let (store, _tx) = receive(snapshot_with(
        AgentStatus::Done,
        Some(Some(SessionNeeds::Look)),
        AgentStatus::Blocked,
    ));
    assert_eq!(store.item_status(&starter), AgentStatus::Blocked);
}

#[tokio::test]
async fn a_helper_with_a_sidebar_row_of_its_own_does_not_light_up_its_starter() {
    let local = "00000000-0000-4000-8000-000000000001";
    let remote = "00000000-0000-4000-8000-000000000002";
    let starter_id = "ses_000000000001FixtureFixture";
    let same_group_helper_id = "ses_000000000005FixtureFixture";
    let other_group_helper_id = "ses_000000000099FixtureFixture";

    let build = |same_group_status: &str, other_group_status: &str| {
        let mut data = fixture("machines");
        for step in data["steps"].as_array_mut().unwrap() {
            let Some(lists) = step.get_mut("lists") else { continue };
            if let Some(statuses) = lists.get_mut("statuses").and_then(|v| v.as_array_mut()) {
                for entry in statuses {
                    entry["status"] = json!("idle");
                }
            }
            if lists["environmentId"].as_str() == Some(remote) {
                let sessions = lists["sessions"].as_array_mut().unwrap();
                let helper = sessions
                    .iter_mut()
                    .find(|s| s["sessionId"].as_str() == Some(same_group_helper_id))
                    .unwrap();
                helper["parentSessionId"] = json!(null);
                helper["remoteParent"] = json!({ "environmentId": local, "sessionId": starter_id });

                let mut other = helper.clone();
                other["sessionId"] = json!(other_group_helper_id);
                other["projectId"] = json!("prj_000000000006FixtureFixture");
                other["title"] = json!("Remote tool worker");
                sessions.push(other);

                let statuses = lists["statuses"].as_array_mut().unwrap();
                for entry in statuses.iter_mut() {
                    if entry["sessionId"].as_str() == Some(same_group_helper_id) {
                        entry["status"] = json!(same_group_status);
                    }
                }
                statuses.push(json!({
                    "environmentId": remote,
                    "sessionId": other_group_helper_id,
                    "status": other_group_status,
                    "git": { "type": "known", "branch": "main", "pushed": true, "saved": true, "why": "" }
                }));
            }
        }
        data
    };

    let starter_row = RowId::session(local, starter_id);
    let same_helper_row = RowId::session(remote, same_group_helper_id);
    let other_helper_row = RowId::session(remote, other_group_helper_id);
    let starter = Item::Row(starter_row.clone());
    let other_helper = Item::Row(other_helper_row.clone());
    let tool = ProjectKey::repository("h/tool");

    async fn wait_remote(store: &mut Store, woken: &Arc<Notify>, tool: &ProjectKey, rows: &[&RowId]) {
        until(woken, || {
            if store.has_news() {
                store.poll();
            }
            store.group_rows(tool).len() == 1
                && rows
                    .iter()
                    .all(|row| store.session_at(row).is_some_and(|s| s.status != AgentStatus::Unknown))
        })
        .await;
    }

    let watched = [&starter_row, &same_helper_row, &other_helper_row];

    // Helper on another computer in a different project owns its own row and must not light up its starter.
    for (word, expected) in [("working", AgentStatus::Working), ("blocked", AgentStatus::Blocked)] {
        let vibestd = FakeVibestd::from_state_fixture(&build("idle", word));
        let (mut store, woken) = store_over(&vibestd, &json!([])).await;
        wait_remote(&mut store, &woken, &tool, &watched).await;
        assert_eq!(store.group_rows(&tool).len(), 1);
        assert_eq!(store.item_status(&other_helper), expected);
        assert_eq!(store.item_status(&starter), AgentStatus::Idle);
    }

    // Helper on another computer in the same project has no row of its own and still rolls up to its starter.
    for (word, expected) in [("working", AgentStatus::Working), ("blocked", AgentStatus::Blocked)] {
        let vibestd = FakeVibestd::from_state_fixture(&build(word, "idle"));
        let (mut store, woken) = store_over(&vibestd, &json!([])).await;
        wait_remote(&mut store, &woken, &tool, &watched).await;
        assert_eq!(store.item_status(&starter), expected);
    }
}
