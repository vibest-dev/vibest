//! What a person reads. Its text can be selected and copied, over its paragraphs too, and every block of code in Markdown
//! has a button that copies it and, when it overflows, a button that wraps its lines. What is pressed is none of it:
//! names of buttons, tabs, rows and headings stay as they are.

use std::collections::HashMap;
use std::rc::Rc;

use rune::el::ElFlags;
use rune::memo::{cached, digest, layout_with};
use rune::{El, KeyEvent, Tx, Waker, col, el, row, text};
use rune_kit::markdown::{Block, Dialect, MissingImage, parse_cached_with};
use rune_kit::{Kit, Markdown};
use vibest_kernel::{App, Slot};

use crate::feedback::{copies, last_copied};
use crate::icons;
use crate::messages;
use crate::parts::inline_icon_button;
use crate::style::{
    BORDER_FOCUS, BORDER_LINE, BUTTON_ICON_XS_ROUNDED, BUTTON_ICON_XS_SIZE, INLINE_GAP, INLINE_GAP_TIGHT, SPACING_3,
    TEXT_SM_PROSE, markdown_look, markdown_surface,
};
use crate::theme::Palette;

/// The room kept past the end of code so its first or scrolling line clears the copy button, or both the wrap and copy
/// buttons when the block overflows.
const CORNER: f32 = BUTTON_ICON_XS_SIZE + 2.0 * INLINE_GAP;
const CORNER_TWO: f32 = 2.0 * BUTTON_ICON_XS_SIZE + INLINE_GAP_TIGHT + 2.0 * INLINE_GAP;

/// Which `<details>` blocks the person opened or closed, grouped by document name.
#[derive(Default)]
pub(crate) struct Details(HashMap<String, Vec<(usize, bool)>>);

impl Details {
    fn get(&self, doc: &str) -> Vec<(usize, bool)> {
        self.0.get(doc).cloned().unwrap_or_default()
    }

    fn set(&mut self, doc: &str, index: usize, next_open: bool) {
        let states = self.0.entry(doc.to_owned()).or_default();
        match states.binary_search_by_key(&index, |&(at, _)| at) {
            Ok(pos) => states[pos].1 = next_open,
            Err(pos) => states.insert(pos, (index, next_open)),
        }
    }
}

pub(crate) static DETAILS: Slot<Details> = Slot::new();

/// Which code blocks the person toggled to soft-wrap, grouped by document name.
#[derive(Default)]
pub(crate) struct Wrapped(HashMap<String, Rc<[usize]>>);

impl Wrapped {
    fn get(&self, doc: &str) -> Option<Rc<[usize]>> {
        self.0.get(doc).cloned()
    }

    fn toggle(&mut self, doc: &str, index: usize) {
        let mut next: Vec<usize> = self.0.get(doc).map(|indices| indices.to_vec()).unwrap_or_default();
        match next.binary_search(&index) {
            Ok(pos) => {
                next.remove(pos);
            }
            Err(pos) => next.insert(pos, index),
        }
        if next.is_empty() {
            self.0.remove(doc);
        } else {
            self.0.insert(doc.to_owned(), Rc::from(next));
        }
    }
}

pub(crate) static WRAPPED: Slot<Wrapped> = Slot::new();

/// Background LaTeX math renderer wake state shared across all Markdown views.
pub(crate) static MATH: Slot<rune_kit::math::Client> = Slot::new();

pub(crate) fn start(app: &mut App, waker: Waker) {
    app[&MATH].set_waker(waker);
}

pub(crate) fn poll(app: &mut App, _: f64, _: &mut Tx) -> bool {
    app[&MATH].changed()
}

/// Runs `build` inside Rune's scoped math-readiness collector for `key` when `words` may contain math, so
/// [`math_version`] advances only when a formula drawn by this document finishes rendering.
pub fn collect_math<R>(key: &str, words: &str, build: impl FnOnce() -> R) -> R {
    if rune_kit::math::may_have_math(words) {
        rune_kit::math::collect(key, build)
    } else {
        build()
    }
}

/// Readiness version for math drawn under `key` via [`collect_math`]. Returns `0` for documents without math and
/// advances only when a pending formula drawn by this document finishes rendering (never on keystrokes or unrelated
/// documents).
pub(crate) fn math_version(key: &str, words: &str) -> u64 {
    if rune_kit::math::may_have_math(words) {
        rune_kit::math::version(key)
    } else {
        0
    }
}

/// A text or drawn Markdown that can be selected. The keyboard stays where it is: a field that gets it back would take
/// the selection away.
pub fn selectable(words: El) -> El {
    words.selectable(true).preserve_focus_on_press(true)
}

