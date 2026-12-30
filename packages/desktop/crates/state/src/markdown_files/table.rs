//! Rewrites simple HTML `<table>` blocks (rows and plain cells, with optional `<thead>`/`<tbody>`/`<tfoot>` and
//! `<colgroup>`) into GFM pipe tables via fine-grained raw-byte [`HtmlEdit`]s so cell inline tags, images, Find, and
//! comments stay aligned with raw offsets. Tables with `rowspan`, `colspan`, nested tables, or block elements inside
//! cells are left untouched.

use std::ops::Range;

use super::html::{HtmlEdit, RawTag, attr_span, block_sep, scan_raw_tag};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Align {
    None,
    Left,
    Center,
    Right,
}

impl Align {
    fn delimiter(self) -> &'static str {
        match self {
            Self::None => "---",
            Self::Left => ":---",
            Self::Center => ":---:",
            Self::Right => "---:",
        }
    }
}

struct Cell {
    inner: Range<usize>,
    align: Align,
}

struct Row {
    cells: Vec<Cell>,
}

/// If `block[open.start..]` holds a simple `<table>...</table>` without `rowspan`, `colspan`, nested tables, or
/// multi-block cells, appends fine-grained [`HtmlEdit`]s turning it into a GFM pipe table and returns the byte offset
/// right after `</table>`. Returns `None` without modifying `edits` otherwise.
pub(super) fn rewrite_table(block: &str, open: Range<usize>, edits: &mut Vec<HtmlEdit>) -> Option<usize> {
    let close = find_table_close(block, open.end)?;
    let rows = parse_rows(block, open.end, close.start)?;
    let cols = rows.iter().map(|row| row.cells.len()).max().unwrap_or(0);
    if rows.is_empty() || cols == 0 {
        return None;
    }

    let aligns: Vec<Align> = (0..cols)
        .map(|col| {
            let head = rows[0].cells.get(col).map_or(Align::None, |cell| cell.align);
            if head != Align::None {
                return head;
            }
            rows.get(1)
                .and_then(|row| row.cells.get(col))
                .map_or(Align::None, |cell| cell.align)
        })
        .collect();

    let mut cursor = open.start;
    let mut pending = String::new();
    for (row_idx, row) in rows.iter().enumerate() {
        if row_idx > 0 {
            pending.push('\n');
        }
        pending.push('|');
        for col in 0..cols {
            pending.push(' ');
            if let Some(cell) = row.cells.get(col)
                && cell.inner.start < cell.inner.end
            {
                edits.push(HtmlEdit::new(cursor..cell.inner.start, std::mem::take(&mut pending)));
                emit_cell_escapes(block, cell.inner.clone(), edits);
                cursor = cell.inner.end;
            }
            pending.push_str(" |");
        }
        if row_idx == 0 {
            pending.push_str("\n|");
            for align in &aligns {
                pending.push(' ');
                pending.push_str(align.delimiter());
                pending.push_str(" |");
            }
        }
    }
    pending.push_str(block_sep(&block[close.end..]));
    edits.push(HtmlEdit::new(cursor..close.end, pending));
    Some(close.end)
}

fn skip_ws(block: &str, mut pos: usize, limit: usize) -> usize {
    let bytes = block.as_bytes();
    while pos < limit && bytes[pos].is_ascii_whitespace() {
        pos += 1;
    }
    pos
}

/// Finds the closing `</table>` without allowing any nested `<table>` inside it.
fn find_table_close(block: &str, mut pos: usize) -> Option<Range<usize>> {
    let bytes = block.as_bytes();
    while pos < bytes.len() {
        if bytes[pos] == b'<'
            && let Some(tag) = scan_raw_tag(&block[pos..], false)
        {
            match tag {
                RawTag::Comment(len) => pos += len,
                RawTag::Element { len, name, closing, .. } => {
                    if name.eq_ignore_ascii_case("table") {
                        return closing.then_some(pos..pos + len);
                    }
                    pos += len;
                }
            }
        } else {
            pos += 1;
        }
    }
    None
}

fn find_matching_raw_close(slice: &str, mut pos: usize, wanted: &str) -> Option<Range<usize>> {
    let (bytes, mut depth) = (slice.as_bytes(), 1usize);
    while pos < bytes.len() {
        if bytes[pos] == b'<'
            && let Some(tag) = scan_raw_tag(&slice[pos..], false)
        {
            match tag {
                RawTag::Comment(len) => pos += len,
                RawTag::Element {
                    len,
                    name,
                    closing,
                    self_closing,
                    ..
                } => {
                    if name.eq_ignore_ascii_case(wanted) && !self_closing {
                        if closing {
                            depth -= 1;
                            if depth == 0 {
                                return Some(pos..pos + len);
                            }
                        } else {
                            depth += 1;
                        }
                    }
                    pos += len;
                }
            }
        } else {
            pos += 1;
        }
    }
    None
}

