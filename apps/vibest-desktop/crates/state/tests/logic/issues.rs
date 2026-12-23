use std::collections::HashMap;

use serde_json::{Value, json};
use vibest_api::types::IssueInfo;
use vibest_state::issues::{
    IssueChip, IssueFilter, IssueGroup, IssueLinks, IssueRow, IssueTarget, PastSession, issue_results,
};

use crate::input::{arg, text, watched};

fn target_out(target: &IssueTarget) -> Value {
    match target {
        IssueTarget::File(path) => json!({ "type": "file", "rel": path }),
        IssueTarget::Pull(url) => json!({ "type": "pr", "url": url }),
        IssueTarget::Url(url) => json!({ "type": "url", "url": url }),
        IssueTarget::Session(session) => json!({ "type": "session", "session": session.map(|s| s.key()) }),
    }
}

fn chip_out(chip: &IssueChip) -> Value {
    json!({ "name": chip.name, "label": chip.label, "target": target_out(&chip.target), "note": chip.note })
}

fn row_out(row: &IssueRow) -> Value {
    json!({
        "issue": row.issue.number,
        "title": row.title,
        "subtitle": row.subtitle,
        "chips": row.chips.iter().map(chip_out).collect::<Vec<_>>(),
        "target": row.target.as_ref().map(target_out),
    })
}

fn group_out(group: &IssueGroup) -> Value {
    json!({
        "status": group.status,
        "key": group.key,
        "folded": group.folded,
        "count": group.count,
        "rows": group.rows.iter().map(row_out).collect::<Vec<_>>(),
    })
}

pub fn answer(call: &str, input: &Value) -> Value {
    assert_eq!(call, "issueResults");
    let issues: Vec<IssueInfo> = arg(input, "issues");
    let sessions = watched(input).sessions;
    let past: HashMap<String, PastSession> = arg(input, "past");
    let headings: HashMap<String, String> = arg(input, "headings");
    let links = IssueLinks {
        sessions: &sessions,
        past: &past,
        headings: &headings,
    };
    let filter = IssueFilter {
        query: text(input, "query").into(),
        statuses: arg(input, "statuses"),
        view: arg(input, "view"),
        flipped: arg(input, "flipped"),
    };
    let results = issue_results(&issues, &links, &filter);
    json!({
        "groups": results.groups.iter().map(group_out).collect::<Vec<_>>(),
        "hits": results.hits.iter().map(|issue| issue.number).collect::<Vec<_>>(),
    })
}
