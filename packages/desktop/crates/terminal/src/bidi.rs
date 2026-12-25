//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/terminal.rs), Apache-2.0.
//! Changed by vibest: a file of its own.
//!
//! The visual order of rows with right-to-left text, for the drawing and for the pointer.

use std::ops::Range;

use crate::vt::Cell;

pub struct BidiRow {
    pub cells: Vec<Cell>,
    pub map: Vec<usize>,
    pub rtl: Vec<bool>,
}

/// Visual order of a row with right-to-left text. The map and direction are
/// indexed by visual column.
/// Each paragraph between runs of box-drawing characters has a left-to-right
/// base direction (as WezTerm's AutoLeftToRight), and those runs never move, so
/// table frames keep their columns. A wide character moves with its tail cell.
pub fn bidi_row(row: &[Cell]) -> Option<BidiRow> {
    if !row
        .iter()
        .any(|c| c.text.chars().any(|ch| !ch.is_ascii() && starts_right_to_left(ch)))
    {
        return None;
    }
    let mut cells = row.to_vec();
    let mut map: Vec<usize> = (0..row.len()).collect();
    let mut rtl = vec![false; row.len()];
    let mut changed = false;
    let mut start = 0;
    while start < row.len() {
        if is_box_drawing(&row[start]) {
            start += 1;
            continue;
        }
        let mut end = start;
        while end < row.len() && !is_box_drawing(&row[end]) {
            end += 1;
        }
        changed |= reorder_paragraph(row, &mut cells, start..end, &mut map, &mut rtl);
        start = end;
    }
    if !changed && !rtl.contains(&true) {
        return None;
    }
    let cells = map.iter().map(|&logical| cells[logical].clone()).collect();
    Some(BidiRow { cells, map, rtl })
}

/// Resolves one paragraph of `row`: mirrors single brackets at right-to-left
/// levels in `cells`, and writes its visual order and directions. Returns
/// whether the displayed cells changed.
fn reorder_paragraph(
    row: &[Cell],
    cells: &mut [Cell],
    range: Range<usize>,
    map: &mut [usize],
    rtl: &mut [bool],
) -> bool {
    // Each unit is the cell range of one grapheme; a wide tail joins its head.
    let mut units: Vec<(usize, usize)> = Vec::new();
    let mut offsets = Vec::new();
    let mut text = String::new();
    for index in range.clone() {
        if index > range.start
            && row[index - 1].wide
            && row[index].text.is_empty()
            && let Some(unit) = units.last_mut()
        {
            unit.1 = index + 1;
            continue;
        }
        offsets.push(text.len());
        units.push((index, index + 1));
        text.push_str(if row[index].text.is_empty() {
            " "
        } else {
            &row[index].text
        });
    }

    let info = unicode_bidi::ParagraphBidiInfo::new(&text, Some(unicode_bidi::Level::ltr()));
    if !info.has_rtl() {
        return false;
    }
    let levels = info.reordered_levels(0..text.len());
    let unit_levels: Vec<unicode_bidi::Level> = offsets.iter().map(|&offset| levels[offset]).collect();

    let mut mirrored = false;
    for (&(first, end), level) in units.iter().zip(&unit_levels) {
        if !level.is_rtl() || end - first != 1 {
            continue;
        }
        let mut chars = row[first].text.chars();
        if let (Some(c), None) = (chars.next(), chars.next())
            && let Some(mirror) = mirrored_bracket(c)
        {
            cells[first].text = mirror.to_string();
            mirrored = true;
        }
    }

    let mut column = range.start;
    let mut moved = false;
    for logical in unicode_bidi::ParagraphBidiInfo::reorder_visual(&unit_levels) {
        let (first, end) = units[logical];
        for cell in first..end {
            moved |= cell != column;
            map[column] = cell;
            rtl[column] = unit_levels[logical].is_rtl();
            column += 1;
        }
    }
    moved || mirrored
}

fn starts_right_to_left(c: char) -> bool {
    use unicode_bidi::BidiClass::*;
    matches!(unicode_bidi::bidi_class(c), R | AL | AN | RLE | RLO | RLI | FSI)
}

pub fn is_box_drawing(cell: &Cell) -> bool {
    cell.text
        .chars()
        .next()
        .is_some_and(|c| ('\u{2500}'..='\u{259F}').contains(&c))
}

/// Rule L4 for common paired brackets (Bidi_Mirroring_Glyph).
fn mirrored_bracket(c: char) -> Option<char> {
    Some(match c {
        '(' => ')',
        ')' => '(',
        '[' => ']',
        ']' => '[',
        '{' => '}',
        '}' => '{',
        '<' => '>',
        '>' => '<',
        '«' => '»',
        '»' => '«',
        '‹' => '›',
        '›' => '‹',
        _ => return None,
    })
}