/// Lets everything that is read on a page be selected as one text. What is pressed or written in is left alone, and so is
/// a heading with `selection_enabled(false)`.
pub fn readable(mut page: El) -> El {
    read(&mut page);
    page.selection_group(true)
}

fn read(part: &mut El) {
    let is_pressed = part.handlers.on_press.is_some() || part.handlers.on_drag.is_some();
    // One that is off has nothing to press, and is a button all the same.
    if is_pressed
        || matches!(
            part.role_name(),
            "button" | "checkbox" | "radiogroup" | "tablist" | "textbox"
        )
    {
        return;
    }
    // Markdown and logs say themselves which of their texts can be selected: the mark of a list cannot.
    let is_whole = part.flags.has(ElFlags::SELECTION_GROUP);
    if is_whole || part.text.is_some() {
        *part = selectable(std::mem::replace(part, col()));
    }
    if !is_whole {
        part.children.iter_mut().for_each(read);
    }
}

/// The usual copy, for what is selected in a page while a field has the keyboard, as one mostly has here: Rune copies it
/// only while none has. The window hears it, and so does what covers the window, whose keys do not reach the window.
pub fn copy_selected(_: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    if tx.focused().is_none() {
        return false;
    }
    let Some(words) = tx.text_selection().map(|selection| selection.text.to_string()) else {
        return false;
    };
    let copies = event.edit_command() == Some('c');
    match copies {
        true => tx.copy(words),
        // What is typed or selected in the field goes before it from now on.
        false => tx.clear_text_selection(),
    }
    copies
}

/// Opens an external URL in the system browser, showing the usual error message if opening fails.
pub fn open_url(app: &mut App, url: &str, tx: &mut Tx) {
    let failed = tx.open_url_then(url, |app: &mut App, result, tx| {
        if let Err(error) = result {
            messages::failed(app, "Couldn't open the link", error.to_string(), tx);
        }
    });
    if let Err(error) = failed {
        messages::failed(app, "Couldn't open the link", error.to_string(), tx);
    }
}

/// A block quote matching Markdown's `Block::Quote` look while keeping its text verbatim.
pub fn quote(words: &str, max_lines: Option<usize>, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let body = selectable(text(words).font(TEXT_SM_PROSE).color(p.foreground).wrap_anywhere());
    let body = match max_lines {
        Some(lines) => body.max_lines(lines),
        None => body,
    };
    row()
        .role("blockquote")
        .max_w_full()
        .child(el().w(BORDER_FOCUS).h_full().radius(BORDER_LINE).fill(k.c.layer_03))
        .child(col().shrink().min_w(0.0).pl(SPACING_3).child(body))
}

/// The Markdown dialect shared by documents and chat. `html_as_text` stays on everywhere so words inside HTML blocks
/// such as `<div>…</div>` or `<p align="center">…</p>` (and `<column>` placeholders in chat) are never dropped;
/// `hard_breaks` stays off so single newlines follow CommonMark.
pub fn markdown_dialect() -> Dialect {
    Dialect::new()
        .alerts(true)
        .footnotes(true)
        .html_breaks(true)
        .html_as_text(true)
        .autolink_code(true)
        .details(true)
}

/// Markdown for settled documents. `name` is its unique key, and its code, diff and details controls go by it.
pub fn markdown(app: &App, name: &str, words: &str, k: &Kit) -> Markdown {
    markdown_with(app, name, words, false, k)
}

/// Markdown for conversations, where a live reply (`is_live`) skips whole-text probes and lets Rune call handlers on
/// demand.
pub fn chat_markdown(app: &App, name: &str, words: &str, is_live: bool, k: &Kit) -> Markdown {
    markdown_with(app, name, words, is_live, k)
}

