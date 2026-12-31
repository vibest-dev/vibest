use super::*;
use crate::comments::{
    Comment, Place, Review, append_attention_comments, attention_file_comments_message, document_message,
};
use crate::identity::RowId;

const PAGE: &str = "<!doctype html>
<style>article > p { color: red }</style>
<!-- <article>old</article> -->
<p id=\"lead\">No card needed to start.</p>
<script>const row = '<article>'</script>
<div id=\"plans\">
  <article>Solo $0</article>
  <ARTICLE class=\"team\">Team $10</ARTICLE>
</div>
";

fn page_comment(mark_id: u64, about: PageElement, said: &str) -> Comment {
    let mut comment = Comment::on_page("index.html".into(), mark_id, [10.0, 20.0]);
    comment.page_mut().unwrap().about = Some(about);
    comment.text = said.into();
    comment
}

#[test]
fn page_comment_message_matches_proposal_letter_for_letter() {
    let team = page_comment(
        1,
        PageElement {
            path: "#plans > article:nth-of-type(2)".into(),
            tag: "article".into(),
            nth: 1,
            count: 2,
            text: "Team $10 Shared projects. Per person, each month.".into(),
            kind: "Card".into(),
            name: "Card “Team $10 Shared projects. Per…”".into(),
        },
        "Say how many people it is for.",
    );
    let dynamic = page_comment(
        2,
        PageElement {
            path: "#plans > article:nth-of-type(3)".into(),
            tag: "article".into(),
            nth: 2,
            count: 3,
            text: "Enterprise".into(),
            kind: "Card".into(),
            name: "Card “Enterprise”".into(),
        },
        "Add contact link.",
    );
    let no_pic = page_comment(
        3,
        PageElement {
            path: "#lead".into(),
            tag: "p".into(),
            nth: 0,
            count: 1,
            text: "No card needed to start.".into(),
            kind: "Text".into(),
            name: "Text “No card needed to start.”".into(),
        },
        "Shorter.",
    );
    let gone_with_pic = page_comment(
        4,
        PageElement {
            path: "#lead".into(),
            tag: "p".into(),
            nth: 0,
            count: 1,
            text: "No card needed to start.".into(),
            kind: "Text".into(),
            name: "Text “No card needed to start.”".into(),
        },
        "Bring this back.",
    );
    let gone_without_pic = page_comment(
        5,
        PageElement {
            path: "#removed".into(),
            tag: "div".into(),
            nth: 0,
            count: 1,
            text: "Old banner".into(),
            kind: "Area".into(),
            name: "Area “Old banner”".into(),
        },
        "Check spacing.",
    );
    let body = page_comment(
        6,
        PageElement {
            path: "body".into(),
            tag: "body".into(),
            nth: 0,
            count: 1,
            text: "Whole page text".into(),
            kind: "Area".into(),
            name: "Area “Whole page text”".into(),
        },
        "Too wide.",
    );

    let present = Place::Page(PageRect::from_array([0.0, 0.0, 100.0, 40.0]));
    assert_eq!(
        team.location_label(Some(&present), true),
        "Card “Team $10 Shared projects. Per…”"
    );
    assert_eq!(
        team.location_label(Some(&present), false),
        "Card “Team $10 Shared projects. Per…”"
    );
    assert_eq!(gone_with_pic.location_label(None, true), GONE_PART);
    assert_eq!(gone_with_pic.location_label(None, false), GONE_PART);

    let msg = document_message(
        "/work/artifacts/pricing/index.html",
        PAGE,
        &[
            (&team, Some(&present), Some("comment-1.png")),
            (&dynamic, Some(&present), Some("comment-2.png")),
            (&no_pic, Some(&present), None),
            (&gone_with_pic, None, Some("comment-4.png")),
            (&gone_without_pic, None, None),
            (&body, Some(&present), Some("comment-6.png")),
        ],
    );
    assert_eq!(
        msg,
        "Please go through these comments on /work/artifacts/pricing/index.html.

index.html, line 8, element #plans > article:nth-of-type(2), comment-1.png:
> Team $10 Shared projects. Per person, each month.
Say how many people it is for.

index.html, element #plans > article:nth-of-type(3), comment-2.png:
> Enterprise
Add contact link.

index.html, line 4, element #lead:
> No card needed to start.
Shorter.

index.html, this part has changed since, comment-4.png:
> No card needed to start.
Bring this back.

index.html, this part has changed since:
> Old banner
Check spacing.

index.html, element body, comment-6.png:
Too wide.
"
    );
}

