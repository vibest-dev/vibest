use serde_json::json;

use super::*;
use crate::panel_tabs::FileProject;

const PATCH: &str = "diff --git a/a.rs b/a.rs
--- a/a.rs
+++ a/a.rs
@@ -1,4 +1,4 @@
 fn main() {
-    old();
+    new();
     last();
 }
";

fn lines(start: (Side, usize), end: (Side, usize)) -> Lines {
    let line = |(side, number)| Line { side, number };
    Lines {
        start: line(start),
        end: line(end),
    }
}

fn comment_on(lines: Lines, patch: &str) -> Comment {
    let file = Selection {
        group: GroupKind::Unstaged,
        path: "a.rs".into(),
    };
    Comment::on(file, lines, patch).unwrap()
}

fn commented(lines: Lines, text: &str) -> Review {
    let mut review = Review {
        writing: Some(comment_on(lines, PATCH)),
        ..Review::default()
    };
    review.writing.as_mut().unwrap().text = text.into();
    review.keep_writing();
    review
}

/// Where its lines are in this patch of its own group.
fn now(comment: &Comment, patch: &str) -> Option<Lines> {
    comment
        .place(vec![(GroupKind::Unstaged, patch)])
        .and_then(|place| place.lines().map(|(_, lines)| lines))
}

#[test]
fn the_message_names_the_file_the_lines_as_they_are_now_and_their_text() {
    let single = commented(lines((Side::Old, 2), (Side::Old, 2)), "Keep the old name.");
    let single_place = Place::Lines {
        group: Some(GroupKind::Unstaged),
        lines: lines((Side::Old, 4), (Side::Old, 4)),
    };
    assert_eq!(
        message(
            Subject::Branch {
                branch: "feature",
                folder: "/srv/web",
            },
            &[(&single.comments[0], Some(&single_place))],
        ),
        "Please go through these comments on the changes of feature in /srv/web.\n\na.rs, old line 4:\n```diff\n-    old();\n```\nKeep the old name.\n"
    );
    let review = commented(lines((Side::Old, 2), (Side::New, 2)), "Keep the old name.");
    let comment = &review.comments[0];
    let place = Place::Lines {
        group: Some(GroupKind::Unstaged),
        lines: lines((Side::Old, 2), (Side::New, 4)),
    };
    assert_eq!(
        message(
            Subject::Branch {
                branch: "feature",
                folder: "/srv/web",
            },
            &[(comment, Some(&place))],
        ),
        "Please go through these comments on the changes of feature in /srv/web.

a.rs, old line 2 to line 4:
```diff
-    old();
+    new();
```
Keep the old name.
"
    );
    assert!(
        message(
            Subject::Branch {
                branch: "feature",
                folder: "/srv/web",
            },
            &[(comment, None)],
        )
        .contains("\na.rs, these lines have changed since:\n```diff\n-    old();\n")
    );
    let two = lines((Side::New, 2), (Side::New, 3));
    assert_eq!(
        (
            two.label(),
            comment_on(two, PATCH).line_anchor().unwrap().marked.clone()
        ),
        ("lines 2-3".into(), "+    new();\n     last();".into())
    );
    let one = lines((Side::Old, 2), (Side::Old, 2));
    assert_eq!(
        (
            one.label(),
            comment_on(one, PATCH).line_anchor().unwrap().marked.clone()
        ),
        ("old line 2".into(), "-    old();".into())
    );
    // Marked from below.
    let up = comment_on(lines((Side::New, 2), (Side::Old, 2)), PATCH);
    assert_eq!(up.line_anchor().unwrap().lines, lines((Side::Old, 2), (Side::New, 2)));
    // Into the unchanged lines that were opened, down and up.
    for (start, end) in [(3, 30), (30, 3)] {
        let over = comment_on(lines((Side::New, start), (Side::New, end)), PATCH);
        assert_eq!(over.line_anchor().unwrap().lines, lines((Side::New, 3), (Side::New, 4)));
    }
}

#[test]
fn a_comment_goes_out_again_only_when_it_was_edited() {
    let mut review = commented(lines((Side::New, 2), (Side::New, 2)), "Why?");
    let went = review.unsent();
    review.sent(&went);
    assert!(review.unsent().is_empty());
    review.writing = Some(Comment {
        text: "Why this name?".into(),
        ..went[0].clone()
    });
    review.keep_writing();
    assert_eq!(review.unsent().len(), 1);
    // The message that was on its way had the text before the edit.
    review.sent(&went);
    assert_eq!(review.unsent().len(), 1);
}

