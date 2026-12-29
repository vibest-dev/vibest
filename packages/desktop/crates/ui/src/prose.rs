//! What a person reads. Its text can be selected and copied, over its paragraphs too, and every block of code in Markdown
//! has a button that copies it. What is pressed is none of it: names of buttons, tabs, rows and headings stay as they are.

use rune::el::ElFlags;
use rune::memo::{cached, digest, layout_with};
use rune::{El, KeyEvent, Tx, col, row};
use rune_kit::markdown::MissingImage;
use rune_kit::{Kit, Markdown};
use vibest_kernel::App;

use crate::feedback::{copies, last_copied};
use crate::messages;
use crate::style::{BUTTON_ICON_XS_ROUNDED, BUTTON_ICON_XS_SIZE, INLINE_GAP, markdown_look};

/// The room kept past the end of scrolling code so its last letter clears the copy button.
const CORNER: f32 = BUTTON_ICON_XS_SIZE + 2.0 * INLINE_GAP;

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

/// Markdown as it stands everywhere. `name` is its key, and its blocks of code go by it.
pub fn markdown(app: &App, name: &str, words: &str, k: &Kit) -> Markdown {
    let copied = last_copied(app).filter(|copied| copied.starts_with(name));
    let mut style = markdown_look(k);
    if words.contains('|')
        && let Some(width) = layout_with(name, width_of).filter(|&width| width > 0.0)
    {
        style = style.text_width(width);
    }
    let drawn = Markdown::new(words)
        .key(name)
        .style(style)
        .selectable(true)
        .scroll_wide(true)
        .wrap_anywhere(true)
        .missing_image(MissingImage::AltText)
        .link_help(|url| (!url.is_empty()).then(|| url.to_owned()))
        .link_help_key(())
        .on_link_tx(open_url)
        .code_frame_key((copied.clone(), k.dark));
    let (code, last, kit) = (format!("{name}-code"), copied.clone(), k.clone());
    let drawn = drawn.code_frame(move |mut card, block| {
        if !block.wrapped {
            clear_corner(&mut card);
        }
        let name = format!("{code}-{}", block.index);
        with_copy(card, &name, last.as_deref(), block.source, &kit)
    });
    // Rune keeps the words as they were drawn only without this frame.
    if !has_patch(words) {
        return drawn;
    }
    let (diff, kit) = (format!("{name}-diff"), k.clone());
    drawn.diff_frame(move |card, block| {
        let name = format!("{diff}-{}", block.index);
        with_copy(card, &name, copied.as_deref(), block.source, &kit)
    })
}

/// Whether a block of code is a diff, which has a frame of its own. In doubt it is.
fn has_patch(words: &str) -> bool {
    let mut fences = words.match_indices("```").chain(words.match_indices("~~~"));
    fences.any(|(at, _)| {
        let language = words[at..].trim_start_matches(['`', '~', ' ', '\t']);
        ["diff", "patch"].iter().any(|patch| {
            let start = language.get(..patch.len());
            start.is_some_and(|start| start.eq_ignore_ascii_case(patch))
        })
    })
}

fn width_of(rect: [f32; 4]) -> f32 {
    rect[2].floor()
}

/// Leaves room at the end of a scrolling code block so its last letter can scroll clear of the copy button, without
/// narrowing the card or its scroll bar. A block whose lines fit clear of the button does not scroll.
fn clear_corner(part: &mut El) {
    if part.key_ref() == Some("scroll-bar") {
        return;
    }
    part.expand_memo();
    if part.key_ref() == Some("scroll") {
        if let Some(content) = part.children.first_mut() {
            content.set_pr(CORNER);
        }
        return;
    }
    part.children.iter_mut().for_each(clear_corner);
}

/// A block of code with its button in the upper right corner, which shows while the pointer is on the block. The button
/// and the code it copies are kept until one of them changes.
fn with_copy(card: El, name: &str, last_copied: Option<&str>, code: &str, k: &Kit) -> El {
    let is_copied = last_copied == Some(name);
    let kept = digest(&("copy-code", name, is_copied, k.dark, k.c.icon_base, k.c.bg_base, code));
    let copy = cached(kept, || {
        let code = code.trim_end_matches(['\n', '\r']);
        copies(last_copied, name, "Copy code", code.into(), k)
    });
    let corner = row()
        .pin(None, Some(INLINE_GAP), Some(INLINE_GAP), None)
        .radius(BUTTON_ICON_XS_ROUNDED)
        .fill(k.c.layer_01);
    col()
        .key(format!("{name}-frame"))
        .w_full()
        .hover_group()
        .child(card)
        .child(corner.group_opacity(0.0, 1.0).child(copy))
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
        ] {
            assert!(has_patch(words), "{words}");
        }
        for words in ["A different diff, to dispatch a patch.", "```sh\ngit diff\n```\ndiff"] {
            assert!(!has_patch(words), "{words}");
        }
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
