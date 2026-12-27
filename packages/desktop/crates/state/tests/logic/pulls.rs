use serde_json::{Value, json};
use vibest_api::types::ProjectRepository;
use vibest_state::pulls::{
    Folds, GitHubRepository, PullFilter, PullList, PullState, detail_query, gh_failed, gh_not_started, github_pull,
    github_repositories, list_query, pull_agents, pull_detail, pull_groups, pull_rows, searched_note, shown_of,
};
use vibest_state::worktrees::OwnerSession;

use crate::input::{arg, maybe, text};

pub fn answer(call: &str, input: &Value) -> Value {
    let list = || arg::<PullList>(input, "list");
    match call {
        "githubPull" => json!(
            github_pull(text(input, "url"))
                .map(|pull| { json!({ "repository": pull.repository, "number": pull.number.to_string() }) })
        ),
        "pullColor" => json!(arg::<PullState>(input, "state").color()),
        "githubRepositories" => json!(github_repositories(&arg::<Vec<ProjectRepository>>(
            input,
            "repositories"
        ))),
        "listQuery" => json!(list_query(&arg::<Vec<String>>(input, "repositories"), arg(input, "of"))),
        "detailQuery" => json!(detail_query(text(input, "repository"), arg(input, "number"))),
        "pullRows" => {
            let (rows, total) = pull_rows(
                &input["reply"].to_string(),
                &arg::<Vec<GitHubRepository>>(input, "repositories"),
                &arg::<Vec<OwnerSession>>(input, "owners"),
            )
            .unwrap();
            let mut list: PullList = arg(input, "known");
            list.renew(arg(input, "of"), rows, total);
            json!(list)
        }
        "pullGroups" => {
            let filter = PullFilter {
                query: arg(input, "query"),
                states: arg(input, "states"),
                blockers: arg(input, "blockers"),
                agents: arg(input, "agents"),
            };
            let folds = Folds {
                expanded: arg(input, "expanded"),
                search: arg(input, "foldedInSearch"),
            };
            pull_groups(&list(), &filter, &folds)
                .iter()
                .map(|group| {
                    let rows: Vec<u64> = group.rows.iter().map(|row| row.number).collect();
                    json!({ "state": group.state, "rows": rows, "count": group.count, "folded": group.folded })
                })
                .collect()
        }
        "searchedNote" => json!(searched_note(&arg(input, "totals")).unwrap_or_default()),
        "shownOf" => json!(shown_of(arg(input, "shown"), arg(input, "total"), text(input, "noun")).unwrap_or_default()),
        "pullAgents" => json!(pull_agents(&list().rows)),
        "pullDetail" => json!(pull_detail(&input["reply"].to_string()).unwrap()),
        "ghNotStarted" => json!(gh_not_started(text(input, "error"), maybe(input, "machine"))),
        "ghFailed" => json!(gh_failed(
            arg(input, "code"),
            text(input, "stderr"),
            maybe(input, "machine")
        )),
        _ => panic!("unknown call {call}"),
    }
}