#[test]
fn a_comment_follows_its_lines_until_they_change() {
    let comment = comment_on(lines((Side::New, 2), (Side::New, 3)), PATCH);
    assert_eq!(now(&comment, PATCH), Some(comment.line_anchor().unwrap().lines));
    let lower = "@@ -1,4 +1,5 @@\n+// new\n fn main() {\n-    old();\n+    new();\n     last();\n }\n";
    assert_eq!(now(&comment, lower), Some(lines((Side::New, 3), (Side::New, 4))));
    assert_eq!(now(&comment, &PATCH.replace("new()", "newer()")), None);
    // The agent stages the file and goes on in it.
    let place = comment.place(vec![
        (GroupKind::Unstaged, "@@ -9 +9 @@\n+more\n"),
        (GroupKind::Staged, lower),
    ]);
    assert_eq!(
        place.and_then(|place| place.lines()).map(|(group, _)| group),
        Some(Some(GroupKind::Staged))
    );
}

#[test]
fn the_lines_around_tell_one_place_from_another() {
    let file = |blocks: &[&str]| {
        let text = blocks.concat();
        let count = text.lines().count();
        let added: Vec<String> = text.lines().map(|line| format!("+{line}\n")).collect();
        format!("@@ -0,0 +1,{count} @@\n{}", added.concat())
    };
    let (one, two) = ("fn one() {\n    go();\n}\n\n", "fn two() {\n    go();\n}\n\n");
    let line = |number| lines((Side::New, number), (Side::New, number));
    // go() of the second function: a new line above moves it, and nearer to where it was is the other one.
    let comment = comment_on(line(6), &file(&[one, two]));
    assert_eq!(now(&comment, &file(&["// new\n", one, two])), Some(line(7)));
    assert_eq!(now(&comment, &file(&[two, one, one])), Some(line(2)));
    // The function is gone. The other one is not it, although the lines below are the same.
    assert_eq!(now(&comment, &file(&[one])), None);

    // The same function twice. As long as the file is the same, it is the one that was marked.
    let twice = file(&[one, one, one]);
    let comment = comment_on(line(6), &twice);
    assert_eq!(now(&comment, &twice), Some(line(6)));
    assert_eq!(
        now(
            &comment,
            &file(&["// new\n", one, "// new\n", one, "// new\n", one, "// new\n"])
        ),
        None
    );
}

#[test]
fn a_review_is_kept_as_it_is_with_what_is_being_written() {
    let mut review = commented(lines((Side::New, 2), (Side::New, 2)), "Why?");
    review.writing = Some(comment_on(lines((Side::New, 3), (Side::New, 3)), PATCH));
    review.seen = vec![Seen {
        file: Selection {
            group: GroupKind::Unstaged,
            path: "a.rs".into(),
        },
        version: version(PATCH),
    }];
    let kept = serde_json::to_string(&review).unwrap();
    assert_eq!(serde_json::from_str::<Review>(&kept).unwrap(), review);
    assert_eq!(version(PATCH), "diff --git a/a.rs b/a.rs\n--- a/a.rs\n+++ a/a.rs");
}

#[test]
fn splits_multi_file_pull_patches_and_formats_pull_message() {
    let multi = "diff --git a/app/cart.go b/app/cart.go\n--- a/app/cart.go\n+++ b/app/cart.go\n@@ -1,2 +1,3 @@\n package app\n-var total = 1\n+var total = 2\n+var free = total >= 25\ndiff --git a/app/cart_test.go b/app/cart_test.go\nnew file mode 100644\n--- /dev/null\n+++ b/app/cart_test.go\n@@ -0,0 +1,1 @@\n+package app\n";
    let split = split_file_patches(multi);
    assert_eq!(split.len(), 2);
    assert_eq!(split[0].0, "app/cart.go");
    assert_eq!(split[1].0, "app/cart_test.go");

    let mut comment =
        Comment::on_diff("app/cart.go".into(), lines((Side::New, 2), (Side::New, 3)), split[0].1).unwrap();
    comment.text = "Use subtotal before tax.".into();
    let place = comment.place_in_diff(split[0].1).unwrap();
    assert_eq!(
        message(
            Subject::Pull {
                number: 31,
                title: "Include discounts",
                head: "fix/cart",
            },
            &[(&comment, Some(&place))],
        ),
        "Please go through these comments on pull request #31 (Include discounts) on fix/cart.

app/cart.go, lines 2-3:
```diff
+var total = 2
+var free = total >= 25
```
Use subtotal before tax.
"
    );
}