/// Moves a pointer's x (in any unit; `cell_w` is one cell) from the visual column
/// it is over to the logical cell shown there. Selection reflects the offset
/// in RTL cells because their leading and trailing edges swap.
pub fn bidi_shift_x(row: &[Cell], x: f32, cell_w: f32, mirror_fraction: bool) -> f32 {
    if cell_w <= 0.0 || x < 0.0 {
        return x;
    }
    let col = (x / cell_w) as usize;
    let Some(visual) = bidi_row(row) else { return x };
    let Some(&logical) = visual.map.get(col) else { return x };
    if mirror_fraction && visual.rtl[col] {
        let offset = x - col as f32 * cell_w;
        let start = logical as f32 * cell_w;
        let end = (logical + 1) as f32 * cell_w;
        let mut shifted = (end - offset).clamp(start, end.next_down());
        // With fractional widths, dividing a rounded edge can still land in the next cell.
        while (shifted / cell_w) as usize > logical {
            shifted = shifted.next_down();
        }
        while ((shifted / cell_w) as usize) < logical {
            shifted = shifted.next_up();
        }
        return shifted;
    }
    x + (logical as f32 - col as f32) * cell_w
}

/// The visual column of each logical column in `from..=to`, merged into
/// inclusive runs of neighbouring columns (a reordered span may split in two).
pub fn bidi_visual_runs(map: &[usize], from: usize, to: usize) -> Vec<(usize, usize)> {
    let mut runs: Vec<(usize, usize)> = Vec::new();
    for (column, &logical) in map.iter().enumerate() {
        if !(from..=to).contains(&logical) {
            continue;
        }
        match runs.last_mut() {
            Some(last) if last.1 + 1 == column => last.1 = column,
            _ => runs.push((column, column)),
        }
    }
    if runs.is_empty() {
        runs.push((from, to));
    }
    runs
}

/// A cell holding only right-to-left letters (Hebrew, Arabic), which a shaper
/// joins or places by their logical neighbours.
fn is_rtl_letter(cell: &Cell) -> bool {
    !cell.wide
        && !cell.text.is_empty()
        && cell.text.chars().next().is_some_and(|c| {
            matches!(
                unicode_bidi::bidi_class(c),
                unicode_bidi::BidiClass::R | unicode_bidi::BidiClass::AL
            )
        })
}

