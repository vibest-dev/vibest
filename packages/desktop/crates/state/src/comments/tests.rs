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
    assert_eq!(comment.place_in_text(doc, Some(doc)), Some(Place::Passage(start..end)));

    let shifted = format!("Intro paragraph.\n\n{doc}");
    let moved = comment.place_in_text(&shifted, Some(&shifted)).unwrap();
    assert_eq!(moved, Place::Passage((start + 18)..(end + 18)));

    let edited = doc.replace("checkout button visible.", "pay button hidden.");
    assert_eq!(comment.place_in_text(&edited, Some(&edited)), None);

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
fn text_line_comments_follow_lines_and_format_the_exact_message() {
    let log = "\
09:41:10  info   starting build
09:41:10  info   reading pricing.json
09:41:11  info   rendering /
09:41:11  info   rendering /pricing
09:41:12  error  /pricing: price of \"Team\" is missing
09:41:12  error  1 page was left out
09:41:12  info   done
";
    let mut multi = Comment::on_text_lines("build.log".into(), 5..=6, log).unwrap();
    multi.text = "Why did this not stop the build?".into();
    let place = multi.place_in_text(log, None).unwrap();
    assert_eq!(place, Place::TextLines(5..=6));
    assert_eq!(multi.location_label(Some(&place), true), "build.log, lines 5-6");
    assert_eq!(multi.location_label(Some(&place), false), "lines 5-6");
    assert_eq!(
        message(
            Subject::Document {
                path: "/work/artifacts/build.log",
            },
            &[(&multi, Some(&place))],
        ),
        "Please go through these comments on /work/artifacts/build.log.

build.log, lines 5-6:
> 09:41:12  error  /pricing: price of \"Team\" is missing
> 09:41:12  error  1 page was left out
Why did this not stop the build?
"
    );

    // Single line uses "line 5".
    let mut single = Comment::on_text_lines("build.log".into(), 5..=5, log).unwrap();
    single.text = "Fail fast on missing prices.".into();
    let one_place = single.place_in_text(log, None).unwrap();
    assert_eq!(one_place, Place::TextLines(5..=5));
    assert_eq!(single.location_label(Some(&one_place), true), "build.log, line 5");
    assert_eq!(single.location_label(Some(&one_place), false), "line 5");
    assert_eq!(
        message(
            Subject::Document {
                path: "/work/artifacts/build.log",
            },
            &[(&single, Some(&one_place))],
        ),
        "Please go through these comments on /work/artifacts/build.log.

build.log, line 5:
> 09:41:12  error  /pricing: price of \"Team\" is missing
Fail fast on missing prices.
"
    );

    // Lines inserted above shift the reported line numbers.
    let shifted = format!("09:41:09  info   cache warm\n{log}");
    let moved = multi.place_in_text(&shifted, None).unwrap();
    assert_eq!(moved, Place::TextLines(6..=7));

    // Edited or deleted lines fall back to "this passage has changed since".
    let edited = log.replace("1 page was left out", "0 pages left out");
    assert_eq!(multi.place_in_text(&edited, None), None);
    assert_eq!(
        multi.location_label(None, true),
        "build.log, this passage has changed since"
    );
    assert_eq!(multi.location_label(None, false), "this passage has changed since");
    assert_eq!(
        message(
            Subject::Document {
                path: "/work/artifacts/build.log",
            },
            &[(&multi, None)],
        ),
        "Please go through these comments on /work/artifacts/build.log.

build.log, this passage has changed since:
> 09:41:12  error  /pricing: price of \"Team\" is missing
> 09:41:12  error  1 page was left out
Why did this not stop the build?
"
    );

    // Preserves indentation and blank lines verbatim.
    let code = "fn a() {\n    first();\n\n    second();\n}\n";
    let mut indented = Comment::on_text_lines("lib.rs".into(), 2..=4, code).unwrap();
    indented.text = "Combine these.".into();
    let code_place = indented.place_in_text(code, None).unwrap();
    assert_eq!(code_place, Place::TextLines(2..=4));
    assert_eq!(
        message(
            Subject::Document { path: "/work/lib.rs" },
            &[(&indented, Some(&code_place))]
        ),
        "Please go through these comments on /work/lib.rs.

lib.rs, lines 2-4:
>     first();
>
>     second();
Combine these.
"
    );

    // Duplicate blocks are disambiguated by context, and round-trip cleanly alongside stored passages and diff anchors.
    let dup = "fn one() {\n    go();\n}\n\nfn two() {\n    go();\n}\n";
    let on_two = Comment::on_text_lines("dup.rs".into(), 6..=6, dup).unwrap();
    assert_eq!(
        on_two.place_in_text(&format!("// top\n{dup}"), None),
        Some(Place::TextLines(7..=7))
    );
    assert_eq!(on_two.place_in_text("fn one() {\n    go();\n}\n", None), None);

    let mut review = Review {
        comments: vec![],
        writing: Some(multi),
        ..Review::default()
    };
    review.keep_writing();
    let kept = serde_json::to_string(&review).unwrap();
    assert_eq!(serde_json::from_str::<Review>(&kept).unwrap(), review);
}

