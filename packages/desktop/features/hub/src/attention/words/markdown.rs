//! Serializes kept leading-word pieces back to valid Markdown so cut items render through the same Markdown renderer as
//! uncut items, keeping text selection, links and code-block copy buttons working before "Show more" is pressed.

use std::ops::Range;

use rune_kit::markdown::{Inline, Style};

use super::Piece;

pub(super) fn pieces_to_markdown(pieces: &[Piece]) -> String {
    let mut out = String::new();
    let mut prev_bullet = false;
    for piece in pieces {
        let is_bullet = matches!(piece, Piece::Bullet { .. });
        if !out.is_empty() {
            out.push_str(if prev_bullet && is_bullet { "\n" } else { "\n\n" });
        }
        match piece {
            Piece::Heading { level: 0, inline } | Piece::Para(inline) => {
                render_inline(inline, 0..inline.text.len(), true, &mut out);
            }
            Piece::Heading { level, inline } => {
                out.extend(std::iter::repeat_n('#', (*level).clamp(1, 6) as usize));
                out.push(' ');
                render_inline(inline, 0..inline.text.len(), true, &mut out);
            }
            Piece::Bullet { mark, inline } => {
                out.push_str(mark);
                out.push(' ');
                render_inline(inline, 0..inline.text.len(), true, &mut out);
            }
            Piece::Code { diff, text } => {
                let ticks = max_backtick_run(text).max(2) + 1;
                out.extend(std::iter::repeat_n('`', ticks));
                if *diff {
                    out.push_str("diff");
                }
                out.push('\n');
                out.push_str(text);
                out.push('\n');
                out.extend(std::iter::repeat_n('`', ticks));
            }
            Piece::Rule => out.push_str("---"),
        }
        prev_bullet = is_bullet;
    }
    out
}

fn render_inline(inline: &Inline, range: Range<usize>, allow_links: bool, out: &mut String) {
    if range.start >= range.end {
        return;
    }
    if allow_links {
        let mut links: Vec<(usize, usize, &str)> = inline
            .links
            .iter()
            .filter_map(|(s, e, url)| {
                let s = (*s).clamp(range.start, range.end);
                let e = (*e).clamp(s, range.end);
                (s < e).then_some((s, e, url.as_str()))
            })
            .collect();
        links.sort_by_key(|&(s, e, _)| (s, e));
        if !links.is_empty() {
            let mut pos = range.start;
            for (ls, le, url) in links {
                let ls = ls.max(pos);
                if ls >= le {
                    continue;
                }
                if ls > pos {
                    render_inline(inline, pos..ls, false, out);
                }
                out.push('[');
                render_inline(inline, ls..le, false, out);
                out.push_str("](");
                if url.chars().any(|c| c.is_whitespace() || matches!(c, '(' | ')')) {
                    out.push('<');
                    out.push_str(url);
                    out.push('>');
                } else {
                    out.push_str(url);
                }
                out.push(')');
                pos = le;
            }
            if pos < range.end {
                render_inline(inline, pos..range.end, false, out);
            }
            return;
        }
    }

    let mut codes: Vec<(usize, usize)> = inline
        .spans
        .iter()
        .filter_map(|&(s, e, style)| {
            if style != Style::Code {
                return None;
            }
            let s = (s as usize).clamp(range.start, range.end);
            let e = (e as usize).clamp(s, range.end);
            (s < e).then_some((s, e))
        })
        .collect();
    codes.sort_by_key(|&(s, e)| (s, e));
    let mut pos = range.start;
    for (cs, ce) in codes {
        let cs = cs.max(pos);
        if cs >= ce {
            continue;
        }
        if cs > pos {
            render_styled_runs(inline, pos..cs, out);
        }
        let code = strip_code_pad(inline, cs..ce);
        if !code.is_empty() {
            push_inline_code(&code, out);
        }
        pos = ce;
    }
    if pos < range.end {
        render_styled_runs(inline, pos..range.end, out);
    }
}

