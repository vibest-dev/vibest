//! Cuts leading form words after four whole lines, never ending on a lone heading, so "Show more" appears only when
//! something is left. Cut words are rendered through the same Markdown renderer so text selection, links and code-block
//! copy buttons keep working before "Show more" is pressed.

mod markdown;

use std::ops::Range;

use rune::text::{RichLayoutOptions, measure_lines_with};
use rune::{El, TextStyle, col};
use rune_kit::markdown::{Block, Inline, Style, parse};
use vibest_client::a2ui::Drawn;
use vibest_ui::style::{BORDER_LINE, INLINE_GAP, TEXT_SM_MONO, TEXT_SM_PROSE, TEXT_SM_SEMIBOLD, TEXT_XS};

use self::markdown::pieces_to_markdown;
use crate::PART_GAP;

const MAX_LINES: usize = 4;
const LIST_INDENT: f32 = 18.0;

pub(crate) struct CutWords {
    pub el: Option<El>,
    pub is_cut: bool,
}

#[derive(Clone, Debug, PartialEq)]
enum Piece {
    Heading { level: u8, inline: Inline },
    Para(Inline),
    Bullet { mark: String, inline: Inline },
    Code { diff: bool, text: String },
    Rule,
}

enum Kept {
    Stack {
        row: bool,
        grow: bool,
        align: Option<String>,
        justify: Option<String>,
        children: Vec<Kept>,
    },
    Card {
        grow: bool,
        child: Box<Kept>,
    },
    Divider,
    Caption {
        id: String,
        grow: bool,
        text: String,
    },
    Markdown {
        id: String,
        grow: bool,
        original: String,
        pieces: Vec<Piece>,
        whole: bool,
    },
}

/// Renders the words before the first control. When `expanded` is false and the words exceed four whole lines, renders
/// only the kept whole lines through `render` and reports `is_cut = true`; when `expanded` is true, renders all words
/// and still reports whether they exceeded four lines so "Show less" stays only while needed.
pub(crate) fn view(
    id: &str,
    nodes: &[Drawn],
    width: f32,
    expanded: bool,
    render: &impl Fn(&Drawn) -> El,
) -> Option<CutWords> {
    if nodes.is_empty() {
        return None;
    }
    let (kept, is_cut) = cut_nodes(nodes, width.max(120.0));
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
    if kept.is_empty() {
        return Some(CutWords { el: None, is_cut: true });
    }
    let drawn = col()
        .key(format!("attention-words-cut-{id}"))
        .w_full()
        .gap(PART_GAP)
        .children(kept.iter().map(render));
    Some(CutWords {
        el: Some(drawn),
        is_cut: true,
    })
}

fn cut_nodes(nodes: &[Drawn], width: f32) -> (Vec<Drawn>, bool) {
    let mut kept = vec![];
    let mut left = MAX_LINES;
    let mut cut = false;
    collect_kept(nodes, width, &mut left, &mut kept, &mut cut);
    if cut {
        pop_trailing_dangling(&mut kept);
    }
    (kept.into_iter().map(Kept::into_drawn).collect(), cut)
}

impl Kept {
    fn into_drawn(self) -> Drawn {
        match self {
            Self::Stack {
                row,
                grow,
                align,
                justify,
                children,
            } => Drawn::Stack {
                row,
                grow,
                align,
                justify,
                children: children.into_iter().map(Self::into_drawn).collect(),
            },
            Self::Card { grow, child } => Drawn::Card {
                grow,
                child: Box::new(child.into_drawn()),
            },
            Self::Divider => Drawn::Divider,
            Self::Caption { id, grow, text } => Drawn::Text {
                id,
                grow,
                caption: true,
                text,
            },
            Self::Markdown {
                id,
                grow,
                original,
                pieces,
                whole,
            } => Drawn::Text {
                id,
                grow,
                caption: false,
                text: if whole { original } else { pieces_to_markdown(&pieces) },
            },
        }
    }
}