#[test]
fn repeated_log_lines_cap_context_and_stay_anchored_until_changed() {
    let repeated = "ok\n".repeat(200);
    let comment = Comment::on_text_lines("build.log".into(), 100..=100, &repeated).unwrap();
    let anchor = comment.text_lines().unwrap();
    assert!(anchor.above.len() <= text_lines::MAX_AROUND);
    assert!(anchor.below.len() <= text_lines::MAX_AROUND);
    assert_eq!(
        comment.place_in_text(&repeated, None),
        Some(Place::TextLines(100..=100))
    );

    let mut lines: Vec<&str> = repeated.lines().collect();
    lines[99] = "error";
    let changed = lines.join("\n");
    assert_eq!(comment.place_in_text(&changed, None), None);

    // Saturated context must report changed rather than jumping to another surviving equal spot.
    let hundred = "ok\n".repeat(100);
    let on_35 = Comment::on_text_lines("build.log".into(), 35..=35, &hundred).unwrap();
    assert_eq!(on_35.place_in_text(&hundred, None), Some(Place::TextLines(35..=35)));
    let mut hundred_lines: Vec<&str> = hundred.lines().collect();
    hundred_lines[34] = "error";
    assert_eq!(on_35.place_in_text(&hundred_lines.join("\n"), None), None);

    // A repeated line with a distinguishing neighbor within the cap still tracks shifts accurately.
    let mut with_marker: Vec<&str> = vec!["ok"; 80];
    with_marker[30] = "checkpoint";
    let text = with_marker.join("\n");
    let near_marker = Comment::on_text_lines("build.log".into(), 40..=40, &text).unwrap();
    assert!(near_marker.text_lines().unwrap().above.len() <= text_lines::MAX_AROUND);
    let shifted = format!("start\nstart\n{text}");
    assert_eq!(
        near_marker.place_in_text(&shifted, None),
        Some(Place::TextLines(42..=42))
    );
}

