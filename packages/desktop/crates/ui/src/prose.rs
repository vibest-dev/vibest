//! What a person reads. Its text can be selected and copied, over its paragraphs too, and every block of code in Markdown
//! has a button that copies it and, when it overflows, a button that wraps its lines. What is pressed is none of it:
//! names of buttons, tabs, rows and headings stay as they are.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use rune::el::ElFlags;
use rune::memo::{cached, digest, layout_with};
use rune::{El, KeyEvent, Tx, col, row};
use rune_kit::markdown::Dialect;
use rune_kit::{Kit, Markdown};
use vibest_kernel::{App, Slot};

use crate::feedback::{copies, last_copied};
use crate::icons;
use crate::parts::icon_button;
use crate::style::{
    BUTTON_ICON_XS_ROUNDED, BUTTON_ICON_XS_SIZE, INLINE_GAP, INLINE_GAP_TIGHT, markdown_look, markdown_surface,
};

/// The room kept past the end of scrolling code so its last letter clears the copy button, or both the wrap and copy
/// buttons when the block overflows.
const CORNER: f32 = BUTTON_ICON_XS_SIZE + 2.0 * INLINE_GAP;
const CORNER_TWO: f32 = 2.0 * BUTTON_ICON_XS_SIZE + INLINE_GAP_TIGHT + 2.0 * INLINE_GAP;

/// Which `<details>` blocks the person opened or closed, keyed by document name and block index.
#[derive(Default)]
pub(crate) struct Details(HashMap<(String, usize), bool>);

pub(crate) static DETAILS: Slot<Details> = Slot::new();

/// Which code blocks the person toggled to soft-wrap, keyed by document name and block index.
#[derive(Default)]
pub(crate) struct Wrapped(HashSet<(String, usize)>);

pub(crate) static WRAPPED: Slot<Wrapped> = Slot::new();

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

/// The Markdown dialect shared by every view that draws or searches Markdown. `hard_breaks` stays off so ordinary
/// single line breaks follow CommonMark.
pub fn markdown_dialect() -> Dialect {
    Dialect::new()
        .alerts(true)
        .footnotes(true)
        .html_breaks(true)
        .html_as_text(true)
        .autolink_code(true)
        .details(true)
}

/// Markdown as it stands everywhere. `name` is its key, and its blocks of code go by it.
pub fn markdown(app: &App, name: &str, words: &str, k: &Kit) -> Markdown {
    let copied = last_copied(app).filter(|copied| copied.strip_prefix(name).is_some_and(|rest| rest.starts_with('-')));
    let mut style = markdown_look(k);
    let needs_width = words.contains('|') || words.contains("```") || words.contains("~~~");
    if needs_width && let Some(width) = layout_with(name, width_of).filter(|&width| width > 0.0) {
        style = style.text_width(width);
    }
    let wrapped = wrapped_for(app, name);
    let drawn = match blank_html_comments(words) {
        Cow::Borrowed(text) => Markdown::new(text),
        Cow::Owned(text) => Markdown::new(text),
    };
    let drawn = drawn
        .key(name)
        .style(style)
        .dialect(markdown_dialect())
        .selectable(true)
        .scroll_wide(true)
        .wrap_anywhere(true)
        .on_link_tx(|_: &mut App, url: &str, tx: &mut Tx| drop(tx.open_url(url)))
        .link_help(|url| Some(url.to_owned()))
        .link_help_key(())
        .code_wrap_key(wrapped.clone())
        .code_wrap(move |index, _| wrapped.binary_search(&index).is_ok())
        .code_frame_key((copied.clone(), k.dark, name));
    // Attach the interactive `<details>` handler only when the document has one, so documents without `<details>` keep
    // whole-document memoization in Rune.
    let drawn = match has_details(words) {
        true => {
            let overrides = details_for(app, name);
            let doc = name.to_string();
            drawn.details(
                move |index, open_attr| {
                    overrides
                        .binary_search_by_key(&index, |&(at, _)| at)
                        .map_or(open_attr, |pos| overrides[pos].1)
                },
                move |app: &mut App, index, next_open, _| {
                    app[&DETAILS].0.insert((doc.clone(), index), next_open);
                },
            )
        }
        false => drawn,
    };
    let (code, doc, last, kit) = (format!("{name}-code"), name.to_string(), copied.clone(), k.clone());
    let drawn = drawn.code_frame(move |mut card, block| {
        let show_wrap = !block.open && (block.wrapped || block.overflows());
        if !block.wrapped {
            clear_corner(&mut card, if show_wrap { CORNER_TWO } else { CORNER });
        }
        let key = format!("{code}-{}", block.index);
        let wrap = show_wrap.then(|| wrap_button(&doc, &key, block.index, block.wrapped, &kit));
        with_copy(card, &key, last.as_deref(), block.source, wrap, &kit)
    });
    // Rune keeps the words as they were drawn only without this frame.
    if !has_patch(words) {
        return drawn;
    }
    let (diff, kit) = (format!("{name}-diff"), k.clone());
    drawn.diff_frame(move |card, block| {
        let name = format!("{diff}-{}", block.index);
        with_copy(card, &name, copied.as_deref(), block.source, None, &kit)
    })
}

