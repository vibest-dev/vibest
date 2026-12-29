//! Cuts leading form words after four whole lines, never ending on a lone heading, so "Show more" appears only when
//! something is left.

use rune::text::{RichLayoutOptions, measure_lines_with};
use rune::{El, Span, TextStyle, col, el, rich, row, text};
use rune_kit::Kit;
use rune_kit::markdown::{Block, Inline, Style, parse};
use vibest_client::a2ui::Drawn;
use vibest_ui::style::{
    BORDER_LINE, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS_SM, SPACING_1, SPACING_2, TEXT_SM_MONO, TEXT_SM_PROSE,
    TEXT_SM_SEMIBOLD, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::PART_GAP;

const MAX_LINES: usize = 4;
const LIST_INDENT: f32 = 18.0;

pub(crate) struct CutWords {
    pub el: Option<El>,
    pub is_cut: bool,
}

#[derive(Clone, Debug, PartialEq)]
enum Piece {
    Heading(Inline),
    Para(Inline),
    Bullet { mark: String, inline: Inline },
    Caption(String),
    Code(String),
    Rule,
}

/// Renders the words before the first control. When `expanded` is false and the words exceed four whole lines, renders
/// only the kept whole lines and reports `is_cut = true`; when `expanded` is true, renders all words and still reports
/// whether they exceeded four lines so "Show less" stays only while needed.
pub(crate) fn view(
    id: &str,
    nodes: &[Drawn],
    width: f32,
    expanded: bool,
    render: &impl Fn(&Drawn) -> El,
    k: &Kit,
) -> Option<CutWords> {
    if nodes.is_empty() {
        return None;
    }
    let (pieces, is_cut) = collect(nodes, width.max(120.0));
    if expanded || !is_cut {
        let drawn = col()
            .key(format!("attention-words-all-{id}"))
            .w_full()
            .gap(PART_GAP)
            .children(nodes.iter().map(render));
        return Some(CutWords {
            el: Some(drawn),
            is_cut,
        });
    }
    if pieces.is_empty() {
        return Some(CutWords { el: None, is_cut: true });
    }
    let p = k.ext::<Palette>();
    let drawn = col()
        .key(format!("attention-words-cut-{id}"))
        .w_full()
        .gap(SPACING_2)
        .children(pieces.iter().map(|piece| draw_piece(piece, &p)));
    Some(CutWords {
        el: Some(drawn),
        is_cut: true,
    })
}

fn collect(nodes: &[Drawn], width: f32) -> (Vec<Piece>, bool) {
    let mut out = vec![];
    let mut left = MAX_LINES;
    let mut cut = false;
    collect_nodes(nodes, width, &mut left, &mut out, &mut cut);
    if cut {
        while matches!(out.last(), Some(Piece::Heading(_) | Piece::Rule)) {
            out.pop();
        }
    }
    (out, cut)
}

fn collect_nodes(nodes: &[Drawn], width: f32, left: &mut usize, out: &mut Vec<Piece>, cut: &mut bool) {
    for node in nodes {
        if *left == 0 {
            if has_visible_content(node) {
                *cut = true;
            }
            continue;
        }
        match node {
            Drawn::Stack { children, .. } => collect_nodes(children, width, left, out, cut),
            Drawn::Card { child, .. } => collect_nodes(std::slice::from_ref(child), width, left, out, cut),
            Drawn::Divider => out.push(Piece::Rule),
            Drawn::Text {
                caption: true, text, ..
            } => {
                if text.trim().is_empty() {
                    continue;
                }
                let lines = measure_lines(text, TEXT_XS, width);
                if lines.len() <= *left {
                    *left -= lines.len().max(1);
                    out.push(Piece::Caption(text.clone()));
                } else {
                    let end = lines[*left - 1].end;
                    out.push(Piece::Caption(text[..end].trim_end().to_owned()));
                    *left = 0;
                    *cut = true;
                }
            }
            Drawn::Text {
                caption: false, text, ..
            } => collect_markdown(text, width, left, out, cut),
            Drawn::Button(_) | Drawn::Field(_) | Drawn::Check { .. } | Drawn::Choice { .. } => {}
        }
    }
}

fn has_visible_content(node: &Drawn) -> bool {
    match node {
        Drawn::Text { text, .. } => !text.trim().is_empty(),
        Drawn::Stack { children, .. } => children.iter().any(has_visible_content),
        Drawn::Card { child, .. } => has_visible_content(child),
        Drawn::Divider => false,
        _ => true,
    }
}

fn collect_markdown(src: &str, width: f32, left: &mut usize, out: &mut Vec<Piece>, cut: &mut bool) {
    let blocks = parse(src);
    collect_blocks(&blocks, width, left, out, cut);
}

fn collect_blocks(blocks: &[Block], width: f32, left: &mut usize, out: &mut Vec<Piece>, cut: &mut bool) {
    for (at, block) in blocks.iter().enumerate() {
        if *left == 0 {
            *cut = true;
            return;
        }
        let has_more = at + 1 < blocks.len();
        if let Some(inline) = heading_inline(block) {
            let lines = measure_lines(&inline.text, TEXT_SM_SEMIBOLD, width).len().max(1);
            // Never end on a lone heading or leave only one dangling line under a new heading.
            if (*left < 3 && has_more) || lines >= *left {
                *left = 0;
                *cut = true;
                return;
            }
            *left -= lines;
            out.push(Piece::Heading(inline.clone()));
            continue;
        }
        match block {
            Block::Para(inline) => {
                let lines = measure_lines(&inline.text, TEXT_SM_PROSE, width);
                let count = lines.len().max(1);
                if count <= *left {
                    *left -= count;
                    out.push(Piece::Para(inline.clone()));
                } else {
                    let end = lines[*left - 1].end;
                    out.push(Piece::Para(slice_inline(inline, end)));
                    *left = 0;
                    *cut = true;
                }
            }
            Block::List { start, items } => {
                let item_width = (width - LIST_INDENT).max(80.0);
                for (index, item) in items.iter().enumerate() {
                    if *left == 0 {
                        *cut = true;
                        return;
                    }
                    let mark = match start {
                        Some(first) => format!("{}.", first + index as u64),
                        None => "•".into(),
                    };
                    let Some(inline) = first_inline(item) else {
                        continue;
                    };
                    let lines = measure_lines(&inline.text, TEXT_SM_PROSE, item_width);
                    let count = lines.len().max(1);
                    if count <= *left {
                        *left -= count;
                        out.push(Piece::Bullet {
                            mark,
                            inline: inline.clone(),
                        });
                        if item.len() > 1 {
                            *cut = true;
                            *left = 0;
                        }
                    } else {
                        let end = lines[*left - 1].end;
                        out.push(Piece::Bullet {
                            mark,
                            inline: slice_inline(inline, end),
                        });
                        *left = 0;
                        *cut = true;
                    }
                }
            }
            Block::Quote(inner) => collect_blocks(inner, (width - LIST_INDENT).max(80.0), left, out, cut),
            Block::Code(code) | Block::Diff(code) => {
                let trimmed = code.trim_end();
                let code_width = (width - 2.0 * (INLINE_GAP + BORDER_LINE)).max(60.0);
                let lines = measure_lines(trimmed, TEXT_SM_MONO, code_width);
                let count = lines.len().max(1);
                if count <= *left {
                    *left -= count;
                    out.push(Piece::Code(trimmed.to_owned()));
                } else if *left == MAX_LINES {
                    let mut end = lines[*left - 1].end.min(trimmed.len());
                    while end > 0 && !trimmed.is_char_boundary(end) {
                        end -= 1;
                    }
                    out.push(Piece::Code(trimmed[..end].trim_end().to_owned()));
                    *left = 0;
                    *cut = true;
                } else {
                    *left = 0;
                    *cut = true;
                }
            }
            Block::Rule => out.push(Piece::Rule),
            Block::Table(_) | Block::Mermaid(_) | Block::Image { .. } => {
                *left = 0;
                *cut = true;
            }
            Block::Heading(_, _) => {}
        }
    }
}

fn heading_inline(block: &Block) -> Option<&Inline> {
    match block {
        Block::Heading(_, inline) => Some(inline),
        Block::Para(inline) => {
            let trimmed = inline.text.trim();
            let is_bold = !trimmed.is_empty()
                && !trimmed.contains('\n')
                && inline
                    .spans
                    .iter()
                    .any(|&(start, end, style)| style == Style::Strong && start == 0 && end as usize >= trimmed.len());
            is_bold.then_some(inline)
        }
        _ => None,
    }
}

fn first_inline(blocks: &[Block]) -> Option<&Inline> {
    for block in blocks {
        match block {
            Block::Para(inline) | Block::Heading(_, inline) => return Some(inline),
            Block::Quote(inner) => {
                if let Some(inline) = first_inline(inner) {
                    return Some(inline);
                }
            }
            _ => {}
        }
    }
    None
}

fn slice_inline(inline: &Inline, max_byte: usize) -> Inline {
    let mut end = max_byte.min(inline.text.len());
    while end > 0 && !inline.text.is_char_boundary(end) {
        end -= 1;
    }
    let text = inline.text[..end].trim_end().to_owned();
    let len = text.len() as u32;
    let spans = inline
        .spans
        .iter()
        .filter_map(|&(start, stop, style)| {
            let start = start.min(len);
            let stop = stop.min(len);
            (start < stop).then_some((start, stop, style))
        })
        .collect();
    let links = inline
        .links
        .iter()
        .filter_map(|(start, stop, url)| {
            let start = (*start).min(text.len());
            let stop = (*stop).min(text.len());
            (start < stop).then(|| (start, stop, url.clone()))
        })
        .collect();
    Inline { text, spans, links }
}

fn measure_lines(words: &str, style: TextStyle, width: f32) -> Vec<std::ops::Range<usize>> {
    measure_lines_with(words, style, Some(width.max(1.0)), RichLayoutOptions::new())
        .into_iter()
        .map(|(range, _)| range)
        .collect()
}

fn draw_piece(piece: &Piece, p: &Palette) -> El {
    match piece {
        Piece::Heading(inline) => draw_inline(inline, TEXT_SM_SEMIBOLD, p).w_full(),
        Piece::Para(inline) => draw_inline(inline, TEXT_SM_PROSE, p).w_full(),
        Piece::Bullet { mark, inline } => row()
            .w_full()
            .items_start()
            .gap(INLINE_GAP_TIGHT)
            .child(
                row()
                    .w(LIST_INDENT - INLINE_GAP_TIGHT)
                    .justify_end()
                    .child(text(mark.as_str()).font(TEXT_SM_PROSE).color(p.muted_foreground)),
            )
            .child(draw_inline(inline, TEXT_SM_PROSE, p).grow(1.0).shrink().min_w(0.0)),
        Piece::Caption(words) => text(words.as_str())
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .wrap()
            .w_full(),
        Piece::Code(code) => col()
            .w_full()
            .px(INLINE_GAP)
            .py(SPACING_1)
            .radius(RADIUS_SM)
            .border(BORDER_LINE, p.border)
            .fill(p.canvas)
            .child(
                text(code.as_str())
                    .font(TEXT_SM_MONO)
                    .color(p.foreground)
                    .wrap()
                    .w_full(),
            ),
        Piece::Rule => el().w_full().h(BORDER_LINE).fill(p.border),
    }
}

fn draw_inline(inline: &Inline, style: TextStyle, p: &Palette) -> El {
    let spans: Vec<Span> = inline
        .spans
        .iter()
        .filter_map(|&(start, end, kind)| {
            let span = Span::new(start as usize, end as usize);
            match kind {
                Style::Strong => Some(span.weight(TEXT_SM_SEMIBOLD.weight)),
                Style::Em => Some(span.italic()),
                Style::Code => Some(span.mono().bg(p.accent, RADIUS_SM)),
                Style::Link => Some(span.color(p.link)),
                Style::Strike => Some(span.color(p.muted_foreground)),
                Style::CodePad | Style::Math => None,
            }
        })
        .collect();
    if spans.is_empty() {
        text(inline.text.as_str()).font(style).color(p.foreground).wrap()
    } else {
        rich(inline.text.as_str(), spans).font(style).color(p.foreground).wrap()
    }
}

#[cfg(test)]
mod tests {
    use rune::text::{FontsGuard, with_fonts};

    use super::*;

    const GEIST_REGULAR: &[u8] = include_bytes!("../../../../apps/desktop/assets/fonts/Geist-Regular.ttf");
    const GEIST_SEMIBOLD: &[u8] = include_bytes!("../../../../apps/desktop/assets/fonts/Geist-SemiBold.ttf");
    const JETBRAINS_MONO: &[u8] = include_bytes!("../../../../apps/desktop/assets/fonts/JetBrainsMono-Variable.ttf");

    fn app_fonts() -> FontsGuard {
        with_fonts(
            &[GEIST_REGULAR, GEIST_SEMIBOLD, JETBRAINS_MONO],
            ("Geist", "JetBrains Mono"),
        )
    }

    fn text_node(words: &str, caption: bool) -> Drawn {
        Drawn::Text {
            id: "t".into(),
            grow: false,
            caption,
            text: words.into(),
        }
    }

    #[test]
    fn short_words_are_not_cut() {
        let _fonts = app_fonts();
        let nodes = [
            text_node("The cart asks the carrier for its price.", false),
            text_node("No new version is published.", true),
        ];
        let (_, is_cut) = collect(&nodes, 600.0);
        assert!(!is_cut);
    }

    #[test]
    fn cuts_before_a_lone_bold_heading_after_the_opening_paragraph() {
        let _fonts = app_fonts();
        let body = "**38 of 100 people** who reach the card form leave without paying. On an iPhone it is every second one. Apple Pay skips that form, because the name, the address and the card come from the phone.\n\n**What changes**\n\n- **One button**, only where Apple Pay works.\n- **The address comes from the phone.**";
        let nodes = [text_node(body, false)];
        let (pieces, is_cut) = collect(&nodes, 520.0);
        assert!(is_cut);
        assert!(
            pieces
                .iter()
                .all(|piece| !matches!(piece, Piece::Heading(inline) if inline.text.contains("What changes"))),
            "lone heading must not dangle at cut edge: {pieces:?}"
        );
    }

    #[test]
    fn keeps_opening_heading_when_body_lines_follow() {
        let _fonts = app_fonts();
        let body = "### Background\n\nThree services share the token format and read a different header.\n\n### Risks\n\n- Mobile ignores unknown headers.\n- Background jobs refresh tokens.\n- Rollback is one flag.\n- Extra bullet.";
        let nodes = [text_node(body, false)];
        let (pieces, is_cut) = collect(&nodes, 640.0);
        assert!(is_cut);
        assert!(matches!(&pieces[0], Piece::Heading(inline) if inline.text == "Background"));
        assert!(pieces.len() >= 2);
    }

    #[test]
    fn drops_heading_when_table_after_it_is_dropped() {
        let _fonts = app_fonts();
        let body = "One short line.\n\n### Prices\n\n| City | Fee |\n|---|---|\n| Berlin | €3.80 |";
        let nodes = [text_node(body, false)];
        let (pieces, is_cut) = collect(&nodes, 600.0);
        assert!(is_cut);
        assert_eq!(pieces.len(), 1);
        assert!(matches!(&pieces[0], Piece::Para(_)));
    }

    #[test]
    fn drops_leading_heading_before_table_without_leaving_it_alone() {
        let _fonts = app_fonts();
        let body = "### Prices\n\n| City | Fee |\n|---|---|\n| Berlin | €3.80 |";
        let nodes = [text_node(body, false)];
        let (pieces, is_cut) = collect(&nodes, 600.0);
        assert!(is_cut);
        assert!(pieces.is_empty(), "heading alone before dropped table: {pieces:?}");
    }

    #[test]
    fn counts_wrapped_code_lines_and_drops_heading_before_overflowing_code() {
        let _fonts = app_fonts();
        let long_line = "cargo test --locked --all-targets --manifest-path packages/desktop/Cargo.toml -- --nocapture --test-threads=1";
        let body = format!("One short line.\n\n### Command\n\n```\n{long_line}\n```");
        let nodes = [text_node(&body, false)];
        let (pieces, is_cut) = collect(&nodes, 280.0);
        assert!(is_cut);
        assert_eq!(
            pieces.len(),
            1,
            "code wrapping past remaining lines must drop heading too: {pieces:?}"
        );
        assert!(matches!(&pieces[0], Piece::Para(_)));
    }
}