#[test]
fn a_passage_comment_follows_its_words_and_formats_document_message() {
    let doc = "# Plan\n\nKeep the checkout button visible.\n\nKeep the checkout button visible at the bottom.\n";
    let start = doc.find("Keep the checkout button visible.").unwrap();
    let end = start + "Keep the checkout button visible.".len();
    let mut comment = Comment::on_passage(
        "plan.md".into(),
        "Keep the checkout button visible.".into(),
        start..end,
        doc,
    )
    .unwrap();
    comment.text = "Make it sticky on phones too.".into();
    assert_eq!(comment.place_in_document(doc), Some(Place::Passage(start..end)));

    let shifted = format!("Intro paragraph.\n\n{doc}");
    let moved = comment.place_in_document(&shifted).unwrap();
    assert_eq!(moved, Place::Passage((start + 18)..(end + 18)));

    let edited = doc.replace("checkout button visible.", "pay button hidden.");
    assert_eq!(comment.place_in_document(&edited), None);

    assert_eq!(
        message(Subject::Document { path: "/work/plan.md" }, &[(&comment, Some(&moved))]),
        "Please go through these comments on /work/plan.md.

plan.md:
> Keep the checkout button visible.
Make it sticky on phones too.
"
    );
    assert!(
        message(Subject::Document { path: "/work/plan.md" }, &[(&comment, None)])
            .contains("\nplan.md, this passage has changed since:\n> Keep the checkout button visible.\n")
    );

    let mut review = Review {
        writing: Some(comment.clone()),
        ..Review::default()
    };
    review.keep_writing();
    let kept = serde_json::to_string(&review).unwrap();
    assert_eq!(serde_json::from_str::<Review>(&kept).unwrap(), review);
}

#[test]
fn resolves_default_agent_for_pull_and_document() {
    const ENV: &str = "00000000-0000-4000-8000-000000000001";
    const PRJ: &str = "prj_000000000001FixtureFixture";
    const S1: &str = "ses_000000000001FixtureFixture";
    const S2: &str = "ses_000000000002FixtureFixture";
    let make_session = |id: &str, title: &str, agent: &str, branch: &str, dir: &str, active: i64| -> Session {
        let info: vibest_api::types::SessionInfo = serde_json::from_value(json!({
            "environmentId": ENV,
            "sessionId": id,
            "projectId": PRJ,
            "parentSessionId": null,
            "title": title,
            "agent": agent,
            "harness": "pi",
            "provider": null,
            "model": null,
            "runtime": "hc",
            "directory": dir,
            "terminal": { "runtime": "hc", "target": { "address": "t1" } },
            "to": [],
            "task": null,
            "execution": null,
            "state": "running",
            "createdAt": 1000,
            "activeAt": active,
        }))
        .unwrap();
        Session {
            session: info,
            limit: None,
            local: true,
            parent: None,
            address: Some("t1".into()),
            status: crate::model::AgentStatus::Idle,
            branch: branch.into(),
            away: false,
            is_starting: false,
        }
    };
    let main = make_session(S1, "Main", "coordinator", "main", "/repo", 1000);
    let worker = make_session(S2, "Cart", "helper", "fix/cart", "/trees/cart", 2000);
    let group = ProjectGroup {
        key: crate::identity::ProjectKey::repository("github.com/acme/shop"),
        label: "shop".into(),
        name: "shop".into(),
        machine: None,
        members: vec![],
        tops: vec![main.clone()],
        sessions: vec![worker.clone(), main.clone()],
        earlier: vec![],
    };

    assert_eq!(pull_agent(&group, "fix/cart", None).map(Session::id), Some(S2));
    assert_eq!(pull_agent(&group, "other-branch", None).map(Session::id), Some(S1));

    let issue: IssueInfo = serde_json::from_value(json!({
        "issueId": "iss_000000000001FixtureFixture",
        "projectId": PRJ,
        "number": 7,
        "title": "Plan cart",
        "status": "in_progress",
        "artifacts": ["artifacts/plan.md"],
        "sessions": [{ "environmentId": ENV, "sessionId": S2 }],
        "createdAt": 1000,
        "updatedAt": 2000,
    }))
    .unwrap();
    let artifact = PanelFile {
        path: "/home/.vibest/projects/prj_1/artifacts/plan.md".into(),
        project: Some(FileProject {
            directory: "/home/.vibest/projects/prj_1".into(),
            label: "shop".into(),
        }),
        ..PanelFile::default()
    };
    assert_eq!(
        document_agent(&group, std::slice::from_ref(&issue), &artifact, Some(ENV)).map(Session::id),
        Some(S2)
    );
    let linked = PanelFile {
        path: "/home/.vibest/projects/prj_1/artifacts/plan.md".into(),
        ..PanelFile::default()
    };
    assert_eq!(
        document_agent(&group, std::slice::from_ref(&issue), &linked, Some(ENV)).map(Session::id),
        Some(S2)
    );
    let tree_doc = PanelFile {
        path: "/trees/cart/README.md".into(),
        ..PanelFile::default()
    };
    assert_eq!(
        document_agent(&group, &[], &tree_doc, Some(ENV)).map(Session::id),
        Some(S2)
    );
    let notes = PanelFile {
        path: "/home/.vibest/projects/prj_1/notes.md".into(),
        project: Some(FileProject {
            directory: "/home/.vibest/projects/prj_1".into(),
            label: "shop".into(),
        }),
        ..PanelFile::default()
    };
    assert_eq!(
        document_agent(&group, &[], &notes, Some(ENV)).map(Session::id),
        Some(S1)
    );
}