fn markdown_with(app: &App, name: &str, words: &str, is_live: bool, k: &Kit) -> Markdown {
    let copied = last_copied(app).filter(|copied| copied.strip_prefix(name).is_some_and(|rest| rest.starts_with('-')));
    let dialect = markdown_dialect();
    let has_fence = !is_live && (words.contains("```") || words.contains("~~~"));
    let mut style = markdown_look(k);
    if (is_live || has_fence || words.contains('|'))
        && let Some(width) = layout_with(name, width_of).filter(|&width| width > 0.0)
    {
        style = style.text_width(width);
    }
    let wrapped = app[&WRAPPED].get(name);
    let drawn = Markdown::new(words)
        .key(name)
        .style(style)
        .dialect(dialect)
        .selectable(true)
        .scroll_wide(true)
        .wrap_anywhere(true)
        .windowed(true)
        .missing_image(MissingImage::AltText)
        .on_link_tx(open_url)
        .link_help(|url| (!url.is_empty()).then(|| url.to_owned()))
        .link_help_key(())
        .code_wrap_key(wrapped.as_deref())
        .code_frame_key((copied.clone(), k.dark, name))
        .diagram_frame_key((copied.clone(), k.dark, name));
    let drawn = match wrapped {
        Some(indices) => drawn.code_wrap(move |index, _| indices.binary_search(&index).is_ok()),
        None => drawn,
    };
    // Live replies skip whole-text scans and attach interactive handlers directly; settled documents check for
    // candidates so documents without `<details>` or diff fences keep whole-document memoization in Rune.
    let drawn = match is_live || (words.contains('<') && contains_ascii_ignore_case(words, b"<details")) {
        true => {
            let overrides = app[&DETAILS].get(name);
            let doc = name.to_string();
            drawn.details(
                move |index, open_attr| {
                    overrides
                        .binary_search_by_key(&index, |&(at, _)| at)
                        .map_or(open_attr, |pos| overrides[pos].1)
                },
                move |app: &mut App, index, next_open, _| app[&DETAILS].set(&doc, index, next_open),
            )
        }
        false => drawn,
    };
    let (code, doc, last, kit) = (format!("{name}-code"), name.to_string(), copied.clone(), k.clone());
    let drawn = drawn.code_frame(move |mut card, block| {
        let show_wrap = !block.open && (block.wrapped || block.overflows());
        // Reserve room in both scrolled and wrapped modes so line 1 never sits under the corner buttons.
        clear_corner(&mut card, if show_wrap { CORNER_TWO } else { CORNER });
        let key = format!("{code}-{}", block.index);
        let wrap = show_wrap.then(|| wrap_button(&doc, &key, block.index, block.wrapped, &kit));
        with_copy(card, &key, last.as_deref(), block.source, wrap, &kit)
    });
    let (diagram, last, kit) = (format!("{name}-diagram"), copied.clone(), k.clone());
    let drawn = drawn.diagram_frame(move |card, block| {
        let key = format!("{diagram}-{}", block.index);
        with_copy(card, &key, last.as_deref(), block.source, None, &kit)
    });
    // Rune keeps settled words as they were drawn only without this frame.
    if !is_live && (!has_fence || !has_diff(words, dialect)) {
        return drawn;
    }
    let (diff, kit) = (format!("{name}-diff"), k.clone());
    drawn.diff_frame(move |mut card, block| {
        clear_diff_corner(&mut card);
        let name = format!("{diff}-{}", block.index);
        with_copy(card, &name, copied.as_deref(), block.source, None, &kit)
    })
}

fn contains_ascii_ignore_case(words: &str, needle: &[u8]) -> bool {
    words
        .as_bytes()
        .windows(needle.len())
        .any(|window| window.eq_ignore_ascii_case(needle))
}

/// Whether settled `words` contain a real `diff`/`patch` fence, using Rune's shared parse cache so no custom fence
/// scanner is needed.
fn has_diff(words: &str, dialect: Dialect) -> bool {
    if !contains_ascii_ignore_case(words, b"diff") && !contains_ascii_ignore_case(words, b"patch") {
        return false;
    }
    blocks_have_diff(&parse_cached_with(words, dialect))
}

fn blocks_have_diff(blocks: &[Block]) -> bool {
    blocks.iter().any(|block| match block {
        Block::Diff(_) => true,
        Block::Quote(inner) => blocks_have_diff(inner),
        Block::List { items, .. } => items.iter().any(|item| blocks_have_diff(item)),
        _ => false,
    })
}

fn width_of(rect: [f32; 4]) -> f32 {
    rect[2].floor()
}

/// Leaves room at the end of a diff block's first line so it wraps clear of the copy button in a narrow pane while
/// keeping added/removed row fills edge to edge across the card.
fn clear_diff_corner(card: &mut El) {
    card.expand_memo();
    if let Some(first) = card.children.first_mut() {
        first.expand_memo();
        first.set_pr(CORNER);
    }
}

/// Leaves room at the end of a code block's content box so its text clears the corner buttons whether scrolling or
/// wrapped, without narrowing the card or its scroll bar. A block whose lines fit clear of the buttons does not scroll.
fn clear_corner(part: &mut El, room: f32) {
    if part.key_ref() == Some("scroll-bar") {
        return;
    }
    part.expand_memo();
    if part.key_ref() == Some("scroll") {
        if let Some(content) = part.children.first_mut() {
            content.set_pr(room);
        }
        return;
    }
    for child in &mut part.children {
        clear_corner(child, room);
    }
}

