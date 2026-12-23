use serde_json::{Value, json};
use vibest_state::changes::{
    BranchOption, FileGroup, changed_files, file_groups, kept_selection, repository_options, shown_branch, target_of,
    untracked_files,
};
use vibest_state::worktrees::{OwnerSession, Place};

use crate::input::{arg, list, maybe, text};

pub fn answer(call: &str, input: &Value) -> Value {
    match call {
        "changedFiles" => {
            let untracked: String = list(input, "untracked")
                .iter()
                .map(|file| text(file, "numstat"))
                .collect();
            json!(changed_files(
                text(input, "nameStatus"),
                text(input, "numstat"),
                &untracked_files(&untracked)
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
        _ => panic!("unknown call {call}"),
    }
}
