//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/vt.rs), Apache-2.0.

use super::*;

fn finish_search(vt: &mut Vt) {
    for _ in 0..100_000 {
        if vt.search_progress().complete {
            return;
        }
        vt.progress_search();
    }
    panic!("terminal search did not finish incrementally");
}

#[test]
fn terminal_search_matches_case_insensitively_and_wraps_navigation() {
    let mut vt = engine(32, 4);
    vt.write(b"Needle here\r\nnot this\r\nneedle again");
    vt.select(Select::Press, 0, 0, 1.0, 5.0, 10.0, 40.0);
    vt.select(Select::Drag, 5, 0, 60.0, 5.0, 10.0, 40.0);
    vt.select(Select::Release, 5, 0, 60.0, 5.0, 10.0, 40.0);
    let clipboard_selection = vt.selection_text();
    assert!(clipboard_selection.is_some());
    vt.start_search("needle");
    finish_search(&mut vt);

    assert_eq!(vt.search_progress().total, 2);
    assert_eq!(vt.search_progress().selected, None);
    assert_eq!(vt.search_spans.len(), 2);
    assert!(vt.search_spans.iter().all(|span| !span.selected));

    assert!(vt.search_navigate(false));
    assert_eq!(vt.search_progress().selected, Some(0));
    assert!(vt.search_spans.iter().any(|span| span.selected));
    assert_eq!(
        vt.selection_text(),
        clipboard_selection,
        "search doesn't replace the user's copy selection"
    );
    assert!(vt.search_navigate(false));
    assert_eq!(vt.search_progress().selected, Some(1));
    assert!(vt.search_navigate(false));
    assert_eq!(vt.search_progress().selected, Some(0), "next wraps to newest");
    assert!(vt.search_navigate(true));
    assert_eq!(vt.search_progress().selected, Some(1), "previous wraps to oldest");

    vt.clear_search();
    assert_eq!(vt.search_progress(), SearchProgress::default());
    assert!(vt.search_spans.is_empty());
}

#[test]
fn terminal_search_covers_scrollback_and_its_state_is_per_terminal() {
    let mut first = engine(32, 3);
    let mut second = engine(32, 3);
    for line in 0..10 {
        first.write(format!("first-{line}\r\n").as_bytes());
        second.write(format!("second-{line}\r\n").as_bytes());
    }

    first.start_search("first-0");
    second.start_search("second-9");
    finish_search(&mut first);
    finish_search(&mut second);
    assert_eq!(first.search_progress().total, 1);
    assert_eq!(second.search_progress().total, 1);
    assert!(
        first.search_spans.is_empty(),
        "old scrollback isn't in the viewport yet"
    );
    let second_spans = second.search_spans.clone();
    assert!(
        !second_spans.is_empty(),
        "the second terminal's current match is visible"
    );

    assert!(first.search_navigate(false));
    assert!(
        !first.search_spans.is_empty(),
        "selecting a history result scrolls it into view"
    );
    assert!(first.search_spans.iter().all(|span| span.selected));
    assert_eq!(
        second.search_spans, second_spans,
        "searching one terminal doesn't draw in another"
    );
}

#[test]
fn a_match_in_the_history_is_shown_below_the_find_bar() {
    let mut vt = engine(32, 12);
    for line in 0..100 {
        vt.write(format!("line {line} of the list\r\n").as_bytes());
    }
    vt.start_search("line 42 of");
    finish_search(&mut vt);
    assert!(vt.search_navigate(false));
    assert_eq!(vt.search_spans.len(), 1);
    assert_eq!((vt.search_spans[0].row, vt.search_spans[0].selected), (6, true));
}

#[test]
fn terminal_search_highlights_both_cells_of_a_wide_character() {
    let spans = |cols: u16, text: &str, query: &str| {
        let mut vt = engine(cols, 3);
        vt.write(text.as_bytes());
        vt.start_search(query);
        finish_search(&mut vt);
        vt.search_spans
            .iter()
            .map(|span| (span.row, span.start, span.end))
            .collect::<Vec<_>>()
    };
    assert_eq!(spans(20, "日本語 ab", "本"), vec![(0, 2, 3)]);
    assert_eq!(spans(20, "日本語 ab", "日本"), vec![(0, 0, 3)]);
    assert_eq!(spans(20, "x😀y", "😀"), vec![(0, 1, 2)]);
    assert_eq!(spans(6, "abcd日", "日"), vec![(0, 4, 5)], "in the last two columns");
    assert_eq!(
        spans(5, "abcd日", "d日"),
        vec![(0, 3, 4), (1, 0, 1)],
        "wrapped to the next row"
    );
    assert_eq!(
        spans(20, "日本語 ab", "語 a"),
        vec![(0, 4, 7)],
        "a narrow end keeps its own cell"
    );
}

#[test]
fn absolute_scroll_refreshes_search_highlights_across_pages() {
    let mut vt = engine(80, 24);
    vt.write(b"ONLY TOP NEEDLE\r\n");
    for line in 1..=2000 {
        vt.write(format!("nonmatching line {line}\r\n").as_bytes());
    }
    vt.start_search("NEEDLE");
    finish_search(&mut vt);
    assert_eq!(vt.search_progress().total, 1);
    assert!(vt.search_spans.is_empty());

    vt.scroll_to_row(0);
    assert_eq!(vt.search_spans.len(), 1);
    assert_eq!(vt.search_spans[0].row, 0);
    for row in [500, 1000, 1500] {
        vt.scroll_to_row(row);
        assert!(vt.search_spans.is_empty(), "stale highlights at row {row}");
        vt.scroll_to_top();
        assert_eq!(vt.search_spans.len(), 1, "missing top highlight after row {row}");
        assert_eq!(vt.search_spans[0].row, 0);
    }
}