/// The order in which the cells `range` of a visual row go to the shaper. A
/// stretch of right-to-left letters, which `map` shows in reverse, goes in
/// logical order: Arabic letters take their joined form from the letters
/// before and after them in reading order, and the shaper applies its own bidi.
pub fn bidi_shaping_order(row: &[Cell], range: Range<usize>, map: Option<&[usize]>) -> Vec<usize> {
    let Some(map) = map else { return range.collect() };
    let mut order = Vec::with_capacity(range.len());
    let mut i = range.start;
    while i < range.end {
        let mut j = i;
        if is_rtl_letter(&row[i]) {
            while j + 1 < range.end && is_rtl_letter(&row[j + 1]) && map[j + 1] + 1 == map[j] {
                j += 1;
            }
        }
        if j > i {
            order.extend((i..=j).rev());
        } else {
            order.push(i);
        }
        i = j + 1;
    }
    order
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bidi_cell(text: &str) -> Cell {
        Cell {
            text: text.into(),
            ..Default::default()
        }
    }

    fn bidi_texts(cells: &[Cell]) -> Vec<String> {
        cells.iter().map(|c| c.text.clone()).collect()
    }

    #[test]
    fn bidi_row_reverses_pure_hebrew() {
        let row: Vec<_> = "שלום".chars().map(|c| bidi_cell(&c.to_string())).collect();
        let BidiRow { cells: out, map, .. } = bidi_row(&row).expect("a Hebrew row moves");
        assert_eq!(map, vec![3, 2, 1, 0]);
        assert_eq!(bidi_texts(&out), vec!["ם", "ו", "ל", "ש"]);
    }

    #[test]
    fn bidi_row_keeps_latin_and_digits_left_to_right_around_hebrew() {
        let row: Vec<_> = "abc שלום 12".chars().map(|c| bidi_cell(&c.to_string())).collect();
        let BidiRow { cells: out, map, .. } = bidi_row(&row).expect("mixed row moves its Hebrew run");
        // The space and the digits after Hebrew resolve to the right-to-left run (UAX#9 N1),
        // so "שלום 12" displays as "12 םולש".
        assert_eq!(map, vec![0, 1, 2, 3, 9, 10, 8, 7, 6, 5, 4]);
        assert_eq!(
            bidi_texts(&out),
            vec!["a", "b", "c", " ", "1", "2", " ", "ם", "ו", "ל", "ש"]
        );
    }

    #[test]
    fn bidi_row_never_moves_box_drawing_cells() {
        let row: Vec<_> = "שלום│ab".chars().map(|c| bidi_cell(&c.to_string())).collect();
        let BidiRow { cells: out, map, .. } = bidi_row(&row).expect("the Hebrew paragraph moves");
        assert_eq!(
            map,
            vec![3, 2, 1, 0, 4, 5, 6],
            "the box cell keeps its column and the Latin paragraph stays"
        );
        assert_eq!(bidi_texts(&out), vec!["ם", "ו", "ל", "ש", "│", "a", "b"]);
    }

    #[test]
    fn bidi_row_mirrors_brackets_between_right_to_left_letters() {
        let row: Vec<_> = "א(ב)ג".chars().map(|c| bidi_cell(&c.to_string())).collect();
        let BidiRow { cells: out, map, .. } = bidi_row(&row).expect("a Hebrew row moves");
        assert_eq!(map, vec![4, 3, 2, 1, 0]);
        assert_eq!(
            bidi_texts(&out),
            vec!["ג", "(", "ב", ")", "א"],
            "brackets in a right-to-left run are mirrored"
        );
    }

    #[test]
    fn bidi_row_moves_a_wide_cell_with_its_tail() {
        let mut wide = bidi_cell("（");
        wide.wide = true;
        let row = vec![bidi_cell("א"), wide, bidi_cell(""), bidi_cell("ב")];
        let BidiRow { cells: out, map, .. } = bidi_row(&row).expect("the right-to-left run moves");
        assert_eq!(map, vec![3, 1, 2, 0], "the wide head and its empty tail move together");
        assert_eq!(bidi_texts(&out), vec!["ב", "（", "", "א"]);
        assert!(out[1].wide, "the head keeps its wide flag");
    }

    #[test]
    fn bidi_row_returns_none_for_ascii_rows() {
        let row: Vec<_> = "abc 123".chars().map(|c| bidi_cell(&c.to_string())).collect();
        assert!(bidi_row(&row).is_none());
    }

    fn bidi_cells(text: &str) -> Vec<Cell> {
        text.chars().map(|c| bidi_cell(&c.to_string())).collect()
    }

    #[test]
    fn bidi_shift_x_maps_the_pointer_to_the_logical_cell() {
        // "אבגד" shows as "דגבא": visual column 0 holds logical column 3.
        let row = bidi_cells("אבגד");
        assert_eq!(bidi_shift_x(&row, 5.0, 10.0, false), 35.0);
        assert_eq!(bidi_shift_x(&row, 35.0, 10.0, false), 5.0);
        // The place inside the cell is kept, up to its last pixel (no clamping needed).
        assert_eq!(bidi_shift_x(&row, 9.75, 10.0, false), 39.75);
        assert_eq!(bidi_shift_x(&row, 39.75, 10.0, false), 9.75);
    }

    #[test]
    fn bidi_drag_includes_both_rtl_endpoints() {
        let mut vt = crate::vt::tests::engine(30, 1);
        vt.write("SEL: אבגדה וזחטי כלמנס".as_bytes());
        let row = vt.viewport_row(0).unwrap();
        for (step, x) in [(crate::vt::Select::Press, 208.0), (crate::vt::Select::Drag, 182.0)] {
            let x = bidi_shift_x(&row, x, 10.0, true);
            vt.select(step, (x / 10.0) as u16, 0, x, 5.0, 10.0, 10.0);
        }
        assert_eq!(vt.selection_text().as_deref(), Some("בגד"));

        // An RTL cell can keep its column and still have reversed edges.
        let row = bidi_cells("a א b");
        assert_eq!(bidi_shift_x(&row, 22.0, 10.0, true), 28.0);
        assert_eq!(bidi_shift_x(&row, 30.0, 10.0, true), 30.0);
        assert!(bidi_shift_x(&row, 20.0, 10.0, true) < 30.0);
    }

    #[test]
    fn bidi_shift_x_keeps_fractional_width_rtl_edges_in_the_logical_cell() {
        let row = bidi_cells("אבגדהוזחטי");
        let cell_w = 8.4_f32;
        // Visual column 5 holds logical column 4 at this exact pixel boundary.
        let x = bidi_shift_x(&row, 42.0, cell_w, true);
        assert_eq!((x / cell_w) as usize, 4);
    }

    #[test]
    fn bidi_shift_x_leaves_other_pointers_alone() {
        assert_eq!(bidi_shift_x(&bidi_cells("abcd"), 5.0, 10.0, false), 5.0);
        // Past the last cell of a Hebrew row (padding) nothing maps.
        assert_eq!(bidi_shift_x(&bidi_cells("אבגד"), 45.0, 10.0, false), 45.0);
        assert_eq!(bidi_shift_x(&bidi_cells("אבגד"), -1.0, 10.0, false), -1.0);
    }

    /// Lays out `input` (one cell per char) and returns the visual text, after
    /// checking the map is a permutation of the columns.
    fn bidi_visual(input: &str) -> String {
        let row = bidi_cells(input);
        match bidi_row(&row) {
            Some(BidiRow { cells: out, map, .. }) => {
                let mut sorted = map.clone();
                sorted.sort_unstable();
                assert!(
                    sorted.iter().enumerate().all(|(i, &v)| i == v),
                    "{input}: map is a permutation"
                );
                bidi_texts(&out).concat()
            }
            None => input.to_string(),
        }
    }

    #[test]
    fn bidi_row_numbers_and_mixed_runs_follow_uax9() {
        assert_eq!(bidi_visual("abc אבג 123"), "abc 123 גבא");
        assert_eq!(bidi_visual("abc שלום 123 עולם xyz"), "abc םלוע 123 םולש xyz");
        assert_eq!(bidi_visual("קובץ config.toml לא נמצא"), "ץבוק config.toml אצמנ אל");
        assert_eq!(bidi_visual("אב 12"), "12 בא");
        assert_eq!(bidi_visual("שלום     "), "םולש     ");
        assert_eq!(bidi_visual("א 12 ב"), "ב 12 א");
        assert_eq!(bidi_visual("س ١٢"), "١٢ س");
    }

    #[test]
    fn bidi_row_keeps_combining_marks_on_their_base_cell() {
        let row: Vec<_> = ["a", " ", "שָׁ", "לוֹ", "ם"].iter().map(|t| bidi_cell(t)).collect();
        let BidiRow { cells: out, .. } = bidi_row(&row).expect("hebrew moves");
        assert_eq!(bidi_texts(&out), vec!["a", " ", "ם", "לוֹ", "שָׁ"]);
        let row: Vec<_> = ["x", " ", "بِ", "سْ", "م"].iter().map(|t| bidi_cell(t)).collect();
        let BidiRow { cells: out, .. } = bidi_row(&row).expect("arabic moves");
        assert_eq!(bidi_texts(&out), vec!["x", " ", "م", "سْ", "بِ"]);
    }

    #[test]
    fn bidi_row_wide_graphemes_keep_head_then_tail() {
        let mut emoji = bidi_cell("😀");
        emoji.wide = true;
        let row = vec![bidi_cell("א"), emoji, bidi_cell(""), bidi_cell("ב")];
        let BidiRow { cells: out, map, .. } = bidi_row(&row).expect("reordered");
        assert_eq!(bidi_texts(&out), vec!["ב", "😀", "", "א"]);
        assert_eq!(map, vec![3, 1, 2, 0]);

        let mut cjk = bidi_cell("中");
        cjk.wide = true;
        let row = vec![cjk, bidi_cell(""), bidi_cell(" "), bidi_cell("א"), bidi_cell("ב")];
        let BidiRow { cells: out, .. } = bidi_row(&row).expect("reordered");
        assert_eq!(bidi_texts(&out), vec!["中", "", " ", "ב", "א"]);
    }

    #[test]
    fn bidi_row_mirrors_more_brackets_and_splits_at_box_frames() {
        assert_eq!(bidi_visual("(שלום)"), "(םולש)");
        assert_eq!(bidi_visual("א (ב) ג"), "ג (ב) א");
        assert_eq!(bidi_visual("א «ב» ג"), "ג «ב» א");
        assert_eq!(bidi_visual("│ שלום │ עולם │"), "│ םולש │ םלוע │");
        assert_eq!(bidi_visual("─אב─גד─"), "─בא─דג─");
    }

    #[test]
    fn bidi_row_leaves_rows_without_rtl_text_untouched() {
        for input in ["abc 123 xyz", "中文 テスト", "┌──┐ │ab│ └──┘", "café ñ"] {
            assert!(bidi_row(&bidi_cells(input)).is_none(), "{input}");
        }
    }

    #[test]
    fn bidi_row_explicit_formatting_characters_follow_uax9() {
        assert_eq!(bidi_visual("x\u{202E}ab\u{202C}y"), "x\u{202E}\u{202C}bay");
        assert_eq!(bidi_visual("a \u{2067}אב\u{2069} c"), "a \u{2067}בא\u{2069} c");
        assert_eq!(bidi_visual("ab\u{200F}cd"), "ab\u{200F}cd");
    }

    #[test]
    fn bidi_row_keeps_a_leading_orphan_tail_cell() {
        let row = vec![bidi_cell(""), bidi_cell("א"), bidi_cell("ב")];
        let BidiRow { cells: out, .. } = bidi_row(&row).expect("reordered");
        assert_eq!(bidi_texts(&out), vec!["", "ב", "א"]);
    }

    #[test]
    fn bidi_shift_x_keeps_a_wide_cell_whole() {
        let mut wide = bidi_cell("（");
        wide.wide = true;
        let row = vec![bidi_cell("א"), wide, bidi_cell(""), bidi_cell("ב")];
        // Visual order is ב, wide head, wide tail, א: the tail stays right of its head.
        assert_eq!(bidi_shift_x(&row, 15.0, 10.0, false), 15.0, "the wide head");
        assert_eq!(bidi_shift_x(&row, 25.0, 10.0, false), 25.0, "the wide tail");
        assert_eq!(bidi_shift_x(&row, 5.0, 10.0, false), 35.0);
        assert_eq!(bidi_shift_x(&row, 35.0, 10.0, false), 5.0);
    }

    #[test]
    fn bidi_visual_runs_follow_a_logical_range() {
        let row = bidi_cells("abc שלום 12");
        let BidiRow { map, .. } = bidi_row(&row).unwrap();
        // Logical 4..=7 ("שלום") shows reversed in one run; logical 3..=5 splits around it.
        assert_eq!(bidi_visual_runs(&map, 4, 7), vec![(7, 10)]);
        assert_eq!(bidi_visual_runs(&map, 3, 5), vec![(3, 3), (9, 10)]);
    }

    #[test]
    fn bidi_shaping_order_puts_arabic_letters_in_reading_order() {
        let row = bidi_cells("سلام");
        let BidiRow { cells: visual, map, .. } = bidi_row(&row).unwrap();
        // The cells show reversed; the shaper still gets the word as typed, so letters join.
        let order = bidi_shaping_order(&visual, 0..4, Some(&map));
        assert_eq!(order, vec![3, 2, 1, 0]);
        let shaped: String = order.iter().map(|&i| visual[i].text.as_str()).collect();
        assert_eq!(shaped, "سلام");
    }

    #[test]
    fn bidi_shaping_order_stops_at_neutral_and_left_to_right_cells() {
        let row = bidi_cells("سلام (دنیا) ab");
        let BidiRow { cells: visual, map, .. } = bidi_row(&row).unwrap();
        let order = bidi_shaping_order(&visual, 0..visual.len(), Some(&map));
        let shaped: String = order.iter().map(|&i| visual[i].text.as_str()).collect();
        // The brackets keep the visual order (and their mirrored form); only letter stretches turn.
        assert!(shaped.contains("سلام"), "{shaped}");
        assert!(shaped.contains("دنیا"), "{shaped}");
        assert_eq!(order.len(), visual.len());
        let mut sorted = order.clone();
        sorted.sort_unstable();
        assert_eq!(
            sorted,
            (0..visual.len()).collect::<Vec<_>>(),
            "every cell goes to the shaper once"
        );
        assert_eq!(bidi_shaping_order(&visual, 2..4, None), vec![2, 3]);
    }

    #[test]
    fn bidi_viewport_row_reads_cells_for_the_pointer_map() {
        let mut vt = crate::vt::tests::engine(10, 2);
        vt.write("\r\nאבגד".as_bytes());
        let row = vt.viewport_row(1).expect("row 1 exists");
        assert_eq!(row.len(), 10);
        assert_eq!(bidi_texts(&row[..4]), vec!["א", "ב", "ג", "ד"]);
        assert_eq!(
            bidi_shift_x(&row, 5.0, 10.0, false),
            35.0,
            "column 0 of the bottom row is logical column 3"
        );
        assert_eq!(
            bidi_shift_x(&vt.viewport_row(0).unwrap(), 5.0, 10.0, false),
            5.0,
            "a blank row is unchanged"
        );
        assert!(vt.viewport_row(2).is_none());
    }
}