fn skip_colgroup(block: &str, mut pos: usize, limit: usize) -> Option<usize> {
    while pos < limit {
        pos = skip_ws(block, pos, limit);
        if pos >= limit {
            return None;
        }
        match scan_raw_tag(&block[pos..limit], false)? {
            RawTag::Comment(len) => pos += len,
            RawTag::Element {
                len,
                name: "colgroup",
                closing: true,
                ..
            } => return Some(pos + len),
            RawTag::Element {
                len,
                name: "col",
                closing: false,
                ..
            } => pos += len,
            _ => return None,
        }
    }
    None
}

fn parse_rows(block: &str, mut pos: usize, limit: usize) -> Option<Vec<Row>> {
    let mut rows = Vec::new();
    let mut section: Option<&str> = None;
    while pos < limit {
        pos = skip_ws(block, pos, limit);
        if pos >= limit {
            break;
        }
        match scan_raw_tag(&block[pos..limit], false)? {
            RawTag::Comment(len) => pos += len,
            RawTag::Element {
                len,
                name: "colgroup",
                closing: false,
                self_closing,
                ..
            } => {
                pos = if self_closing {
                    pos + len
                } else {
                    skip_colgroup(block, pos + len, limit)?
                };
            }
            RawTag::Element {
                len,
                name: "col",
                closing: false,
                ..
            } => pos += len,
            RawTag::Element {
                len,
                name: name @ ("thead" | "tbody" | "tfoot"),
                closing: false,
                self_closing: false,
                ..
            } if section.is_none() => {
                section = Some(name);
                pos += len;
            }
            RawTag::Element {
                len,
                name,
                closing: true,
                ..
            } if section == Some(name) => {
                section = None;
                pos += len;
            }
            RawTag::Element {
                len,
                name: "tr",
                closing: false,
                self_closing: false,
                ..
            } => {
                let (cells, next) = parse_row(block, pos + len, limit)?;
                rows.push(Row { cells });
                pos = next;
            }
            _ => return None,
        }
    }
    if section.is_some() {
        return None;
    }
    Some(rows)
}

fn parse_row(block: &str, mut pos: usize, limit: usize) -> Option<(Vec<Cell>, usize)> {
    let mut cells = Vec::new();
    while pos < limit {
        pos = skip_ws(block, pos, limit);
        if pos >= limit {
            return None;
        }
        match scan_raw_tag(&block[pos..limit], false)? {
            RawTag::Comment(len) => pos += len,
            RawTag::Element {
                len,
                name: "tr",
                closing: true,
                ..
            } => return Some((cells, pos + len)),
            RawTag::Element {
                len,
                name: name @ ("th" | "td"),
                closing: false,
                self_closing,
                attrs,
            } => {
                let abs_attrs = (pos + attrs.start)..(pos + attrs.end);
                if attr_span(block, abs_attrs.clone(), "rowspan").is_some()
                    || attr_span(block, abs_attrs.clone(), "colspan").is_some()
                {
                    return None;
                }
                let align = cell_align(block, abs_attrs);
                if self_closing {
                    cells.push(Cell { inner: pos..pos, align });
                    pos += len;
                } else {
                    let (inner, next) = scan_cell(block, pos + len, limit, name)?;
                    cells.push(Cell { inner, align });
                    pos = next;
                }
            }
            _ => return None,
        }
    }
    None
}

fn parse_align_word(word: &str) -> Align {
    let trimmed = word.trim();
    if trimmed.eq_ignore_ascii_case("left") {
        Align::Left
    } else if trimmed.eq_ignore_ascii_case("center") {
        Align::Center
    } else if trimmed.eq_ignore_ascii_case("right") {
        Align::Right
    } else {
        Align::None
    }
}

fn cell_align(block: &str, attrs: Range<usize>) -> Align {
    if let Some((_, val)) = attr_span(block, attrs.clone(), "align") {
        let align = parse_align_word(&val);
        if align != Align::None {
            return align;
        }
    }
    if let Some((_, style)) = attr_span(block, attrs, "style") {
        for decl in style.split(';') {
            if let Some((prop, val)) = decl.split_once(':')
                && prop.trim().eq_ignore_ascii_case("text-align")
            {
                let align = parse_align_word(val);
                if align != Align::None {
                    return align;
                }
            }
        }
    }
    Align::None
}