#[test]
fn short_name_cuts_at_a_word_before_thirty_chars_and_falls_back_to_kind() {
    assert_eq!(
        short_name("Heading", "The open source alternative to everything"),
        "Heading “The open source alternative…”"
    );
    assert_eq!(short_name("Picture", "   "), "Picture");
    assert_eq!(short_name("Button", "Start now"), "Button “Start now”");
    for tag in ["img", "picture", "canvas", "video"] {
        assert_eq!(kind_for_tag(tag), "Picture");
    }
    assert_eq!(kind_for_tag("svg"), "Icon");
    assert_eq!(kind_for_tag("iframe"), "Embedded page");
    for tag in ["div", "figure", "plan-badge"] {
        assert_eq!(kind_for_tag(tag), "Area");
    }
}

#[test]
fn drawn_shapes_name_their_kind_and_format_message_prefixes() {
    let present = Place::Page(PageRect::from_array([0.0, 0.0, 100.0, 40.0]));
    let make = |id, shape, tag: &str, path: &str, text: &str, kind: &str, said: &str| {
        let mut comment = Comment::on_page_shape("index.html".into(), id, shape, [10.0, 20.0]);
        comment.page_mut().unwrap().about = Some(PageElement {
            path: path.into(),
            tag: tag.into(),
            nth: 0,
            count: 1,
            text: text.into(),
            kind: kind.into(),
            name: short_name(kind, text),
        });
        comment.text = said.into();
        comment
    };
    let boxed = make(
        1,
        PageShape::Box,
        "p",
        "#lead",
        "No card needed to start.",
        "Text",
        "Move up.",
    );
    let arrow = make(
        2,
        PageShape::Arrow,
        "p",
        "#lead",
        "No card needed to start.",
        "Button",
        "Brighter.",
    );
    let pen = make(
        3,
        PageShape::Pen,
        "p",
        "#lead",
        "No card needed to start.",
        "Heading",
        "Drop this.",
    );

    assert_eq!(boxed.location_label(Some(&present), false), "Box around text");
    assert_eq!(arrow.location_label(Some(&present), false), "Arrow to button");
    assert_eq!(pen.location_label(Some(&present), false), "Line at heading");

    let msg = document_message(
        "/work/artifacts/pricing/index.html",
        PAGE,
        &[
            (&boxed, Some(&present), Some("comment-1.png")),
            (&arrow, Some(&present), Some("comment-2.png")),
            (&pen, Some(&present), Some("comment-3.png")),
        ],
    );
    assert!(msg.contains("index.html, line 4, box around #lead, comment-1.png:"));
    assert!(msg.contains("index.html, line 4, arrow to #lead, comment-2.png:"));
    assert!(msg.contains("index.html, line 4, free line at #lead, comment-3.png:"));
}

#[test]
fn a_page_that_a_script_changed_gives_no_line_and_long_quotes_cut_at_200_chars() {
    assert_eq!(
        line_of(
            PAGE,
            &PageElement {
                path: String::new(),
                tag: "article".into(),
                nth: 1,
                count: 3,
                text: String::new(),
                ..PageElement::default()
            }
        ),
        None
    );
    assert_eq!(
        line_of(
            "<!-- open",
            &PageElement {
                path: String::new(),
                tag: "p".into(),
                nth: 0,
                count: 1,
                text: String::new(),
                ..PageElement::default()
            }
        ),
        None
    );
    assert_eq!(cut_quote(&"é".repeat(201)).chars().count(), 201);
    assert!(cut_quote(&"é".repeat(201)).ends_with('…'));
    assert_eq!(cut_quote("short"), "short");
}

#[test]
fn without_page_comments_strips_page_anchors_and_preserves_other_comments() {
    let line_comment = Comment::on_text_lines("index.html".into(), 4..=4, PAGE).unwrap();
    let page = page_comment(
        1,
        PageElement {
            path: "#lead".into(),
            tag: "p".into(),
            nth: 0,
            count: 1,
            text: "No card needed to start.".into(),
            ..PageElement::default()
        },
        "Keep this",
    );

    let mut page_only = Review {
        writing: Some(page.clone()),
        agent: Some(RowId::session("here", "ses_1")),
        ..Review::default()
    };
    page_only.keep_writing();
    page_only.writing = Some(Comment::on_page("index.html".into(), 2, [5.0, 5.0]));
    assert!(page_only.without_page_comments().is_empty());

    let mut mixed = Review {
        writing: Some(Comment {
            text: "Fix line 4".into(),
            ..line_comment
        }),
        agent: Some(RowId::session("here", "ses_1")),
        ..Review::default()
    };
    mixed.keep_writing();
    mixed.writing = Some(page);
    mixed.keep_writing();
    mixed.writing = Some(Comment::on_page("index.html".into(), 3, [8.0, 8.0]));

    let stripped = mixed.without_page_comments();
    assert_eq!(stripped.comments.len(), 1);
    assert!(stripped.comments[0].text_lines().is_some());
    assert!(stripped.writing.is_none());
    assert_eq!(stripped.agent, Some(RowId::session("here", "ses_1")));
}

