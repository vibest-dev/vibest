use serde_json::{Value, json};
use vibest_state::project_page::StartPlace;
use vibest_state::worktrees::{owns_worktree, parse_worktrees, place_in, repositories_of};

use crate::input::{arg, group, maybe, text};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "parseWorktrees" => json!(parse_worktrees(text(input, "porcelain"))),
        "ownsWorktree" => json!(owns_worktree(text(input, "directory"), text(input, "worktree"))),
        "repositoriesOf" => {
            let paths: Vec<String> = arg(input, "paths");
            json!(repositories_of(paths.iter().map(String::as_str)))
        }
        "placeIn" => {
            let group = group(input);
            let find = |key: &str| {
                let id = maybe(input, key)?;
                group.sessions.iter().find(|s| s.id() == id)
            };
            let focus = find("focused").map(|session| (&group, session));
            let page: Option<StartPlace> = arg(input, "page");
            let Some(found) = place_in(&group, find("top"), focus, page.as_ref()) else {
                return Value::Null;
            };
            let mut place = json!(found.place);
            place["session"] = json!(found.session.map(|s| s.widget()));
            place["root"] = json!(found.root);
            place["github"] = json!(found.github);
            place
        }
        _ => panic!("unknown call {call}"),
    }
}
