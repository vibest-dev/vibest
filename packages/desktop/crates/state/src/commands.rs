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

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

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