#[test]
fn clearing_words_of_a_kept_page_comment_removes_it() {
    let mut review = Review::default();
    let first = page_comment(
        1,
        PageElement {
            path: "#lead".into(),
            tag: "p".into(),
            nth: 0,
            count: 1,
            text: "No card needed.".into(),
            ..PageElement::default()
        },
        "First note",
    );
    let second = page_comment(
        2,
        PageElement {
            path: "#team".into(),
            tag: "article".into(),
            nth: 0,
            count: 1,
            text: "Team $10".into(),
            ..PageElement::default()
        },
        "Second note",
    );
    review.writing = Some(first);
    let first_id = review.keep_writing().expect("saved first");
    review.writing = Some(second);
    review.keep_writing().expect("saved second");
    assert_eq!(review.comments.len(), 2);

    // Editing the first page comment to whitespace removes it when settled.
    let mut editing = review.get(first_id).unwrap().clone();
    editing.text = "   ".into();
    review.writing = Some(editing);
    assert_eq!(review.keep_writing(), None);
    assert_eq!(review.comments.len(), 1);
    assert_eq!(review.comments[0].text, "Second note");
}

#[test]
fn message_numbers_are_sequential_close_gaps_and_put_pages_before_source_lines() {
    let mut review = Review::default();
    let mut line = Comment::on_text_lines("index.html".into(), 4..=4, PAGE).unwrap();
    line.text = "Source note".into();
    review.writing = Some(line);
    let source_id = review.keep_writing().unwrap();

    for (mark_id, said) in [(1, "First"), (2, "Second"), (3, "Third")] {
        review.writing = Some(page_comment(mark_id, PageElement::default(), said));
        review.keep_writing().unwrap();
    }
    let ids: Vec<u64> = review.comments.iter().map(|c| c.id).collect();
    let nums: Vec<Option<usize>> = review.comments.iter().map(|c| review.message_number(c)).collect();
    assert_eq!(nums, [Some(1), Some(2), Some(3), Some(4)]);
    assert_eq!(ids[3], source_id);

    // Removing the first page comment closes the gap everywhere.
    review.remove(ids[0]);
    let nums: Vec<Option<usize>> = review.comments.iter().map(|c| review.message_number(c)).collect();
    assert_eq!(nums, [Some(1), Some(2), Some(3)]);

    // A brand-new page comment in the field takes the slot after existing page comments and before source lines.
    let draft = Comment::on_page("index.html".into(), 4, [12.0, 12.0]);
    assert_eq!(review.message_number(&draft), Some(3));
    review.writing = Some(Comment {
        text: "Fourth".into(),
        ..draft
    });
    review.keep_writing().unwrap();
    let texts: Vec<(&str, Option<usize>)> = review
        .comments
        .iter()
        .map(|c| (c.text.as_str(), review.message_number(c)))
        .collect();
    assert_eq!(
        texts,
        [
            ("Second", Some(1)),
            ("Third", Some(2)),
            ("Fourth", Some(3)),
            ("Source note", Some(4)),
        ]
    );
}

#[test]
fn sent_page_comments_leave_the_store_unless_edited_meanwhile() {
    let mut review = Review::default();
    let mut line = Comment::on_text_lines("index.html".into(), 4..=4, PAGE).unwrap();
    line.text = "Source note".into();
    review.writing = Some(line);
    review.keep_writing().unwrap();

    review.writing = Some(page_comment(1, PageElement::default(), "First page"));
    let first_id = review.keep_writing().unwrap();
    review.writing = Some(page_comment(2, PageElement::default(), "Second page"));
    let second_id = review.keep_writing().unwrap();
    review.writing = Some(page_comment(3, PageElement::default(), "Third page"));
    let third_id = review.keep_writing().unwrap();

    let went = review.unsent();

    // While the first batch is in flight: edit #2 in place, open #3 in the editor and change it, and add #4.
    review.comments.iter_mut().find(|c| c.id == second_id).unwrap().text = "Second page edited".into();
    let mut editing_third = review.get(third_id).unwrap().clone();
    editing_third.text = "Third page edited".into();
    review.writing = Some(editing_third);
    review.comments.push(Comment {
        id: 99,
        ..page_comment(4, PageElement::default(), "Added while sending")
    });

    review.sent(&went);

    // #1 left the store; #2, #3 (edited meanwhile) and #4 (added meanwhile) stay unsent; source line keeps "Sent".
    assert!(review.get(first_id).is_none());
    assert!(review.get(second_id).is_some_and(Comment::is_unsent));
    assert!(review.get(third_id).is_some_and(Comment::is_unsent));
    assert!(review.writing.as_ref().is_some_and(|w| w.id == third_id));
    assert!(review.get(99).is_some_and(Comment::is_unsent));
    let source = review.comments.iter().find(|c| c.text_lines().is_some()).unwrap();
    assert!(!source.is_unsent());
    assert_eq!(review.message_number(source), None);
}