fn collect_kept(nodes: &[Drawn], width: f32, left: &mut usize, out: &mut Vec<Kept>, cut: &mut bool) {
    for node in nodes {
        if *left == 0 {
            if has_visible_content(node) {
                *cut = true;
            }
            continue;
        }
        match node {
            Drawn::Stack {
                row,
                grow,
                align,
                justify,
                children,
            } => {
                let mut inner = vec![];
                collect_kept(children, width, left, &mut inner, cut);
                if !inner.is_empty() {
                    out.push(Kept::Stack {
                        row: *row,
                        grow: *grow,
                        align: align.clone(),
                        justify: justify.clone(),
                        children: inner,
                    });
                }
            }
            Drawn::Card { grow, child } => {
                let mut inner = vec![];
                collect_kept(std::slice::from_ref(child), width, left, &mut inner, cut);
                if let Some(only) = inner.pop() {
                    out.push(Kept::Card {
                        grow: *grow,
                        child: Box::new(only),
                    });
                }
            }
            Drawn::Divider => out.push(Kept::Divider),
            Drawn::Text {
                id,
                grow,
                caption: true,
                text,
            } => {
                if text.trim().is_empty() {
                    continue;
                }
                let lines = measure_lines(text, TEXT_XS, width);
                if lines.len() <= *left {
                    *left -= lines.len().max(1);
                    out.push(Kept::Caption {
                        id: id.clone(),
                        grow: *grow,
                        text: text.clone(),
                    });
                } else {
                    let end = lines[*left - 1].end;
                    out.push(Kept::Caption {
                        id: id.clone(),
                        grow: *grow,
                        text: text[..end].trim_end().to_owned(),
                    });
                    *left = 0;
                    *cut = true;
                }
            }
            Drawn::Text {
                id,
                grow,
                caption: false,
                text,
            } => {
                let blocks = parse(text);
                let mut pieces = vec![];
                let mut node_cut = false;
                collect_blocks(&blocks, width, left, &mut pieces, &mut node_cut);
                if node_cut {
                    *cut = true;
                }
                if !pieces.is_empty() {
                    out.push(Kept::Markdown {
                        id: id.clone(),
                        grow: *grow,
                        original: text.clone(),
                        pieces,
                        whole: !node_cut,
                    });
                }
            }
            Drawn::Button(_) | Drawn::Field(_) | Drawn::Check { .. } | Drawn::Choice { .. } => {}
        }
    }
}