fn span_boundaries(inline: &Inline, range: Range<usize>, include: impl Fn(Style) -> bool) -> Vec<usize> {
    let mut bounds = vec![range.start, range.end];
    for &(s, e, style) in &inline.spans {
        if include(style) {
            let s = (s as usize).clamp(range.start, range.end);
            let e = (e as usize).clamp(s, range.end);
            if inline.text.is_char_boundary(s) {
                bounds.push(s);
            }
            if inline.text.is_char_boundary(e) {
                bounds.push(e);
            }
        }
    }
    bounds.sort_unstable();
    bounds.dedup();
    bounds
}

fn strip_code_pad(inline: &Inline, range: Range<usize>) -> String {
    let bounds = span_boundaries(inline, range, |s| s == Style::CodePad);
    let mut out = String::new();
    for pair in bounds.windows(2) {
        let (a, b) = (pair[0], pair[1]);
        let is_pad = inline
            .spans
            .iter()
            .any(|&(s, e, style)| style == Style::CodePad && (s as usize) <= a && b <= (e as usize));
        if a < b && !is_pad {
            out.push_str(&inline.text[a..b]);
        }
    }
    out
}

fn render_styled_runs(inline: &Inline, range: Range<usize>, out: &mut String) {
    let bounds = span_boundaries(inline, range, |s| {
        matches!(s, Style::Strong | Style::Em | Style::Strike | Style::CodePad)
    });
    for pair in bounds.windows(2) {
        let (a, b) = (pair[0], pair[1]);
        if a >= b {
            continue;
        }
        let (mut strong, mut em, mut strike, mut pad) = (false, false, false, false);
        for &(s, e, style) in &inline.spans {
            if (s as usize) <= a && b <= (e as usize) {
                match style {
                    Style::Strong => strong = true,
                    Style::Em => em = true,
                    Style::Strike => strike = true,
                    Style::CodePad => pad = true,
                    _ => {}
                }
            }
        }
        if pad {
            continue;
        }
        let slice = &inline.text[a..b];
        if !strong && !em && !strike {
            push_escaped_md(slice, out);
            continue;
        }
        let lead_len = slice.len() - slice.trim_start().len();
        let trimmed = &slice[lead_len..];
        let core = trimmed.trim_end();
        let trail = &trimmed[core.len()..];
        out.push_str(&slice[..lead_len]);
        if !core.is_empty() {
            if strike {
                out.push_str("~~");
            }
            if strong {
                out.push_str("**");
            }
            if em {
                out.push('*');
            }
            push_escaped_md(core, out);
            if em {
                out.push('*');
            }
            if strong {
                out.push_str("**");
            }
            if strike {
                out.push_str("~~");
            }
        }
        out.push_str(trail);
    }
}

fn push_inline_code(code: &str, out: &mut String) {
    let ticks = max_backtick_run(code) + 1;
    let pad = code.starts_with('`')
        || code.ends_with('`')
        || (code.starts_with(' ') && code.ends_with(' ') && code.bytes().any(|b| b != b' '));
    out.extend(std::iter::repeat_n('`', ticks));
    if pad {
        out.push(' ');
    }
    out.push_str(code);
    if pad {
        out.push(' ');
    }
    out.extend(std::iter::repeat_n('`', ticks));
}

fn push_escaped_md(text: &str, out: &mut String) {
    for ch in text.chars() {
        if matches!(ch, '\\' | '`' | '*' | '_' | '[' | ']' | '~') {
            out.push('\\');
        }
        out.push(ch);
    }
}

fn max_backtick_run(text: &str) -> usize {
    let (mut best, mut cur) = (0, 0);
    for b in text.bytes() {
        if b == b'`' {
            cur += 1;
            best = best.max(cur);
        } else {
            cur = 0;
        }
    }
    best
}