#[test]
fn attention_drawn_comments_name_shape_and_relative_path_without_picture_filename() {
    let html = "<!doctype html>\n<html>\n<body>\n<h1 id=\"hero\">Pricing</h1>\n<button id=\"cta\">Start</button>\n<p id=\"lead\">No card needed.</p>\n</body>\n</html>\n";
    let mut boxed = Comment::on_page_shape("index.html".into(), 1, PageShape::Box, [20.0, 20.0]);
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
    let mut arrow = Comment::on_page_shape("index.html".into(), 2, PageShape::Arrow, [40.0, 40.0]);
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
    let mut pen = Comment::on_page_shape("index.html".into(), 3, PageShape::Pen, [60.0, 60.0]);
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

    let block = attention_file_comments_message(
        "artifacts/v1/index.html",
        html,
        None,
        &[(&boxed, false), (&arrow, false), (&pen, false)],
    );
    let message = append_attention_comments(Some("Build it.".into()), &block).unwrap();
    assert_eq!(
        message,
        "Build it.\n\n\
         artifacts/v1/index.html, line 4, box around #hero:\n\
         > Pricing\n\
         More space here.\n\n\
         artifacts/v1/index.html, line 5, arrow to #cta:\n\
         > Start\n\
         Make primary.\n\n\
         artifacts/v1/index.html, line 6, free line at #lead:\n\
         > No card needed.\n\
         Shorten this."
    );
    assert!(!message.contains(".png"));
    assert!(!message.to_ascii_lowercase().contains("picture"));
}

#[test]
fn page_drawing_and_picture_round_trip_and_normalize_negative_zero() {
    let cases = [
        PageDrawing::Box {
            rect: PageRect::from_array([-0.0, 12.5, 180.0, 44.0]),
        },
        PageDrawing::Arrow {
            from: PagePoint::new(120.0, -0.0),
            to: PagePoint::new(12.0, 18.0),
        },
        PageDrawing::Pen {
            samples: vec![
                StrokePoint::new([-0.0, 4.0], -0.0),
                StrokePoint::new([24.0, 16.0], 0.016),
            ],
        },
    ];
    for drawing in cases {
        let mut comment = Comment::on_page_shape("index.html".into(), 7, PageShape::Box, [10.0, 10.0]);
        let page = comment.page_mut().unwrap();
        page.drawing = Some(drawing.clone());
        page.picture = Some(PagePicture {
            file: "mark-1-1.png".into(),
            rect: PageRect::from_array([20.0, 40.0, 200.0, 60.0]),
            scroll: PagePoint::new(-0.0, 120.0),
            size: PagePoint::new(960.0, 720.0),
            dark: true,
        });
        let raw = serde_json::to_value(&comment).unwrap();
        let back: Comment = serde_json::from_value(raw).unwrap();
        assert_eq!(back, comment);
    }
    assert_eq!(StrokePoint::new([-0.0, 0.0], -0.0), StrokePoint::new([0.0, -0.0], 0.0));
}

#[test]
fn only_page_comments_keeps_unsent_pages_and_non_empty_drafts_only() {
    let line = Comment {
        text: "Source note".into(),
        ..Comment::on_text_lines("index.html".into(), 4..=4, PAGE).unwrap()
    };
    let unsent_page = page_comment(1, PageElement::default(), "Keep page");
    let mut sent_page = page_comment(2, PageElement::default(), "Already sent");
    sent_page.sent = Some("Already sent".into());

    let mut review = Review {
        agent: Some(RowId::session("here", "ses_1")),
        session: Some(RowId::session("here", "ses_1")),
        ..Review::default()
    };
    review.writing = Some(line);
    review.keep_writing();
    review.writing = Some(unsent_page);
    review.keep_writing();
    review.comments.push(Comment { id: 9, ..sent_page });
    // Empty brand-new page draft (`id == 0`) must not be persisted.
    review.writing = Some(Comment::on_page("index.html".into(), 3, [5.0, 5.0]));

    let only = review.only_page_comments();
    assert_eq!(only.comments.len(), 1);
    assert_eq!(only.comments[0].text, "Keep page");
    assert!(only.writing.is_none());
    assert_eq!(only.agent, Some(RowId::session("here", "ses_1")));
    assert_eq!(only.session, Some(RowId::session("here", "ses_1")));

    // Non-empty brand-new page draft IS persisted.
    review.writing = Some(page_comment(4, PageElement::default(), "Half written"));
    let with_draft = review.only_page_comments();
    assert_eq!(
        with_draft.writing.as_ref().map(|w| w.text.as_str()),
        Some("Half written")
    );
}

