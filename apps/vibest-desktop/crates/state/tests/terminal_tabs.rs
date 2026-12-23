use serde_json::{Value, json};
use vibest_state::terminal_tabs::{CoreTerminals, PlainTerminal, labels};

fn record(address: &str, created_ms: u64, labels: Value) -> Value {
    json!({
        "address": address, "state": "live", "created_ms": created_ms, "labels": labels, "pid": 100, "title": "",
        "argv": ["/bin/zsh"], "cwd": "/shop", "cols": 80, "rows": 24, "screen": "main",
        "foreground": { "pid": 100, "name": "-zsh", "argv": ["-zsh"], "cwd": "/shop" }
    })
}

fn notice(terminals: &mut CoreTerminals, kind: &str, terminal: &str, data: Value) {
    let event = json!({ "type": kind, "terminal": terminal, "data": data, "seq": 2 });
    let line = format!("{}\n", json!({ "jsonrpc": "2.0", "method": "event", "params": event }));
    let (start, end) = line.as_bytes().split_at(20);
    terminals.read(start);
    terminals.read(end);
}

fn plain(address: &str, title: &str, program: Option<&str>) -> PlainTerminal {
    PlainTerminal {
        address: address.into(),
        project_id: "prj_shop".into(),
        title: title.into(),
        program: program.map(str::to_owned),
    }
}

#[test]
fn a_projects_terminals_are_the_live_ones_without_a_session() {
    let mut session = labels("prj_shop");
    session["vibest.session"] = "ses_1".into();
    let mut finished = record("t4", 4, labels("prj_shop"));
    finished["state"] = "finished".into();
    let mut terminals = CoreTerminals::default();
    terminals.replace(&json!({ "seq": 1, "terminals": [
        record("studio/t1", 5, labels("prj_shop")),
        record("t2", 2, session),
        record("t3", 3, labels("prj_shop")),
        finished,
        record("t5", 1, json!({})),
    ] }));
    let found = terminals.plain();
    assert_eq!(
        found,
        [plain("t3", "Terminal 1", None), plain("studio/t1", "Terminal 2", None)]
    );
    assert_eq!(found[0].machine(), None);
    assert_eq!(found[1].machine(), Some("studio"));
}

#[test]
fn events_keep_the_terminals_up_to_date() {
    let mut terminals = CoreTerminals::default();
    notice(&mut terminals, "created", "t1", record("t1", 1, labels("prj_shop")));
    assert_eq!(terminals.plain(), [plain("t1", "Terminal 1", None)]);

    let vim = json!({ "pid": 200, "name": "vim", "argv": ["vim", "notes.md"], "cwd": "/shop" });
    notice(&mut terminals, "foreground", "t1", vim);
    notice(&mut terminals, "title", "t1", json!({ "title": "notes.md" }));
    assert_eq!(terminals.plain(), [plain("t1", "notes.md", Some("vim"))]);

    let zsh = json!({ "pid": 100, "name": "-zsh", "argv": ["-zsh"], "cwd": "/shop" });
    notice(&mut terminals, "foreground", "t1", zsh);
    notice(&mut terminals, "title", "t1", json!({ "title": "me@studio:~/shop" }));
    assert_eq!(terminals.plain(), [plain("t1", "Terminal 1", None)]);

    notice(
        &mut terminals,
        "finished",
        "t1",
        json!({ "reason": "exited", "exit_code": 0 }),
    );
    assert!(terminals.plain().is_empty());
}

#[test]
fn missed_events_are_made_up_for_by_the_whole_list() {
    let mut terminals = CoreTerminals::default();
    notice(&mut terminals, "created", "t1", record("t1", 1, labels("prj_shop")));
    let all = json!({ "seq": 9, "terminals": [record("t2", 2, labels("prj_shop"))] });
    let missed = json!({ "jsonrpc": "2.0", "method": "missed", "params": all });
    terminals.read(format!("{missed}\n").as_bytes());
    assert_eq!(terminals.plain(), [plain("t2", "Terminal 1", None)]);
}
