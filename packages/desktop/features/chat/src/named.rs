//! The pictures that the agent's words name, as `![The page](docs/page.png)`: a file of its folder stands in the words
//! as a picture, and any other is a link.

use std::collections::HashMap;

use rune::Image;
use rune_kit::Markdown;
use rune_kit::markdown::{Block, InputEdit, InputTransform, parse};
use vibest_client::preview::is_image;
use vibest_client::store::STORE;
use vibest_state::file_links::path_in;
use vibest_state::panel_tabs::file_name;
use vibest_ui::tile::blank;

use crate::file::place;
use crate::line::Drawing;

/// The room of a picture. In a narrow column it keeps its shape.
const PICTURE: [f32; 2] = [480.0, 320.0];

/// What a picture is read as: `words` are the id of those that name it, since other words may name a file that has
/// changed.
pub fn name_of(words: &str, address: &str) -> String {
    format!("{words}:{address}")
}

/// The addresses of the pictures that words name. Those in code are none.
pub fn named(words: &str) -> Vec<String> {
    fn collect(blocks: Vec<Block>, all: &mut Vec<String>) {
        for block in blocks {
            match block {
                Block::Image { src, .. } => all.push(src),
                Block::Quote(within) => collect(within, all),
                Block::List { items, .. } => items.into_iter().for_each(|item| collect(item, all)),
                _ => {}
            }
        }
    }
    let mut all = vec![];
    if words.contains("![") {
        collect(parse(words), &mut all);
    }
    all
}

/// Where the picture with this address is; None for one that is not in the `folder`.
pub fn picture_in(folder: Option<&str>, address: &str) -> Option<String> {
    path_in(folder?, address).filter(|path| is_image(path))
}

/// Writes these pictures as links. One without words of its own goes by the name of its file.
fn as_links(words: &str, addresses: &[String]) -> Vec<InputEdit> {
    let edits = words.match_indices("![").filter_map(|(at, mark)| {
        let (alt, rest) = words[at + mark.len()..].split_once("](")?;
        let rest = rest.strip_prefix('<').unwrap_or(rest);
        let address = addresses.iter().find(|address| rest.starts_with(address.as_str()))?;
        let name = if alt.is_empty() { file_name(address) } else { "" };
        (!alt.contains("![")).then(|| InputEdit::new(at..at + mark.len(), format!("[{name}")))
    });
    edits.collect()
}

impl Drawing<'_> {
    /// Puts the pictures into the words with this id. One of the agent's folder has its place from the start, and any
    /// other is a link.
    pub fn with_named(&self, drawn: Markdown, id: &str, words: &str) -> Markdown {
        let named = named(words);
        if named.is_empty() {
            return drawn;
        }
        let folder = self.app[&STORE].folder_of(self.pane).map(|(folder, _)| folder);
        let is_here = |address: &String| picture_in(folder.as_deref(), address).is_some();
        let (here, links): (Vec<String>, Vec<String>) = named.into_iter().partition(is_here);
        let read = |address: &String| {
            let image = self.page.pictures.get(&name_of(id, address))?.clone()?;
            Some((address.clone(), image))
        };
        let read: HashMap<String, Image> = here.iter().filter_map(read).collect();
        let (key, id, p) = (links.clone(), id.to_owned(), self.p.clone());
        let wide = self.width.min(PICTURE[0]);
        let room = [wide, wide * PICTURE[1] / PICTURE[0]];
        // The kit draws only what is read, so it gets an empty picture for each, and its frame is the place.
        let blank = blank(self.app);
        drawn
            .input_transform(InputTransform::new(move |words| as_links(words, &links)).key(key))
            .images(move |address| blank.clone().filter(|_| here.iter().any(|here| here == address)))
            .image_frame(move |_, frame| {
                let name = match frame.alt.is_empty() {
                    true => file_name(frame.src),
                    false => frame.alt,
                };
                let key = format!("chat-named-{}", name_of(&id, frame.src));
                place(key, name, read.get(frame.src), room, &p).w_full().max_w(wide)
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_name_pictures_and_code_does_not() {
        let words = "![Now](docs/now.png)\n\n- ![](a.png \"The first\")\n\n> ![b](<b c.png>)\n\n`![no](no.png)`";
        assert_eq!(named(words), ["docs/now.png", "a.png", "b c.png"]);
        assert!(named("A [link](docs/now.png), and an array![1]").is_empty());
    }

    #[test]
    fn a_picture_that_is_not_shown_is_a_link() {
        let words = "See ![Now](https://a.b/now.png), ![](docs/then.png) and ![Both](docs/both.png).";
        let mut links = String::from(words);
        let edits = as_links(words, &["https://a.b/now.png".into(), "docs/then.png".into()]);
        for edit in edits.into_iter().rev() {
            links.replace_range(edit.range, &edit.replacement);
        }
        let shown = "See [Now](https://a.b/now.png), [then.png](docs/then.png) and ![Both](docs/both.png).";
        assert_eq!(links, shown);
    }
}