fn wrapped_for(app: &App, name: &str) -> Rc<[usize]> {
    let mut indices: Vec<usize> = app[&WRAPPED]
        .0
        .iter()
        .filter(|(doc, _)| doc == name)
        .map(|&(_, index)| index)
        .collect();
    indices.sort_unstable();
    Rc::from(indices)
}

fn details_for(app: &App, name: &str) -> Vec<(usize, bool)> {
    let mut states: Vec<(usize, bool)> = app[&DETAILS]
        .0
        .iter()
        .filter(|((doc, _), _)| doc == name)
        .map(|(&(_, index), &open)| (index, open))
        .collect();
    states.sort_unstable_by_key(|&(index, _)| index);
    states
}

/// Whether `words` contains a `<details` tag in any ASCII case.
fn has_details(words: &str) -> bool {
    const NEEDLE: &[u8] = b"<details";
    words
        .as_bytes()
        .windows(NEEDLE.len())
        .any(|window| window.eq_ignore_ascii_case(NEEDLE))
}

/// Parses a line's CommonMark code fence opening or closing marker after optional blockquote (`>`) prefixes and list
/// indentation.
fn fence_marker(mut line: &str) -> Option<(u8, usize, &str)> {
    loop {
        let trimmed = line.trim_start_matches([' ', '\t']);
        if let Some(rest) = trimmed.strip_prefix('>') {
            line = rest;
        } else if let Some(rest) = trimmed
            .strip_prefix("- ")
            .or_else(|| trimmed.strip_prefix("* "))
            .or_else(|| trimmed.strip_prefix("+ "))
        {
            line = rest;
        } else {
            line = trimmed;
            break;
        }
    }
    let bytes = line.as_bytes();
    let first = *bytes.first()?;
    if first != b'`' && first != b'~' {
        return None;
    }
    let len = bytes.iter().take_while(|&&byte| byte == first).count();
    (len >= 3).then(|| (first, len, &line[len..]))
}

/// Whether a block of code is a diff, which has a frame of its own.
fn has_patch(words: &str) -> bool {
    let mut open: Option<(u8, usize)> = None;
    for line in words.lines() {
        let Some((ch, len, rest)) = fence_marker(line) else {
            continue;
        };
        match open {
            Some((open_ch, open_len)) => {
                if ch == open_ch && len >= open_len && rest.trim_matches([' ', '\t', '\r']).is_empty() {
                    open = None;
                }
            }
            None => {
                // Backtick info strings may not contain backticks (CommonMark §4.5).
                if ch == b'`' && rest.contains('`') {
                    continue;
                }
                let lang = rest
                    .trim_start_matches([' ', '\t'])
                    .split([' ', '\t', '\r'])
                    .next()
                    .unwrap_or("");
                if lang.eq_ignore_ascii_case("diff") || lang.eq_ignore_ascii_case("patch") {
                    return true;
                }
                open = Some((ch, len));
            }
        }
    }
    false
}

fn find_closing_backticks(bytes: &[u8], mut pos: usize, ticks: usize) -> Option<usize> {
    while pos < bytes.len() {
        if bytes[pos] == b'`' {
            let run = bytes[pos..].iter().take_while(|&&byte| byte == b'`').count();
            if run == ticks {
                return Some(pos + run);
            }
            pos += run;
        } else {
            pos += 1;
        }
    }
    None
}