#[test]
fn stored_diff_and_passage_reviews_still_deserialize() {
    let stored = json!({
        "comments": [
            {
                "id": 1,
                "path": "a.rs",
                "lines": {
                    "start": { "side": "new", "number": 2 },
                    "end": { "side": "new", "number": 2 }
                },
                "marked": "+    new();",
                "above": [" fn main() {"],
                "below": ["     last();"],
                "others": 0,
                "text": "Keep this",
                "sent": null
            },
            {
                "id": 2,
                "file": "plan.md",
                "quote": "Keep the button visible.",
                "marked": "Keep the button visible.",
                "before": "# Plan\n\n",
                "after": "\n",
                "others": 0,
                "offset": 8,
                "text": "On mobile too",
                "sent": null
            }
        ],
        "writing": null,
        "recipient": null
    });
    let loaded: Review = serde_json::from_value(stored).unwrap();
    assert!(loaded.comments[0].line_anchor().is_some());
    assert!(loaded.comments[1].passage().is_some());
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

#[test]
fn attention_comments_format_and_append_cleanly() {
    let html_a = "<!doctype html>\n<html>\n<body>\n<h1>Hello world</h1>\n</body>\n</html>\n";
    let html_b = "<!doctype html>\n<html>\n<body>\n<button id=\"go\">Ship</button>\n</body>\n</html>\n";
    let mut c1 = Comment::on_page("first.html".into(), 1, [10.0, 10.0]);
    c1.id = 1;
    c1.text = "Make shorter".into();
    c1.page_mut().unwrap().about = Some(PageElement {
        kind: "Heading".into(),
        tag: "h1".into(),
        path: "h1".into(),
        text: "Hello world".into(),
        nth: 0,
        count: 1,
        ..PageElement::default()
    });
    let mut c2 = Comment::on_page("second.html".into(), 2, [10.0, 10.0]);
    c2.id = 2;
    c2.text = "Keep solid".into();
    c2.page_mut().unwrap().about = Some(PageElement {
        kind: "Button".into(),
        tag: "button".into(),
        path: "#go".into(),
        text: "Ship".into(),
        nth: 0,
        count: 1,
        ..PageElement::default()
    });
    let mut c3 = Comment::on_page("second.html".into(), 3, [10.0, 10.0]);
    c3.id = 3;
    c3.text = "Bring back".into();
    c3.page_mut().unwrap().about = Some(PageElement {
        kind: "Card".into(),
        tag: "article".into(),
        path: "#team".into(),
        text: "Team".into(),
        nth: 0,
        count: 1,
        ..PageElement::default()
    });

    let labels = distinct_file_names(&["/proj/artifacts/first.html", "/proj/artifacts/second.html"]);
    assert_eq!(labels, ["first.html", "second.html"]);
    let mut block = attention_page_comments_message(&labels[0], html_a, &[(&c1, false)]);
    block += &attention_page_comments_message(&labels[1], html_b, &[(&c2, false), (&c3, true)]);
    assert_eq!(
        append_attention_comments(Some("Build it.".into()), &block),
        Some(
            "Build it.\n\n\
             first.html, line 4, element h1:\n\
             > Hello world\n\
             Make shorter\n\n\
             second.html, line 4, element #go:\n\
             > Ship\n\
             Keep solid\n\n\
             second.html, this part has changed since:\n\
             > Team\n\
             Bring back"
                .into()
        )
    );
    assert_eq!(
        append_attention_comments(Some(String::new()), &block),
        Some(block.trim().to_owned())
    );
    assert_eq!(
        append_attention_comments(Some("Build it.".into()), ""),
        Some("Build it.".into())
    );
}

#[test]
fn distinct_file_names_disambiguates_same_basenames_in_attention_messages() {
    assert_eq!(
        distinct_file_names(&["/work/artifacts/v1/index.html", "/work/artifacts/v2/index.html"]),
        ["v1/index.html", "v2/index.html"]
    );
    assert_eq!(
        distinct_file_names(&[
            "/a/v1/index.html",
            "/b/v1/index.html",
            "/a/v2/index.html",
            "/a/about.html",
        ]),
        ["a/v1/index.html", "b/v1/index.html", "v2/index.html", "about.html"]
    );

    let html_a = "<!doctype html>\n<html>\n<body>\n<h1>V1</h1>\n</body>\n</html>\n";
    let html_b = "<!doctype html>\n<html>\n<body>\n<h1>V2</h1>\n</body>\n</html>\n";
    let mut c1 = Comment::on_page("index.html".into(), 1, [10.0, 10.0]);
    c1.text = "Tighter".into();
    c1.page_mut().unwrap().about = Some(PageElement {
        tag: "h1".into(),
        path: "h1".into(),
        text: "V1".into(),
        nth: 0,
        count: 1,
        ..PageElement::default()
    });
    let mut c2 = Comment::on_page("index.html".into(), 2, [10.0, 10.0]);
    c2.text = "Brighter".into();
    c2.page_mut().unwrap().about = Some(PageElement {
        tag: "h1".into(),
        path: "h1".into(),
        text: "V2".into(),
        nth: 0,
        count: 1,
        ..PageElement::default()
    });
    let labels = distinct_file_names(&["/work/v1/index.html", "/work/v2/index.html"]);
    let mut block = attention_page_comments_message(&labels[0], html_a, &[(&c1, false)]);
    block += &attention_page_comments_message(&labels[1], html_b, &[(&c2, false)]);
    assert_eq!(
        block.trim(),
        "v1/index.html, line 4, element h1:\n> V1\nTighter\n\nv2/index.html, line 4, element h1:\n> V2\nBrighter"
    );
}

#[test]
fn attention_drawn_comments_name_shape_without_picture_filename() {
    let html = "<!doctype html>\n<html>\n<body>\n<h1 id=\"hero\">Pricing</h1>\n<button id=\"cta\">Start</button>\n<p id=\"lead\">No card needed.</p>\n</body>\n</html>\n";
    let mut boxed = Comment::on_page_shape("v1.html".into(), 1, PageShape::Box, [20.0, 20.0]);
    boxed.text = "More space here.".into();
    boxed.page_mut().unwrap().about = Some(PageElement {
        kind: "Heading".into(),
        tag: "h1".into(),
        path: "#hero".into(),
        text: "Pricing".into(),
        nth: 0,
        count: 1,
        ..PageElement::default()
    });
    let mut arrow = Comment::on_page_shape("v1.html".into(), 2, PageShape::Arrow, [40.0, 40.0]);
    arrow.text = "Make primary.".into();
    arrow.page_mut().unwrap().about = Some(PageElement {
        kind: "Button".into(),
        tag: "button".into(),
        path: "#cta".into(),
        text: "Start".into(),
        nth: 0,
        count: 1,
        ..PageElement::default()
    });
    let mut pen = Comment::on_page_shape("v1.html".into(), 3, PageShape::Pen, [60.0, 60.0]);
    pen.text = "Shorten this.".into();
    pen.page_mut().unwrap().about = Some(PageElement {
        kind: "Text".into(),
        tag: "p".into(),
        path: "#lead".into(),
        text: "No card needed.".into(),
        nth: 0,
        count: 1,
        ..PageElement::default()
    });

    let block = attention_page_comments_message("v1.html", html, &[(&boxed, false), (&arrow, false), (&pen, false)]);
    let message = append_attention_comments(Some("Build it.".into()), &block).unwrap();
    assert_eq!(
        message,
        "Build it.\n\n\
         v1.html, line 4, box around #hero:\n\
         > Pricing\n\
         More space here.\n\n\
         v1.html, line 5, arrow to #cta:\n\
         > Start\n\
         Make primary.\n\n\
         v1.html, line 6, free line at #lead:\n\
         > No card needed.\n\
         Shorten this."
    );
    assert!(!message.contains(".png"));
    assert!(!message.to_ascii_lowercase().contains("picture"));
}
