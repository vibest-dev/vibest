//! The commands of an agent's program that a person gives it from the field of its chat: "/compact" and words after it.

use vibest_api::types::SessionCommand;

/// The commands to choose from while the name of one is typed: that one, those that begin so, and those that have it. The
/// ones that work only in the terminal are at the end.
pub fn offered<'a>(typed: &str, commands: &'a [SessionCommand]) -> Vec<&'a SessionCommand> {
    let name = typed.strip_prefix('/').map(str::to_lowercase);
    let Some(name) = name.filter(|name| !name.contains(char::is_whitespace)) else {
        return vec![];
    };
    let fits = |each: &&SessionCommand| each.name.to_lowercase().contains(&name);
    let mut offered: Vec<_> = commands.iter().filter(fits).collect();
    offered.sort_by_key(|each| {
        let own = each.name.to_lowercase();
        (each.terminal, own != name, !own.starts_with(&name))
    });
    offered
}

/// The name of the command that a message has the form of: one word after the slash. None for words, and for a path.
pub fn named(text: &str) -> Option<&str> {
    let name = text.strip_prefix('/')?.split(char::is_whitespace).next()?;
    (!name.is_empty() && !name.contains('/')).then_some(name)
}

/// The command that a message gives, and what follows its name; None for words, and for a name that the agent's program
/// does not have.
pub fn given<'a>(text: &'a str, commands: &'a [SessionCommand]) -> Option<(&'a str, &'a str)> {
    let words = text.strip_prefix('/')?;
    let (name, rest) = words.split_once(char::is_whitespace).unwrap_or((words, ""));
    let is_there = commands.iter().any(|each| each.name == name);
    is_there.then(|| (name, rest.trim_start()))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_message_gives_a_command_when_it_begins_with_one_of_the_program() {
        let command = json!([{ "name": "compact", "description": "", "terminal": false }]);
        let commands: Vec<SessionCommand> = serde_json::from_value(command).unwrap();
        let given = |text| given(text, &commands);
        assert_eq!(given("/compact"), Some(("compact", "")));
        assert_eq!(
            given("/compact  keep the plan\nand the names"),
            Some(("compact", "keep the plan\nand the names"))
        );
        assert_eq!((given("/etc/hosts is wrong"), given("compact")), (None, None));
    }

    #[test]
    fn one_word_after_the_slash_has_the_form_of_a_command_and_a_path_has_not() {
        assert_eq!(named("/model"), Some("model"));
        assert_eq!(named("/vibest:core the inbox\nand /etc/hosts"), Some("vibest:core"));
        for words in ["/etc/hosts", "/etc/hosts is wrong", "/", "/ model", "see /model", ""] {
            assert_eq!(named(words), None, "{words}");
        }
    }

    #[test]
    fn the_name_that_is_typed_comes_first_then_what_begins_so_and_what_needs_the_terminal_last() {
        let command = |(name, terminal)| json!({ "name": name, "description": "", "terminal": terminal });
        let commands = ["recap", "compact", "vibest:core", "context", "Core"].map(|name| (name, false));
        let commands: Vec<_> = [("config", true)].into_iter().chain(commands).map(command).collect();
        let commands: Vec<SessionCommand> = serde_json::from_value(json!(commands)).unwrap();
        let names = |typed: &str| -> Vec<&str> { offered(typed, &commands).iter().map(|each| &*each.name).collect() };
        assert_eq!(names("/co"), ["compact", "context", "Core", "vibest:core", "config"]);
        assert_eq!(names("/core"), ["Core", "vibest:core"]);
        assert_eq!(names("/").len(), 6);
        for typed in ["", "co", "/compact ", "see /co"] {
            assert!(names(typed).is_empty(), "{typed}");
        }
    }
}
