//! The commands of the agent's program that a person gives it from the chat.

use super::*;

#[tokio::test]
async fn a_message_that_begins_with_a_command_gives_it() {
    let mut knows = fixture();
    let command = |name: &str, terminal| json!({ "name": name, "description": "", "terminal": terminal });
    let commands = json!({ "data": [command("login", true), command("compact", false)], "cursor": {} });
    knows["answers"]["GET /api/experimental/command"] = commands;
    let give = format!("POST {CHAT}/command");
    knows["answers"][&give] = json!("");
    let (vibestd, mut store, woken, pane) = store_over(&knows).await;
    shows(&mut store, &woken, |store| store.commands(&pane, "/").len() == 2).await;
    store
        .send_chat(&Field::Message { row: pane.clone() }, letter("/compact keep the plan"))
        .unwrap();
    assert_eq!(
        waiting(&store, &pane),
        ["Then open a pull request."],
        "its row comes from vibestd"
    );
    shows(&mut store, &woken, |_| !vibestd.asked(&give).is_empty()).await;
    let given = json!({ "name": "compact", "text": "keep the plan" });
    assert_eq!(vibestd.asked(&give)[0].body, Some(given));

    let refusal = json!({ "_tag": "SessionNotFound", "message": "The session has ended" });
    vibestd.data().answers.insert(give, refusal);
    store
        .send_chat(&Field::Message { row: pane.clone() }, letter("/compact"))
        .unwrap();
    shows(&mut store, &woken, |store| store.has_returned()).await;
    assert_eq!(
        store.take_returned(),
        [(Field::Message { row: pane }, letter("/compact"))],
        "it goes back into the field"
    );
}

#[tokio::test]
async fn a_program_that_does_not_say_its_commands_takes_them_only_in_its_terminal() {
    let mut silent = fixture();
    silent["steps"][2]["lists"]["harnesses"][0]["switchModel"] = Value::Null;
    for (knows, only) in [(silent, Some("model")), (fixture(), None)] {
        let (_vibestd, store, _, pane) = store_over(&knows).await;
        assert!(
            store.runs(&Field::Message { row: pane.clone() }).is_some(),
            "its harness is known"
        );
        assert_eq!(store.only_in_terminal(&pane, "/model"), only);
        assert_eq!(store.only_in_terminal(&pane, "/etc/hosts is wrong"), None);
    }
}