fn is_block_in_cell(name: &str) -> bool {
    const BLOCKS: &[&str] = &[
        "table",
        "thead",
        "tbody",
        "tfoot",
        "tr",
        "td",
        "th",
        "caption",
        "ul",
        "ol",
        "li",
        "pre",
        "blockquote",
        "details",
        "hr",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
    ];
    BLOCKS.iter().any(|tag| name.eq_ignore_ascii_case(tag))
}

fn is_block_wrapper(name: &str) -> bool {
    name.eq_ignore_ascii_case("p") || name.eq_ignore_ascii_case("div") || name.eq_ignore_ascii_case("center")
}

/// Allows a single lowercase `<p>`, `<div>`, or `<center>` around the whole cell, but rejects cells with more than
/// one block part (such as `<p>Before</p><p>After</p>` or `Before<div>After</div>`).
fn has_multiple_block_parts(raw: &str) -> bool {
    let mut cur = raw.trim_matches(|c: char| c.is_ascii_whitespace());
    loop {
        let Some(RawTag::Element {
            len,
            name: name @ ("p" | "div" | "center"),
            closing: false,
            self_closing: false,
            ..
        }) = scan_raw_tag(cur, false)
        else {
            break;
        };
        let Some(close) = find_matching_raw_close(cur, len, name) else {
            return true;
        };
        if !cur[close.end..]
            .trim_matches(|c: char| c.is_ascii_whitespace())
            .is_empty()
        {
            return true;
        }
        cur = cur[len..close.start].trim_matches(|c: char| c.is_ascii_whitespace());
    }
    let bytes = cur.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<'
            && let Some(tag) = scan_raw_tag(&cur[i..], false)
        {
            match tag {
                RawTag::Comment(len) => i += len,
                RawTag::Element { len, name, .. } => {
                    if is_block_wrapper(name) {
                        return true;
                    }
                    i += len;
                }
            }
        } else {
            i += 1;
        }
    }
    false
}

fn has_cell_block_markdown(raw: &str) -> bool {
    let trimmed = raw.trim_matches(|c: char| c.is_ascii_whitespace());
    trimmed.lines().any(|line| {
        let s = line.trim_start_matches([' ', '\t']);
        s.is_empty() || s.starts_with("```") || s.starts_with("~~~")
    })
}

fn scan_cell(block: &str, start: usize, limit: usize, tag_name: &str) -> Option<(Range<usize>, usize)> {
    let bytes = block.as_bytes();
    let mut pos = start;
    while pos < limit {
        if bytes[pos] == b'<'
            && let Some(tag) = scan_raw_tag(&block[pos..limit], false)
        {
            match tag {
                RawTag::Comment(len) => pos += len,
                RawTag::Element { len, name, closing, .. } => {
                    if closing && name == tag_name {
                        let raw = &block[start..pos];
                        if has_cell_block_markdown(raw) || has_multiple_block_parts(raw) {
                            return None;
                        }
                        let trim_start = raw.len() - raw.trim_start_matches(|c: char| c.is_ascii_whitespace()).len();
                        let trim_end = raw.trim_end_matches(|c: char| c.is_ascii_whitespace()).len();
                        let inner = if trim_start < trim_end {
                            (start + trim_start)..(start + trim_end)
                        } else {
                            start..start
                        };
                        return Some((inner, pos + len));
                    }
                    if is_block_in_cell(name) {
                        return None;
                    }
                    pos += len;
                }
            }
        } else {
            pos += 1;
        }
    }
    None
}

