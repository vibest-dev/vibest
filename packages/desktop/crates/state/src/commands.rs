//! The commands of an agent's program that a person gives it from the field of its chat: "/compact" and words after it.

use vibest_api::types::{
    SessionChat, SessionChatAsked, SessionChatAskedStatus as Status, SessionChatCommand, SessionChatControl as Control,
    SessionChatControlCommand, SessionChatControlCommandType,
};

use crate::composer::Letter;

/// What the words in the field are for the agent.
#[derive(Clone, Debug, PartialEq)]
pub enum Entered {
    Message,
    /// Its program does it itself.
    Command(Control),
    /// Why it cannot go.
    Refused(String),
}

/// What a letter is for an agent whose program has the commands that `chat` says.
pub fn entered(letter: &Letter, chat: &SessionChat) -> Entered {
    let Some(words) = letter.text.trim().strip_prefix('/') else {
        return Entered::Message;
    };
    let (name, args) = words.split_once(char::is_whitespace).unwrap_or((words, ""));
    if chat.terminal_commands.iter().any(|each| each == name) {
        return Entered::Refused(format!("/{name} works only in the terminal of the agent"));
    }
    if !chat.commands.iter().any(|each| each.name == name) {
        return Entered::Message;
    }
    if !letter.files.is_empty() {
        return Entered::Refused(format!("/{name} takes no files"));
    }
    Entered::Command(Control::Command(SessionChatControlCommand {
        name: name.into(),
        args: args.trim_start().into(),
        type_: SessionChatControlCommandType::Command,
    }))
}

/// The commands to choose from while the name of one is typed: that one, those that begin so, and those that have it.
pub fn offered<'a>(typed: &str, chat: &'a SessionChat) -> Vec<&'a SessionChatCommand> {
    let name = typed.strip_prefix('/').map(str::to_lowercase);
    let Some(name) = name.filter(|name| !name.contains(char::is_whitespace)) else {
        return vec![];
    };
    let fits = |each: &&SessionChatCommand| each.name.to_lowercase().contains(&name);
    let mut offered: Vec<_> = chat.commands.iter().filter(fits).collect();
    offered.sort_by_key(|each| {
        let own = each.name.to_lowercase();
        (own != name, !own.starts_with(&name))
    });
    offered
}

/// What became of a command; None for another change, and for one that is done and said nothing.
pub fn said(asked: &SessionChatAsked) -> Option<String> {
    let Control::Command(command) = &asked.control else {
        return None;
    };
    let name = &command.name;
    let text = asked.text.as_deref().map(str::trim).filter(|text| !text.is_empty());
    match (&asked.status, text) {
        (Status::Waiting, _) => Some(format!("/{name}: waiting for the agent")),
        (Status::Failed, None) => Some(format!("/{name} failed")),
        (Status::Failed, Some(why)) => Some(format!("/{name} failed: {why}")),
        (Status::Done, text) => text.map(|text| format!("/{name}: {text}")),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::composer::Attached;

    fn chat() -> SessionChat {
        let command = |name: &str| json!({ "name": name, "description": "" });
        let commands = ["recap", "compact", "vibest:core", "context", "Core"].map(command);
        serde_json::from_value(json!({
            "model": null, "effort": null, "efforts": [], "context": null, "commands": commands,
            "terminalCommands": ["login"], "changes": null, "controls": [],
        }))
        .unwrap()
    }

    fn entered(text: &str, files: Vec<Attached>) -> Entered {
        super::entered(
            &Letter {
                text: text.into(),
                files,
            },
            &chat(),
        )
    }

    #[test]
    fn a_command_of_the_program_goes_to_it_and_other_words_to_the_agent() {
        let Entered::Command(Control::Command(command)) = entered("/compact  keep the\nplan ", vec![]) else {
            panic!("no command");
        };
        assert_eq!((&*command.name, &*command.args), ("compact", "keep the\nplan"));
        for words in ["compact", "/compacted", "/ compact", "/usr/bin is full", ""] {
            assert_eq!(entered(words, vec![]), Entered::Message, "{words}");
        }
        let refused = |text: &str| Entered::Refused(text.into());
        assert_eq!(
            entered("/login", vec![]),
            refused("/login works only in the terminal of the agent")
        );
        let file = Attached {
            name: "a.png".into(),
            bytes: std::sync::Arc::default(),
        };
        assert_eq!(entered("/compact", vec![file]), refused("/compact takes no files"));
    }

    #[test]
    fn the_name_that_is_typed_comes_first_then_what_begins_so() {
        let chat = chat();
        let names = |typed: &str| -> Vec<&str> { offered(typed, &chat).iter().map(|each| &*each.name).collect() };
        assert_eq!(names("/co"), ["compact", "context", "Core", "vibest:core"]);
        assert_eq!(names("/core"), ["Core", "vibest:core"]);
        assert_eq!(names("/").len(), 5);
        for typed in ["", "co", "/compact ", "see /co"] {
            assert!(names(typed).is_empty(), "{typed}");
        }
    }

    #[test]
    fn a_command_says_that_it_waits_and_what_came_of_it() {
        let said = |status: &str, text: Option<&str>| {
            let control = json!({ "type": "command", "name": "compact", "args": "" });
            let asked = json!({ "controlId": "c1", "control": control, "status": status, "text": text });
            super::said(&serde_json::from_value(asked).unwrap())
        };
        assert_eq!(said("waiting", None).unwrap(), "/compact: waiting for the agent");
        assert_eq!(said("done", Some("84k to 12k\n")).unwrap(), "/compact: 84k to 12k");
        assert_eq!(said("done", None), None);
        assert_eq!(
            said("failed", Some("Nothing to compact")).unwrap(),
            "/compact failed: Nothing to compact"
        );
    }
}
