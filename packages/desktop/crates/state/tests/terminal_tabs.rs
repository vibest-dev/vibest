use serde_json::{Value, json};
use vibest_state::groups::{ProjectGroup, ProjectMember};
use vibest_state::identity::ProjectKey;
use vibest_state::model::{AgentStatus, EnvironmentPlace, Project};
use vibest_state::project_tabs::LiveTerminal;
use vibest_state::terminal_tabs::{CoreTerminals, Numbers, labels};

const SHOP: &str = "prj_000000000001FixtureFixture";
const STUDIO_SHOP: &str = "prj_000000000002FixtureFixture";

fn member(environment_id: &str, machine: Option<&str>, project_id: &str) -> ProjectMember {
    let info = json!({ "projectId": project_id, "directory": "/shop", "archivedAt": null, "repositories": [] });
    ProjectMember {
        place: EnvironmentPlace {
            environment_id: environment_id.into(),
            label: machine.map(String::from),
            machine: machine.map(String::from),
        },
        project: Project {
            project: serde_json::from_value(info).unwrap(),
            environment_id: environment_id.into(),
            changed_at: 0,
        },
    }
}

/// One project, here and on the studio.
fn shop() -> [ProjectGroup; 1] {
    [ProjectGroup {
        key: ProjectKey::repository("shop"),
        label: "shop".into(),
        name: "shop".into(),
        machine: None,
        members: vec![member("here", None, SHOP), member("there", Some("studio"), STUDIO_SHOP)],
        tops: vec![],
        earlier: vec![],
        sessions: vec![],
    }]
}

fn record(address: &str, created_ms: u64, labels: Value) -> Value {
    json!({
        "address": address, "state": "live", "created_ms": created_ms, "labels": labels, "pid": 100, "title": "",
        "argv": ["/bin/zsh"], "cwd": "/shop", "cols": 80, "rows": 24, "screen": "main",
        "foreground": { "pid": 100, "name": "-zsh", "argv": ["-zsh"], "cwd": "/shop" }
    })
}

fn notice(terminals: &mut CoreTerminals, kind: &str, terminal: &str, data: Value) -> bool {
    let event = json!({ "type": kind, "terminal": terminal, "data": data, "seq": 2 });
    let line = format!("{}\n", json!({ "jsonrpc": "2.0", "method": "event", "params": event }));
    let (start, end) = line.as_bytes().split_at(20);
    assert!(!terminals.read(start), "half a line says nothing yet");
    terminals.read(end)
}

fn listed(environment_id: &str, address: &str, title: &str) -> LiveTerminal {
    LiveTerminal {
        environment_id: environment_id.into(),
        project_key: ProjectKey::repository("shop"),
        terminal_id: address.into(),
        title: title.into(),
        session_id: None,
    }
}

#[test]
fn a_projects_terminals_are_the_live_ones_and_name_the_session_started_in_them() {
    let mut session = labels(SHOP);
    session["vibest.session"] = "ses_1".into();
    let mut finished = record("t4", 4, labels(SHOP));
    finished["state"] = "finished".into();
    let mut terminals = CoreTerminals::default();
    terminals.replace(&json!({ "seq": 1, "terminals": [
        record("studio/t1", 5, labels(STUDIO_SHOP)),
        record("t2", 2, session),
        record("t3", 3, labels(SHOP)),
        finished,
        record("t5", 1, json!({})),
        record("t6", 6, labels("prj_of_another_vibest")),
    ] }));
    assert_eq!(
        terminals.in_projects(&shop(), &mut Numbers::default()),
        [
            LiveTerminal {
                session_id: Some("ses_1".into()),
                ..listed("here", "t2", "")
            },
            listed("here", "t3", "Terminal 1"),
            listed("there", "studio/t1", "Terminal 2")
        ]
    );
    assert!(terminals.in_projects(&[], &mut Numbers::default()).is_empty());
    let without_session: Vec<_> = terminals.without_session(&shop()).collect();
    assert_eq!(
        without_session,
        [
            ("studio/t1".into(), listed("there", "studio/t1", "").key()),
            ("t3".into(), listed("here", "t3", "").key())
        ]
    );
}

#[test]
fn events_keep_the_terminals_up_to_date() {
    let (shop, mut terminals) = (shop(), CoreTerminals::default());
    assert!(notice(&mut terminals, "created", "t1", record("t1", 1, labels(SHOP))));
    assert_eq!(
        terminals.in_projects(&shop, &mut Numbers::default()),
        [listed("here", "t1", "Terminal 1")]
    );
    assert_eq!((terminals.program("t1"), terminals.folder("t1")), (None, Some("/shop")));

    let vim = json!({ "pid": 200, "name": "vim", "argv": ["vim", "notes.md"], "cwd": "/shop/docs" });
    assert!(notice(&mut terminals, "foreground", "t1", vim));
    assert!(notice(&mut terminals, "title", "t1", json!({ "title": "notes.md" })));
    assert_eq!(
        terminals.in_projects(&shop, &mut Numbers::default()),
        [listed("here", "t1", "notes.md")]
    );
    assert_eq!(
        (terminals.program("t1"), terminals.folder("t1")),
        (Some("vim"), Some("/shop/docs"))
    );
    assert_eq!(terminals.argv("t1").unwrap(), ["vim", "notes.md"]);

    let zsh = json!({ "pid": 100, "name": "-zsh", "argv": ["-zsh"], "cwd": "/shop" });
    notice(&mut terminals, "foreground", "t1", zsh);
    notice(&mut terminals, "title", "t1", json!({ "title": "me@studio:~/shop" }));
    assert_eq!(
        terminals.in_projects(&shop, &mut Numbers::default()),
        [listed("here", "t1", "Terminal 1")]
    );
    assert_eq!(terminals.program("t1"), None);

    let exit = json!({ "reason": "exited", "exit_code": 0 });
    assert!(notice(&mut terminals, "finished", "t1", exit));
    assert!(terminals.in_projects(&shop, &mut Numbers::default()).is_empty());
}