fn wrap_button(doc: &str, code_key: &str, index: usize, wrapped: bool, k: &Kit) -> El {
    let label = if wrapped { "Unwrap lines" } else { "Wrap lines" };
    let doc = doc.to_string();
    inline_icon_button(&icons::WRAP_TEXT, label, wrapped)
        .on_press(move |app: &mut App, _: &mut Tx| app[&WRAPPED].toggle(&doc, index))
        .build(k)
        .key(format!("{code_key}-wrap"))
}

/// A block of code with its buttons in the upper right corner, which show while the pointer is on the block. The copy
/// button and the code it copies are kept until one of them changes.
fn with_copy(card: El, name: &str, last_copied: Option<&str>, code: &str, wrap: Option<El>, k: &Kit) -> El {
    let is_copied = last_copied == Some(name);
    let kept = digest(&("copy-code", name, is_copied, k.dark, k.c.icon_base, k.c.bg_base, code));
    let copy = cached(kept, || {
        let code = code.trim_end_matches(['\n', '\r']);
        copies(last_copied, name, "Copy code", code.into(), k)
    });
    let corner = row()
        .gap(INLINE_GAP_TIGHT)
        .pin(None, Some(INLINE_GAP), Some(INLINE_GAP), None)
        .radius(BUTTON_ICON_XS_ROUNDED)
        .fill(markdown_surface(k));
    col()
        .key(format!("{name}-frame"))
        .w_full()
        .hover_group()
        .child(card)
        .child(corner.group_opacity(0.0, 1.0).children(wrap).child(copy))
}

#[cfg(test)]
mod tests {
    use rune::text;

    use super::*;

    fn can_select(el: &El) -> bool {
        el.text.as_ref().is_some_and(|text| text.selectable)
    }

    #[test]
    fn only_a_real_diff_block_gets_diff_frame() {
        let dialect = markdown_dialect();
        for words in [
            "```diff\n-a\n```",
            "- one\n  ~~~~ Patch\n  +b\n  ~~~~",
            "```sh\nls\n```\n\n```DIFF\n+a\n```",
            "> ```patch\n> +line\n> ```",
            "1. ```diff\n   -old\n   +new\n   ```",
        ] {
            assert!(has_diff(words, dialect), "{words}");
        }
        for words in [
            "A different diff, to dispatch a patch.",
            "```sh\ngit diff\n```\ndiff",
            "Inline ```diff``` inside prose.",
            "````md\n```diff\n-a\n```\n````",
            "```diff-stat\n1 file changed\n```",
        ] {
            assert!(!has_diff(words, dialect), "{words}");
        }
    }

    #[test]
    fn shared_dialect_preserves_html_block_and_inline_text() {
        let src = "<div>\nReadme intro.\n</div>\n\nReplace <column> with **width**.";
        let blocks = parse_cached_with(src, markdown_dialect());
        assert!(
            blocks
                .iter()
                .any(|block| matches!(block, Block::Para(para) if para.text.contains("Readme intro.")))
        );
        assert!(
            blocks
                .iter()
                .any(|block| matches!(block, Block::Para(para) if para.text.contains("<column>")))
        );
    }

    #[test]
    fn wrap_and_details_state_stay_isolated_per_document() {
        let mut wrapped = Wrapped::default();
        wrapped.toggle("chat-text-pane-a-live-1", 2);
        wrapped.toggle("chat-text-pane-a-live-1", 0);
        assert_eq!(wrapped.get("chat-text-pane-a-live-1").as_deref(), Some(&[0, 2][..]));
        assert_eq!(wrapped.get("chat-text-pane-b-live-1"), None);
        wrapped.toggle("chat-text-pane-a-live-1", 0);
        wrapped.toggle("chat-text-pane-a-live-1", 2);
        assert_eq!(wrapped.get("chat-text-pane-a-live-1"), None);

        let mut details = Details::default();
        details.set("chat-text-pane-a-plan-1", 0, true);
        assert_eq!(details.get("chat-text-pane-a-plan-1"), [(0, true)]);
        assert!(details.get("chat-text-pane-b-plan-1").is_empty());
        details.set("chat-text-pane-a-plan-1", 0, false);
        assert_eq!(details.get("chat-text-pane-a-plan-1"), [(0, false)]);
    }

    #[test]
    fn what_is_read_can_be_selected_and_what_is_pressed_cannot() {
        let pressed = row().on_press(|_: &mut App| {}).child(text("Open"));
        let off = row().role("button").child(text("Off"));
        let page = readable(col().child(col().child(text("Read"))).child(pressed).child(off));
        let selected = page.children.iter().map(|part| can_select(&part.children[0]));
        assert_eq!(Vec::from_iter(selected), [true, false, false]);
    }
}
