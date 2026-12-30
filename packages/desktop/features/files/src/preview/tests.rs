use super::*;

#[test]
fn a_refreshed_hit_moves_the_mark_and_editor_line_without_scrolling() {
    let before = Matches::read("notes\x002\0A deck", "deck", false);
    let after = Matches::read("notes\x003\0A deck", "deck", false);
    let mut shown = Shown {
        marked: Some(FileMark::Hit(before.hits[0].clone())),
        code: TextEdit::new("Inserted\nTitle\nA deck\n"),
        lines: LineIndex::new("Inserted\nTitle\nA deck\n"),
        ..Shown::default()
    };
    shown.follow_hit(&before, true);
    shown.follow_hit(&after, false);
    assert_eq!(shown.marked.as_ref().map(FileMark::lines), Some(3..=3));
    assert_eq!(shown.editor_line(0..=3), 3);
    assert_eq!(shown.editor_line(0..=1), 1);
    assert_eq!(shown.place, None);

    let longer = "Inserted\nTitle\nA deck\nMore\n";
    shown.code = TextEdit::new(longer);
    shown.lines = LineIndex::new(longer);
    shown.follow_hit(&after, true);
    assert_eq!(shown.editor_line(0..=4), 3);
    shown.code.set_caret(9);
    shown.follow_hit(&after, false);
    assert_eq!(shown.editor_line(0..=4), 2);
    shown.follow_hit(&Matches::default(), false);
    assert_eq!(shown.marked, None);
    assert_eq!(shown.editor_line(0..=4), 2);
}

#[test]
fn lines_are_marked_whole() {
    let text = "one\ntwo\nthree";
    let index = LineIndex::new(text);
    assert_eq!(&text[index.byte_range(&(2..=2))], "two\n");
    assert_eq!(&text[index.byte_range(&(2..=9))], "two\nthree");
    assert_eq!(index.byte_range(&(9..=9)), text.len()..text.len());
}

#[test]
fn a_line_folds_what_stands_further_right_under_it() {
    let text = "fn a() {\n    if b {\n        c\n\n    }\n}\nfn d() {\n    e\n}\n";
    let mut folds: Vec<_> = folds(text)
        .iter()
        .map(|fold| (fold.start_line, fold.end_line))
        .collect();
    folds.sort_unstable();
    assert_eq!(folds, [(0, 4), (1, 2), (6, 7)]);
}

#[test]
fn line_digits_stays_at_three_through_999_and_grows_above() {
    assert_eq!(line_digits(LineIndex::new("").gutter_line_count()), 3);
    assert_eq!(line_digits(LineIndex::new("one\ntwo").gutter_line_count()), 3);
    assert_eq!(line_digits(LineIndex::new(&"\n".repeat(998)).gutter_line_count()), 3);
    assert_eq!(line_digits(LineIndex::new(&"\n".repeat(999)).gutter_line_count()), 4);
    assert_eq!(line_digits(LineIndex::new(&"\n".repeat(9999)).gutter_line_count()), 5);
}

#[test]
fn preview_or_source_belongs_to_the_open_file() {
    let doc = |text: &str| Content::Text {
        text: text.into(),
        document: Some(text.into()),
    };
    let file = |path: &str| PanelFile {
        path: path.into(),
        ..PanelFile::default()
    };
    let mut shown = Shown::default();
    let readme = file("/work/README.md");
    shown.follow_file(Some(&readme), 1, &doc("# Readme\n"), None);
    assert!(!shown.md_source);
    shown.md_source = true;
    shown.follow_file(
        Some(&PanelFile {
            shown_at: Some(2),
            ..readme
        }),
        2,
        &doc("# Readme\n"),
        None,
    );
    assert!(shown.md_source);
    shown.follow_file(
        Some(&file("/home/project/artifacts/summary.md")),
        3,
        &doc("# S\n"),
        None,
    );
    assert!(!shown.md_source);
    shown.mark(FileMark::Lines(1..=1));
    assert!(shown.md_source);
    shown.follow_file(Some(&file("/work/GUIDE.md")), 4, &doc("# Guide\n"), None);
    assert!(!shown.md_source);
}

#[test]
fn unfold_lines_and_bottom_scroll_padding_work() {
    let mut shown = Shown {
        folds: folds("fn a() {\n    let x = 1;\n    let y = 2;\n}\n"),
        ..Shown::default()
    };
    shown.folds[0].collapsed = true;
    assert!(shown.unfold_lines(&(2..=3)));
    assert!(!shown.folds[0].collapsed);
    assert!(!shown.unfold_lines(&(2..=3)));

    let mut tree = col().key("scroll-scroll-area").child(col().key("scroll"));
    pad_scroll_bottom(&mut tree, 136.0);
    assert_eq!(tree.children[0].scroll_padding_value(), Some([0.0, 0.0, 136.0, 0.0]));
    assert_eq!(tree.children[0].children[0].key_ref(), Some("code-bottom-inset"));
}
