//! What a question names and its issue holds: pull requests, documents and pictures, ready to open above the question.

use std::collections::HashSet;

use vibest_api::types::IssueInfo;

use crate::panel_data::artifact_rel_path;
use crate::panel_tabs::{IssueRef, file_name};
use crate::pulls::{PullRow, github_pull};

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum EvidenceKind {
    Pull {
        url: String,
        repository: String,
        number: u64,
    },
    Document {
        path: String,
        artifact: bool,
    },
    Picture {
        path: String,
        artifact: bool,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Evidence {
    pub kind: EvidenceKind,
    pub label: String,
    pub detail: String,
    pub id: String,
    pub issue: Option<IssueRef>,
}

const PICTURES: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg"];
const DOCUMENTS: &[&str] = &["md", "markdown", "mdx", "txt", "html", "htm", "pdf", "json", "csv"];

pub fn is_picture_path(path: &str) -> bool {
    extension(path).is_some_and(|ext| PICTURES.contains(&ext.as_str()))
}

fn is_document_path(path: &str) -> bool {
    extension(path).is_some_and(|ext| DOCUMENTS.contains(&ext.as_str()))
}

fn extension(path: &str) -> Option<String> {
    let (_, ext) = file_name(path).rsplit_once('.')?;
    Some(ext.to_ascii_lowercase())
}

/// Pull requests, documents and pictures named in `texts` or attached to `issues`, deduplicated and ordered PRs first,
/// then documents, then pictures.
pub fn extract_evidence<'a>(
    environment_id: &str,
    texts: impl IntoIterator<Item = &'a str>,
    issues: &[&IssueInfo],
    known_pulls: &[PullRow],
) -> Vec<Evidence> {
    let mut pulls: Vec<Evidence> = vec![];
    let mut docs: Vec<Evidence> = vec![];
    let mut pics: Vec<Evidence> = vec![];
    let mut seen_pulls: HashSet<(String, u64)> = HashSet::new();
    let mut seen_files: HashSet<String> = HashSet::new();

    let mut add_pull = |url: &str, repo: &str, number: u64, issue: Option<IssueRef>| {
        let key = (repo.to_ascii_lowercase(), number);
        if !seen_pulls.insert(key) {
            return;
        }
        let known = known_pulls
            .iter()
            .find(|row| row.number == number && row.repository.eq_ignore_ascii_case(repo));
        let label = match known {
            Some(row) => format!("#{number} {}", row.title),
            None => format!("#{number}"),
        };
        let detail = known.map_or_else(|| url.to_string(), |row| row.title.clone());
        pulls.push(Evidence {
            kind: EvidenceKind::Pull {
                url: url.to_string(),
                repository: repo.to_string(),
                number,
            },
            label,
            detail,
            id: format!("pull-{}-{number}", repo.replace('/', "-")),
            issue,
        });
    };

    let mut add_file = |raw_path: &str, artifact: bool, issue: Option<IssueRef>| {
        let clean = clean_path(raw_path);
        if clean.is_empty() {
            return;
        }
        let dedup = dedup_key(clean, artifact);
        if !seen_files.insert(dedup) {
            return;
        }
        let name = file_name(clean).to_string();
        let is_pic = is_picture_path(clean);
        let detail = if artifact {
            format!("artifacts/{clean}")
        } else {
            clean.to_string()
        };
        let prefix = if is_pic { "pic" } else { "doc" };
        let item = Evidence {
            kind: if is_pic {
                EvidenceKind::Picture {
                    path: clean.to_string(),
                    artifact,
                }
            } else {
                EvidenceKind::Document {
                    path: clean.to_string(),
                    artifact,
                }
            },
            label: name,
            detail,
            id: format!("{prefix}-{}", clean.replace('/', "-")),
            issue,
        };
        if is_pic {
            pics.push(item);
        } else {
            docs.push(item);
        }
    };

    for issue in issues {
        let at = IssueRef::of(environment_id, issue);
        for reference in &issue.artifacts {
            let reference = reference.as_str();
            if let Some(pull) = github_pull(reference) {
                add_pull(reference.trim(), &pull.repository, pull.number, Some(at.clone()));
            } else if let Some(rel) = artifact_rel_path(reference) {
                add_file(rel, true, Some(at.clone()));
            }
        }
    }

    let first_issue = issues.first().map(|issue| IssueRef::of(environment_id, issue));
    for source in texts {
        scan_markdown_targets(source, &mut add_pull, &mut add_file, first_issue.as_ref(), known_pulls);
        scan_tokens(source, &mut add_pull, &mut add_file, first_issue.as_ref(), known_pulls);
    }

    pulls.extend(docs);
    pulls.extend(pics);
    pulls
}

fn dedup_key(path: &str, artifact: bool) -> String {
    let lower = path.trim_start_matches("./").to_ascii_lowercase();
    if artifact {
        format!("artifact:{lower}")
    } else {
        format!("file:{lower}")
    }
}

fn clean_path(raw: &str) -> &str {
    let path = raw.trim();
    let path = path
        .strip_prefix("file://")
        .or_else(|| path.strip_prefix("file:"))
        .or_else(|| path.strip_prefix("doc:"))
        .unwrap_or(path);
    let path = match path.split_once('#') {
        Some((before, _)) => before,
        None => path,
    };
    path.trim_start_matches("./")
}

fn scan_markdown_targets(
    source: &str,
    add_pull: &mut impl FnMut(&str, &str, u64, Option<IssueRef>),
    add_file: &mut impl FnMut(&str, bool, Option<IssueRef>),
    issue: Option<&IssueRef>,
    known_pulls: &[PullRow],
) {
    let mut at = 0;
    while let Some(found) = source[at..].find("](") {
        let start = at + found + 2;
        let rest = &source[start..];
        let Some(end) = rest.find(')') else { break };
        let target = rest[..end].trim();
        let target = target.split_whitespace().next().unwrap_or("");
        if let Some(pull) = github_pull(target) {
            add_pull(target, &pull.repository, pull.number, issue.cloned());
        } else if !target.is_empty()
            && !target.starts_with('#')
            && !target.starts_with("http://")
            && !target.starts_with("https://")
            && !target.starts_with("mailto:")
        {
            let cleaned = clean_path(target);
            if let Some(rel) = artifact_rel_path(cleaned) {
                add_file(rel, true, issue.cloned());
            } else if is_picture_path(cleaned) || is_document_path(cleaned) {
                add_file(cleaned, false, issue.cloned());
            } else if let Some(number) = cleaned.strip_prefix("pull:").and_then(|n| n.parse::<u64>().ok())
                && let Some(row) = known_pulls.iter().find(|row| row.number == number)
            {
                add_pull(&row.url, &row.repository, row.number, issue.cloned());
            }
        }
        at = start + end + 1;
    }
}

fn is_token_border(ch: char) -> bool {
    ch.is_whitespace()
        || matches!(
            ch,
            '（' | '）'
                | '【'
                | '】'
                | '《'
                | '》'
                | '「'
                | '」'
                | '“'
                | '”'
                | '‘'
                | '’'
                | '，'
                | '。'
                | '；'
                | '：'
                | '！'
                | '？'
                | '、'
        )
}

fn scan_tokens(
    source: &str,
    add_pull: &mut impl FnMut(&str, &str, u64, Option<IssueRef>),
    add_file: &mut impl FnMut(&str, bool, Option<IssueRef>),
    issue: Option<&IssueRef>,
    known_pulls: &[PullRow],
) {
    for raw in source.split(is_token_border) {
        let token = raw.trim_matches(|ch: char| {
            matches!(
                ch,
                '`' | '(' | ')' | '[' | ']' | '{' | '}' | '<' | '>' | '"' | '\'' | ',' | ';' | ':' | '!' | '?' | '.'
            )
        });
        if token.is_empty() {
            continue;
        }
        if let Some(pull) = github_pull(token) {
            add_pull(token, &pull.repository, pull.number, issue.cloned());
            continue;
        }
        if let Some(digits) = token.strip_prefix('#')
            && !digits.is_empty()
            && digits.chars().all(|ch| ch.is_ascii_digit())
            && let Ok(number) = digits.parse::<u64>()
            && let Some(row) = known_pulls.iter().find(|row| row.number == number)
        {
            add_pull(&row.url, &row.repository, row.number, issue.cloned());
            continue;
        }
        if let Some(rel) = artifact_rel_path(token)
            && (is_picture_path(rel) || is_document_path(rel))
        {
            add_file(rel, true, issue.cloned());
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const HERE: &str = "00000000-0000-4000-8000-000000000001";
    const PROJECT: &str = "prj_000000000001FixtureFixture";

    fn issue(n: u64, artifacts: &[&str]) -> IssueInfo {
        serde_json::from_value(json!({
            "issueId": format!("iss_{n:012}FixtureFixture"),
            "projectId": PROJECT,
            "number": n,
            "title": format!("Issue {n}"),
            "status": "in_progress",
            "sessions": [],
            "artifacts": artifacts,
            "createdAt": 1,
            "updatedAt": 1,
        }))
        .unwrap()
    }

    fn pull(number: u64, title: &str) -> PullRow {
        serde_json::from_value(json!({
            "url": format!("https://github.com/me/shop/pull/{number}"),
            "repository": "me/shop",
            "number": number,
            "title": title,
            "state": "open",
            "additions": 10,
            "deletions": 2,
            "updatedAt": 100,
            "blockers": [],
            "agent": null,
        }))
        .unwrap()
    }

    #[test]
    fn collects_issue_and_text_evidence_ordered_and_deduplicated() {
        let i8 = issue(
            8,
            &[
                "artifacts/delivery/after.png",
                "artifacts/delivery/prices.md",
                "https://github.com/me/shop/pull/41",
            ],
        );
        let pulls = [
            pull(41, "Show real delivery prices"),
            pull(42, "Read carrier price list"),
        ];
        let body = "See #41 and #42, `artifacts/delivery/prices.md`, ![cart](artifacts/delivery/before.png) and [notes](notes.md). Ignore #999.";
        let found = extract_evidence(HERE, ["Can prices go live?", body], &[&i8], &pulls);
        let labels: Vec<&str> = found.iter().map(|item| item.label.as_str()).collect();
        assert_eq!(
            labels,
            [
                "#41 Show real delivery prices",
                "#42 Read carrier price list",
                "prices.md",
                "notes.md",
                "after.png",
                "before.png",
            ]
        );
        assert!(matches!(found[0].kind, EvidenceKind::Pull { number: 41, .. }));
        assert!(matches!(found[1].kind, EvidenceKind::Pull { number: 42, .. }));
        assert!(matches!(found[2].kind, EvidenceKind::Document { artifact: true, .. }));
        assert!(matches!(found[3].kind, EvidenceKind::Document { artifact: false, .. }));
        assert!(matches!(found[4].kind, EvidenceKind::Picture { artifact: true, .. }));
        assert!(matches!(found[5].kind, EvidenceKind::Picture { artifact: true, .. }));
    }

    #[test]
    fn ignores_unknown_hashes_and_web_links() {
        let found = extract_evidence(
            HERE,
            ["Option #1 is [docs](https://example.com/guide.md) and #2."],
            &[],
            &[],
        );
        assert!(found.is_empty());
    }

    #[test]
    fn finds_paths_and_pulls_between_full_width_marks_and_keeps_chinese_in_paths() {
        let pulls = [
            pull(41, "Show real delivery prices"),
            pull(42, "Read carrier price list"),
        ];
        let text = "要看的文件：artifacts/try/page.html。样品的代码在（artifacts/plan.md）、【artifacts/设计/plan.md】、《artifacts/图/预览.png》和「artifacts/notes.txt」里；还有“https://github.com/me/shop/pull/41”，‘#42’！https://github.com/me/shop/pull/43？";
        let found = extract_evidence(HERE, [text], &[], &pulls);
        assert_eq!(
            found.iter().map(|item| &item.kind).collect::<Vec<_>>(),
            vec![
                &EvidenceKind::Pull {
                    url: "https://github.com/me/shop/pull/41".into(),
                    repository: "me/shop".into(),
                    number: 41,
                },
                &EvidenceKind::Pull {
                    url: "https://github.com/me/shop/pull/42".into(),
                    repository: "me/shop".into(),
                    number: 42,
                },
                &EvidenceKind::Pull {
                    url: "https://github.com/me/shop/pull/43".into(),
                    repository: "me/shop".into(),
                    number: 43,
                },
                &EvidenceKind::Document {
                    path: "try/page.html".into(),
                    artifact: true,
                },
                &EvidenceKind::Document {
                    path: "plan.md".into(),
                    artifact: true,
                },
                &EvidenceKind::Document {
                    path: "设计/plan.md".into(),
                    artifact: true,
                },
                &EvidenceKind::Document {
                    path: "notes.txt".into(),
                    artifact: true,
                },
                &EvidenceKind::Picture {
                    path: "图/预览.png".into(),
                    artifact: true,
                },
            ]
        );
    }
}