fn pop_trailing_dangling(kept: &mut Vec<Kept>) {
    while let Some(last) = kept.last_mut() {
        match last {
            Kept::Divider => {
                kept.pop();
            }
            Kept::Markdown { pieces, whole, .. } => {
                let mut popped = false;
                while matches!(pieces.last(), Some(Piece::Heading { .. } | Piece::Rule)) {
                    pieces.pop();
                    popped = true;
                }
                if popped {
                    *whole = false;
                }
                if pieces.is_empty() {
                    kept.pop();
                } else {
                    break;
                }
            }
            Kept::Stack { children, .. } => {
                pop_trailing_dangling(children);
                if children.is_empty() {
                    kept.pop();
                } else {
                    break;
                }
            }
            Kept::Card { child, .. } => {
                let mut one = vec![std::mem::replace(child.as_mut(), Kept::Divider)];
                pop_trailing_dangling(&mut one);
                match one.pop() {
                    Some(only) => {
                        *child.as_mut() = only;
                        break;
                    }
                    None => {
                        kept.pop();
                    }
                }
            }
            Kept::Caption { .. } => break,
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

fn collect_blocks(blocks: &[Block], width: f32, left: &mut usize, out: &mut Vec<Piece>, cut: &mut bool) {
    for (at, block) in blocks.iter().enumerate() {
        if *left == 0 {
            *cut = true;
            return;
        }
        let has_more = at + 1 < blocks.len();
        if let Some((level, inline)) = heading_inline(block) {
            let lines = measure_lines(&inline.text, TEXT_SM_SEMIBOLD, width).len().max(1);
            // Never end on a lone heading or leave only one dangling line under a new heading.
            if (*left < 3 && has_more) || lines >= *left {
                *left = 0;
                *cut = true;
                return;
            }
            *left -= lines;
            out.push(Piece::Heading {
                level,
                inline: inline.clone(),
            });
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
                        None => "-".into(),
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
                let diff = matches!(block, Block::Diff(_));
                let trimmed = code.trim_end();
                let code_width = (width - 2.0 * (INLINE_GAP + BORDER_LINE)).max(60.0);
                let lines = measure_lines(trimmed, TEXT_SM_MONO, code_width);
                let count = lines.len().max(1);
                if count <= *left {
                    *left -= count;
                    out.push(Piece::Code {
                        diff,
                        text: trimmed.to_owned(),
                    });
                } else if *left == MAX_LINES {
                    let mut end = lines[*left - 1].end.min(trimmed.len());
                    while end > 0 && !trimmed.is_char_boundary(end) {
                        end -= 1;
                    }
                    out.push(Piece::Code {
                        diff,
                        text: trimmed[..end].trim_end().to_owned(),
                    });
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

fn heading_inline(block: &Block) -> Option<(u8, &Inline)> {
    match block {
        Block::Heading(level, inline) => Some((*level, inline)),
        Block::Para(inline) => {
            let trimmed = inline.text.trim();
            let is_bold = !trimmed.is_empty()
                && !trimmed.contains('\n')
                && inline
                    .spans
                    .iter()
                    .any(|&(start, end, style)| style == Style::Strong && start == 0 && end as usize >= trimmed.len());
            is_bold.then_some((0, inline))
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

fn measure_lines(words: &str, style: TextStyle, width: f32) -> Vec<Range<usize>> {
    measure_lines_with(words, style, Some(width.max(1.0)), RichLayoutOptions::new())
        .into_iter()
        .map(|(range, _)| range)
        .collect()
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

    fn cut_text(nodes: &[Drawn], width: f32) -> (Vec<String>, bool) {
        let (kept, is_cut) = cut_nodes(nodes, width);
        let texts = kept
            .into_iter()
            .filter_map(|node| match node {
                Drawn::Text { text, .. } => Some(text),
                _ => None,
            })
            .collect();
        (texts, is_cut)
    }

    #[test]
    fn short_words_are_not_cut() {
        let _fonts = app_fonts();
        let nodes = [
            text_node("The cart asks the carrier for its price.", false),
            text_node("No new version is published.", true),
        ];
        let (_, is_cut) = cut_nodes(&nodes, 600.0);
        assert!(!is_cut);
    }

    #[test]
    fn cuts_before_a_lone_bold_heading_after_the_opening_paragraph() {
        let _fonts = app_fonts();
        let body = "**38 of 100 people** who reach the card form leave without paying. On an iPhone it is every second one. Apple Pay skips that form, because the name, the address and the card come from the phone.\n\n**What changes**\n\n- **One button**, only where Apple Pay works.\n- **The address comes from the phone.**";
        let nodes = [text_node(body, false)];
        let (texts, is_cut) = cut_text(&nodes, 520.0);
        assert!(is_cut);
        assert_eq!(texts.len(), 1);
        assert!(
            !texts[0].contains("What changes"),
            "lone heading must not dangle at cut edge: {texts:?}"
        );
        assert!(texts[0].starts_with("**38 of 100 people**"));
    }

    #[test]
    fn keeps_opening_heading_when_body_lines_follow() {
        let _fonts = app_fonts();
        let body = "### Background\n\nThree services share the token format and read a different header.\n\n### Risks\n\n- Mobile ignores unknown headers.\n- Background jobs refresh tokens.\n- Rollback is one flag.\n- Extra bullet.";
        let nodes = [text_node(body, false)];
        let (texts, is_cut) = cut_text(&nodes, 640.0);
        assert!(is_cut);
        assert_eq!(texts.len(), 1);
        assert!(texts[0].starts_with("### Background\n\nThree services share"));
    }

    #[test]
    fn drops_heading_when_table_after_it_is_dropped() {
        let _fonts = app_fonts();
        let body = "One short line.\n\n### Prices\n\n| City | Fee |\n|---|---|\n| Berlin | €3.80 |";
        let nodes = [text_node(body, false)];
        let (texts, is_cut) = cut_text(&nodes, 600.0);
        assert!(is_cut);
        assert_eq!(texts, vec!["One short line."]);
    }

    #[test]
    fn drops_leading_heading_before_table_without_leaving_it_alone() {
        let _fonts = app_fonts();
        let body = "### Prices\n\n| City | Fee |\n|---|---|\n| Berlin | €3.80 |";
        let nodes = [text_node(body, false)];
        let (kept, is_cut) = cut_nodes(&nodes, 600.0);
        assert!(is_cut);
        assert!(kept.is_empty(), "heading alone before dropped table: {kept:?}");
    }

    #[test]
    fn counts_wrapped_code_lines_and_drops_heading_before_overflowing_code() {
        let _fonts = app_fonts();
        let long_line = "cargo test --locked --all-targets --manifest-path packages/desktop/Cargo.toml -- --nocapture --test-threads=1";
        let body = format!("One short line.\n\n### Command\n\n```\n{long_line}\n```");
        let nodes = [text_node(&body, false)];
        let (texts, is_cut) = cut_text(&nodes, 280.0);
        assert!(is_cut);
        assert_eq!(
            texts,
            vec!["One short line."],
            "code wrapping past remaining lines must drop heading too"
        );
    }

    #[test]
    fn untouched_markdown_node_keeps_id_and_code_block_when_following_caption_is_cut() {
        let _fonts = app_fonts();
        let body = "The release is cut from main, and every check passed on all machines.\n\nThe notes are written already, so nothing else has to happen before the tag goes out.\n\n```sh\ngit tag v1.2.3\ngit push origin v1.2.3\n```\n";
        let nodes = [
            Drawn::Text {
                id: "text".into(),
                grow: false,
                caption: false,
                text: body.into(),
            },
            Drawn::Text {
                id: "small".into(),
                grow: false,
                caption: true,
                text: "It covers the beta too.".into(),
            },
        ];
        let (kept, is_cut) = cut_nodes(&nodes, 760.0);
        assert!(is_cut);
        assert_eq!(kept.len(), 1);
        assert!(matches!(
            &kept[0],
            Drawn::Text {
                id,
                caption: false,
                text,
                ..
            } if id == "text" && text == body
        ));
    }

    #[test]
    fn cut_markdown_preserves_inline_code_links_and_code_blocks() {
        let _fonts = app_fonts();
        let body = "Cut from `main` using [the checklist](https://example.com/check).\n\n```sh\ngit tag v1.2.3\ngit push origin v1.2.3\n```\n\nExtra line one.\n\nExtra line two.";
        let nodes = [Drawn::Text {
            id: "text".into(),
            grow: false,
            caption: false,
            text: body.into(),
        }];
        let (texts, is_cut) = cut_text(&nodes, 760.0);
        assert!(is_cut);
        assert_eq!(texts.len(), 1);
        let parsed = parse(&texts[0]);
        assert!(
            parsed
                .iter()
                .any(|block| matches!(block, Block::Code(code) if code.contains("git tag v1.2.3"))),
            "cut markdown must retain code blocks for copy buttons: {:?}",
            texts[0]
        );
        assert!(
            texts[0].contains("`main`") && texts[0].contains("[the checklist](https://example.com/check)"),
            "cut markdown must preserve inline code and links: {:?}",
            texts[0]
        );
    }
}