#[test]
fn a_terminal_has_the_status_its_program_tells() {
    let mut terminals = CoreTerminals::default();
    assert_eq!(terminals.status("t1"), None);
    terminals.put(&record("t1", 1, labels(SHOP)));
    assert_eq!(terminals.status("t1"), Some(AgentStatus::Unknown));
    let told = |state: Value| json!({ "status": state, "records": {}, "reported": true });
    let working = told(json!({ "state": "working", "app": "pi" }));
    assert!(notice(&mut terminals, "status", "t1", working.clone()));
    assert_eq!(terminals.status("t1"), Some(AgentStatus::Working));
    assert!(
        !notice(&mut terminals, "status", "t1", working),
        "nothing else is shown"
    );
    assert!(notice(&mut terminals, "status", "t1", told(Value::Null)));
    assert_eq!(terminals.status("t1"), Some(AgentStatus::Unknown));
}

#[test]
fn an_agent_is_pinned_by_a_label_of_its_terminal() {
    let mut terminals = CoreTerminals::default();
    let mut of_session = labels(SHOP);
    of_session["vibest.session"] = "ses_1".into();
    terminals.put(&record("t1", 1, of_session.clone()));
    assert_eq!(terminals.terminal_pinned("t1"), Some(false));
    of_session["herdr.pinned"] = "1".into();
    assert!(notice(&mut terminals, "labels", "t1", json!({ "labels": of_session })));
    assert_eq!(terminals.terminal_pinned("t1"), Some(true));
}

#[test]
fn a_command_line_that_runs_before_the_shell_is_a_program() {
    let mut terminals = CoreTerminals::default();
    let mut updating = record("t1", 1, labels(SHOP));
    updating["foreground"] = json!({ "pid": 100, "name": "sh", "argv": ["sh", "-c", "update"], "cwd": "/shop" });
    terminals.put(&updating);
    assert_eq!(terminals.program("t1"), Some("sh"));
}

#[test]
fn a_program_takes_its_name_from_argv_before_the_process_name() {
    let mut terminals = CoreTerminals::default();
    let mut running = record("t1", 1, labels(SHOP));
    running["foreground"] = json!({
        "pid": 200, "name": "node-MainThread", "argv": ["/usr/bin/node", "server.mjs"], "cwd": "/shop"
    });
    terminals.put(&running);
    assert_eq!(terminals.program("t1"), Some("node"));

    running["foreground"] = json!({ "pid": 200, "name": "htop", "argv": [], "cwd": "/shop" });
    terminals.put(&running);
    assert_eq!(terminals.program("t1"), Some("htop"));
}

#[test]
fn missed_events_are_made_up_for_by_the_whole_list() {
    let mut terminals = CoreTerminals::default();
    notice(&mut terminals, "created", "t1", record("t1", 1, labels(SHOP)));
    let all = json!({ "seq": 9, "terminals": [record("t2", 2, labels(SHOP))] });
    let missed = json!({ "jsonrpc": "2.0", "method": "missed", "params": all });
    assert!(terminals.read(format!("{missed}\n").as_bytes()));
    assert_eq!(
        terminals.in_projects(&shop(), &mut Numbers::default()),
        [listed("here", "t2", "Terminal 1")]
    );
}

#[test]
fn a_terminal_keeps_its_number_and_a_new_one_takes_the_lowest_that_is_free() {
    let (shop, mut terminals, mut numbers) = (shop(), CoreTerminals::default(), Numbers::default());
    let titles = |terminals: &CoreTerminals, numbers: &mut Numbers| {
        let listed = terminals.in_projects(&shop, numbers);
        listed.into_iter().map(|terminal| terminal.title).collect::<Vec<_>>()
    };
    for (address, at) in [("t1", 1), ("t2", 2), ("t3", 3)] {
        terminals.put(&record(address, at, labels(SHOP)));
    }
    assert_eq!(
        titles(&terminals, &mut numbers),
        ["Terminal 1", "Terminal 2", "Terminal 3"]
    );

    notice(
        &mut terminals,
        "finished",
        "t1",
        json!({ "reason": "exited", "exit_code": 0 }),
    );
    assert_eq!(titles(&terminals, &mut numbers), ["Terminal 2", "Terminal 3"]);

    let mut numbers = serde_json::from_value(json!(numbers)).unwrap();
    assert_eq!(
        titles(&terminals, &mut numbers),
        ["Terminal 2", "Terminal 3"],
        "after a restart"
    );

    let gone = listed("here", "t1", "").key();
    numbers.retain(|pane| *pane != gone);
    terminals.put(&record("t4", 4, labels(SHOP)));
    assert_eq!(
        titles(&terminals, &mut numbers),
        ["Terminal 2", "Terminal 3", "Terminal 1"]
    );
}
