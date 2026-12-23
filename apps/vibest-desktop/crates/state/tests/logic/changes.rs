use serde_json::{Value, json};
use vibest_state::changes::{
    BranchOption, FileGroup, Untracked, changed_files, diff_rows, file_groups, hunk_lines, kept_selection,
    new_file_lines, new_file_stat, repository_options, shown_branch, shown_lines, target_of,
};
use vibest_state::worktrees::{OwnerSession, Place};

use crate::input::{arg, list, maybe, text};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "changedFiles" => {
            let untracked: Vec<Untracked> = list(input, "untracked")
                .iter()
                .map(|file| Untracked {
                    path: arg(file, "path"),
                    stat: new_file_stat(text(file, "numstat")),
                })
                .collect();
            json!(changed_files(
                text(input, "nameStatus"),
                text(input, "numstat"),
                &untracked
            ))
        }
        "repositoryOptions" => json!(repository_options(
            &arg(input, "repository"),
            &arg::<Vec<OwnerSession>>(input, "owners")
        )),
        "shownBranch" => json!(shown_branch(
            &arg::<Vec<BranchOption>>(input, "options"),
            maybe(input, "wanted"),
            maybe(input, "picked")
        )),
        "nextTarget" => {
            let place: Option<Place> = arg(input, "place");
            json!(place.map(|place| target_of(place, &arg(input, "picks"))))
        }
        "fileGroups" => json!(file_groups(
            arg(input, "staged"),
            arg(input, "unstaged"),
            arg(input, "commits")
        )),
        "keptSelection" => {
            let previous: Option<_> = arg(input, "previous");
            json!(kept_selection(
                &arg::<Vec<FileGroup>>(input, "groups"),
                previous.as_ref()
            ))
        }
        "diffRows" => json!(diff_rows(&hunk_lines(text(input, "diff"), arg(input, "binary")))),
        "newFileLines" => json!(new_file_lines(maybe(input, "text"))),
        "shownLines" => {
            let shown = shown_lines(&vec![text(input, "line"); arg(input, "times")]);
            json!({ "count": shown.len(), "last": shown.last() })
        }
        _ => panic!("unknown call {call}"),
    }
}