fn emit_cell_escapes(block: &str, inner: Range<usize>, edits: &mut Vec<HtmlEdit>) {
    let bytes = block.as_bytes();
    let mut i = inner.start;
    while i < inner.end {
        if bytes[i] == b'|' {
            let backslashes = bytes[inner.start..i].iter().rev().take_while(|&&b| b == b'\\').count();
            if backslashes.is_multiple_of(2) {
                edits.push(HtmlEdit::new(i..i + 1, "\\|"));
            }
            i += 1;
        } else if bytes[i] == b'\n' || bytes[i] == b'\r' {
            let mut start = i;
            while start > inner.start && matches!(bytes[start - 1], b' ' | b'\t') {
                start -= 1;
            }
            let mut end = i + 1;
            while end < inner.end && matches!(bytes[end], b'\r' | b'\n' | b' ' | b'\t') {
                end += 1;
            }
            edits.push(HtmlEdit::new(start..end, " "));
            i = end;
        } else {
            i += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::markdown_files::html::{apply_html_edits, html_edits};
    use crate::markdown_files::index;

    fn normalized(src: &str) -> String {
        apply_html_edits(src, &html_edits(src)).0
    }

    #[test]
    fn converts_simple_html_tables_with_sections_inline_tags_alignment_and_pipes() {
        let src = concat!(
            "<table>\n",
            "  <colgroup><col><col></colgroup>\n",
            "  <thead>\n",
            "    <tr><th align=\"left\">Setting</th><th style=\"text-align: right\">Value</th></tr>\n",
            "  </thead>\n",
            "  <tbody>\n",
            "    <tr><td>Cutoff</td><td><b>15:00</b> (<a href=\"docs/rules.md\">rules</a>)</td></tr>\n",
            "    <tr><td>Fee | Tax</td><td><code>£4</code><br/><i>flat</i></td></tr>\n",
            "    <tr><td>Logo</td><td><img src=\"logo.png\" alt=\"Logo\"></td></tr>\n",
            "  </tbody>\n",
            "</table>\n",
            "After\n",
        );
        let out = normalized(src);
        assert_eq!(
            out,
            concat!(
                "| Setting | Value |\n",
                "| :--- | ---: |\n",
                "| Cutoff | **15:00** ([rules](docs/rules.md)) |\n",
                "| Fee \\| Tax | `£4`<br/>*flat* |\n",
                "| Logo | ![Logo](logo.png) |\n\n",
                "After\n",
            )
        );
        let idx = index(src);
        assert_eq!(idx.images.len(), 1);
        assert!(idx.images[0].in_table);
        assert_eq!(idx.images[0].src, "logo.png");
        assert_eq!(idx.images[0].alt, "Logo");
        assert_eq!(&src[idx.images[0].range.clone()], "<img src=\"logo.png\" alt=\"Logo\">");
    }

    #[test]
    fn handles_headerless_tables_empty_or_short_rows_multiline_cells_and_div_wrappers() {
        let src = concat!(
            "<div>\n",
            "    <table>\n",
            "      <tr><td align=\"center\">Before</td><td>After</td></tr>\n",
            "      <tr><td>\n        Line 1\n        Line 2\n      </td><td></td></tr>\n",
            "      <tr><td>Only one</td></tr>\n",
            "    </table>\n",
            "</div>\n",
        );
        let out = normalized(src);
        assert!(
            out.contains("| Before | After |\n| :---: | --- |\n| Line 1 Line 2 |  |\n| Only one |  |"),
            "{out}"
        );
    }

    #[test]
    fn accepts_one_block_wrapper_around_a_cell_and_leaves_multi_block_cells_raw() {
        let single_wrap = concat!(
            "<table>\n",
            "  <tr><th>Col</th><th>Note</th></tr>\n",
            "  <tr><td><p>Plain</p></td><td><div><b>Wrapped</b> text</div></td></tr>\n",
            "</table>\n",
        );
        assert_eq!(
            normalized(single_wrap),
            "| Col | Note |\n| --- | --- |\n| Plain | **Wrapped** text |\n"
        );

        let multi_block_cases = [
            "<table><tr><td><p>Before</p><p>After</p></td></tr></table>\n",
            "<table><tr><td><div>Before</div><div>After</div></td></tr></table>\n",
            "<table><tr><td><div><p>Before</p><p>After</p></div></td></tr></table>\n",
            "<table><tr><td>Before<div>After</div></td></tr></table>\n",
            "<table><tr><td><p>Before</p>After</td></tr></table>\n",
        ];
        for src in multi_block_cases {
            assert!(html_edits(src).is_empty(), "expected untouched: {src:?}");
        }
    }

    #[test]
    fn leaves_rowspan_colspan_nested_tables_block_cells_and_fenced_tables_untouched() {
        let cases = [
            "<table><tr><th colspan=\"2\">Wide</th></tr><tr><td>A</td><td>B</td></tr></table>\n",
            "<table><tr><td rowspan=\"2\">Tall</td><td>A</td></tr><tr><td>B</td></tr></table>\n",
            "<table><tr><td><table><tr><td>Inner</td></tr></table></td></tr></table>\n",
            "<table><tr><td><TABLE><tr><td>Upper</td></tr></TABLE></td></tr></table>\n",
            "<table><tr><td><ul><li>Item</li></ul></td></tr></table>\n",
            "<table><tr><td><pre>code</pre></td></tr></table>\n",
            "<table><tr><td>Unclosed\n",
            "```html\n<table><tr><th>A</th></tr><tr><td>1</td></tr></table>\n```\n",
        ];
        for src in cases {
            assert!(html_edits(src).is_empty(), "expected untouched: {src:?}");
        }
    }
}