#[test]
fn merge_page_review_reassigns_colliding_ids_including_active_editor() {
    let mut base = Review::default();
    let mut src1 = Comment::on_text_lines("index.html".into(), 4..=4, PAGE).unwrap();
    src1.text = "Line 4".into();
    base.writing = Some(src1);
    base.keep_writing();
    let mut src2 = Comment::on_text_lines("index.html".into(), 7..=7, PAGE).unwrap();
    src2.text = "Line 7".into();
    base.writing = Some(src2);
    base.keep_writing();
    assert_eq!(base.comments.iter().map(|c| c.id).collect::<Vec<_>>(), [1, 2]);

    // Saved `"pageReviews"` also uses comment ids 1 and 2, with comment 2 open in the editor.
    let mut p1 = page_comment(10, PageElement::default(), "Page A");
    p1.id = 1;
    let mut p2 = page_comment(11, PageElement::default(), "Page B");
    p2.id = 2;
    let mut editing_p2 = p2.clone();
    editing_p2.text = "Page B edited".into();
    let pages = Review {
        comments: vec![p1, p2],
        writing: Some(editing_p2),
        seen: vec![],
        agent: Some(RowId::session("here", "ses_2")),
        session: Some(RowId::session("here", "ses_2")),
        ..Review::default()
    };

    base.merge_page_review(pages);
    assert_eq!(base.comments.len(), 4);
    let ids: Vec<u64> = base.comments.iter().map(|c| c.id).collect();
    let unique: std::collections::HashSet<u64> = ids.iter().copied().collect();
    assert_eq!(unique.len(), 4, "all merged comment ids must be distinct: {ids:?}");
    let p2_merged = base.comments.iter().find(|c| c.text == "Page B").unwrap();
    assert_eq!(base.writing.as_ref().map(|w| w.id), Some(p2_merged.id));
    assert_eq!(base.agent, Some(RowId::session("here", "ses_2")));
    assert_eq!(base.session, Some(RowId::session("here", "ses_2")));
}

#[test]
fn only_attention_comments_keeps_all_anchors_project_and_strips_pictures() {
    use crate::panel_tabs::FileProject;

    let mut page = page_comment(1, PageElement::default(), "Keep page");
    page.page_mut().unwrap().picture = Some(PagePicture {
        file: "mark-1.png".into(),
        rect: PageRect::from_array([0.0, 0.0, 100.0, 40.0]),
        scroll: PagePoint::new(0.0, 0.0),
        size: PagePoint::new(640.0, 480.0),
        dark: false,
    });
    let mut line = Comment::on_text_lines("index.html".into(), 4..=4, PAGE).unwrap();
    line.text = "Source note".into();
    let project = FileProject {
        directory: "/home/project".into(),
        label: "cards".into(),
    };

    let mut review = Review {
        agent: Some(RowId::session("here", "ses_1")),
        session: Some(RowId::session("here", "ses_1")),
        project: Some(project.clone()),
        ..Review::default()
    };
    review.writing = Some(page);
    review.keep_writing();
    review.writing = Some(line);
    review.keep_writing();
    review.writing = Some(page_comment(2, PageElement::default(), "Still typing"));

    let mut saved = review.only_attention_comments();
    assert_eq!(saved.comments.len(), 2);
    assert!(
        saved
            .comments
            .iter()
            .all(|c| c.page().is_none_or(|p| p.picture.is_none()))
    );
    assert_eq!(saved.writing.as_ref().map(|w| w.text.as_str()), Some("Still typing"));
    assert_eq!(saved.agent, None);
    assert_eq!(saved.session, None);
    assert_eq!(saved.project, Some(project));

    saved.keep_writing();
    assert!(saved.writing.is_none());
    assert_eq!(saved.comments.len(), 3);
    assert!(saved.comments.iter().any(|c| c.text == "Still typing"));
}
