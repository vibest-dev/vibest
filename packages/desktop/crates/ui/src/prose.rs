//! What a person reads. Its text can be selected and copied, over its paragraphs too, and every block of code in Markdown
//! has a button that copies it. What is pressed is none of it: names of buttons, tabs, rows and headings stay as they are.

use rune::el::ElFlags;
use rune::{El, Tx, col, row};
use rune_kit::{Kit, Markdown};
use vibest_kernel::App;

use crate::feedback::{copies, last_copied};
use crate::style::{BUTTON_ICON_XS_SIZE, INLINE_GAP, markdown_look};

/// The room that the button takes from the lines of a block of code, so that it lies over none of them.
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

/// Markdown as it stands everywhere. `name` is its key, and its blocks of code go by it.
pub fn markdown(app: &App, name: &str, words: &str, k: &Kit) -> Markdown {
    let copied = last_copied(app).filter(|copied| copied.starts_with(name));
    let drawn = Markdown::new(words)
        .key(name)
        .style(markdown_look(k))
        .selectable(true)
        .on_link_tx(|_: &mut App, url: &str, tx: &mut Tx| drop(tx.open_url(url)))
        .code_frame_key((copied.clone(), k.dark));
    let (code, last, kit) = (format!("{name}-code"), copied.clone(), k.clone());
    let drawn = drawn.code_frame(move |card, block| {
        let name = format!("{code}-{}", block.index);
        with_copy(card.pr(CORNER), &name, last.as_deref(), block.source, &kit)
    });
    // Rune draws words with this frame anew each time.
    if !words.contains("diff") && !words.contains("patch") {
        return drawn;
    }
    let (diff, kit) = (format!("{name}-diff"), k.clone());
    drawn.diff_frame(move |mut card, block| {
        card.expand_memo();
        for line in &mut card.children {
            line.set_pr(CORNER);
        }
        let name = format!("{diff}-{}", block.index);
        with_copy(card, &name, copied.as_deref(), block.source, &kit)
    })
}

/// A block of code with its button in the upper right corner, which shows while the pointer is on the block.
fn with_copy(card: El, name: &str, last_copied: Option<&str>, code: &str, k: &Kit) -> El {
    let copy = copies(
        last_copied,
        name,
        "Copy code",
        code.trim_end_matches(['\n', '\r']).into(),
        k,
    );
    let corner = row().pin(None, Some(INLINE_GAP), Some(INLINE_GAP), None);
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
    fn what_is_read_can_be_selected_and_what_is_pressed_cannot() {
        let pressed = row().on_press(|_: &mut App| {}).child(text("Open"));
        let off = row().role("button").child(text("Off"));
        let page = readable(col().child(col().child(text("Read"))).child(pressed).child(off));
        let selected = page.children.iter().map(|part| can_select(&part.children[0]));
        assert_eq!(Vec::from_iter(selected), [true, false, false]);
    }
}