/// Blanks HTML comments (`<!-- ... -->`) outside code fences and inline code spans with ASCII spaces while keeping `\r`,
/// `\n` and exact byte length. Rune's `html_as_text(true)` draws comments literally; blanking in place hides them without
/// shifting source byte offsets used by highlights and transforms.
fn blank_html_comments(words: &str) -> Cow<'_, str> {
    if !words.contains("<!--") {
        return Cow::Borrowed(words);
    }
    let bytes = words.as_bytes();
    let mut out: Option<Vec<u8>> = None;
    let mut fence: Option<(u8, usize)> = None;
    let mut i = 0;
    let mut at_line_start = true;
    while i < bytes.len() {
        if at_line_start {
            let line_end = bytes[i..]
                .iter()
                .position(|&byte| byte == b'\n')
                .map_or(bytes.len(), |n| i + n);
            let line = &words[i..line_end];
            if let Some((ch, len, rest)) = fence_marker(line) {
                match fence {
                    Some((open_ch, open_len)) => {
                        if ch == open_ch && len >= open_len && rest.trim_matches([' ', '\t', '\r']).is_empty() {
                            fence = None;
                        }
                        i = (line_end + 1).min(bytes.len());
                        continue;
                    }
                    None if ch == b'~' || !rest.contains('`') => {
                        fence = Some((ch, len));
                        i = (line_end + 1).min(bytes.len());
                        continue;
                    }
                    None => {}
                }
            }
            if fence.is_some() {
                i = (line_end + 1).min(bytes.len());
                continue;
            }
            at_line_start = false;
        }
        if bytes[i] == b'\n' {
            at_line_start = true;
            i += 1;
            continue;
        }
        if bytes[i] == b'`' {
            let ticks = bytes[i..].iter().take_while(|&&byte| byte == b'`').count();
            if let Some(close) = find_closing_backticks(bytes, i + ticks, ticks) {
                i = close;
                continue;
            }
            i += ticks;
            continue;
        }
        if bytes[i..].starts_with(b"<!--")
            && !(i > 0 && bytes[i - 1] == b'\\')
            && let Some(rel) = words[i + 4..].find("-->")
        {
            let end = i + 4 + rel + 3;
            let buf = out.get_or_insert_with(|| bytes.to_vec());
            for byte in &mut buf[i..end] {
                if *byte != b'\n' && *byte != b'\r' {
                    *byte = b' ';
                }
            }
            at_line_start = false;
            i = end;
            continue;
        }
        i += 1;
    }
    match out {
        Some(buf) => Cow::Owned(String::from_utf8(buf).unwrap_or_else(|_| words.to_owned())),
        None => Cow::Borrowed(words),
    }
}

fn width_of(rect: [f32; 4]) -> f32 {
    rect[2].floor()
}

/// Leaves room at the end of a scrolling code block so its last letter can scroll clear of its corner buttons, without
/// narrowing the card or its scroll bar. A block whose lines fit clear of the buttons does not scroll.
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
    icon_button(&icons::WRAP_TEXT, label, wrapped)
        .on_press(move |app: &mut App, _: &mut Tx| {
            let key = (doc.clone(), index);
            if !app[&WRAPPED].0.remove(&key) {
                app[&WRAPPED].0.insert(key);
            }
        })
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
    fn only_a_block_that_is_a_diff_is_one() {
        for words in [
            "```diff\n-a\n```",
            "- one\n  ~~~~ Patch\n  +b\n  ~~~~",
            "```sh\nls\n```\n\n```DIFF\n+a\n```",
            "> ```patch\n> +line\n> ```",
            "- ```diff\n  -old\n  +new\n  ```",
        ] {
            assert!(has_patch(words), "{words}");
        }
        for words in [
            "A different diff, to dispatch a patch.",
            "```sh\ngit diff\n```\ndiff",
            "Inline ```diff``` inside prose.",
            "````md\n```diff\n-a\n```\n````",
            "```diff-stat\n1 file changed\n```",
        ] {
            assert!(!has_patch(words), "{words}");
        }
    }

    #[test]
    fn html_comments_are_blanked_outside_code_without_shifting_offsets() {
        let plain = "No comments here <kbd>Shift</kbd>.";
        assert!(matches!(blank_html_comments(plain), Cow::Borrowed(_)));

        let block = "Before\n\n<!-- hidden 中文 comment -->\n\nAfter";
        let shown = blank_html_comments(block);
        assert_eq!(shown.len(), block.len());
        assert!(!shown.contains("hidden"));
        assert!(!shown.contains("<!--"));
        assert_eq!(shown.find("After"), block.find("After"));

        let multiline = "Top\n<!--\nline one\nline two\n-->\nBottom";
        let shown = blank_html_comments(multiline);
        assert_eq!(shown.len(), multiline.len());
        assert_eq!(shown.lines().count(), multiline.lines().count());
        assert_eq!(shown.find("Bottom"), multiline.find("Bottom"));

        let in_code = "Inline `<!-- keep -->` and fence:\n```html\n<!-- keep too -->\n```\n<!-- drop -->";
        let shown = blank_html_comments(in_code);
        assert_eq!(shown.len(), in_code.len());
        assert!(shown.contains("`<!-- keep -->`"));
        assert!(shown.contains("<!-- keep too -->"));
        assert!(!shown.contains("drop"));

        let only_code = "```html\n<!-- stay -->\n```";
        assert!(matches!(blank_html_comments(only_code), Cow::Borrowed(_)));
    }

    #[test]
    fn details_tag_detection_ignores_ascii_case() {
        assert!(has_details("<details><summary>Open</summary></details>"));
        assert!(has_details("<DETAILS open>\nBody\n</DETAILS>"));
        assert!(!has_details("Ordinary details without a tag."));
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
