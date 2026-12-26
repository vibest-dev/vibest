//! The pictures that the agent's words name, as `![The page](docs/page.png)`: a file of its folder stands in the words
//! as a picture, and any other is a link.

use std::collections::HashMap;

use rune::Image;
use rune_kit::Markdown;
use rune_kit::markdown::{Block, InputEdit, InputTransform, parse};
use vibest_kernel::App;
use vibest_state::panel_tabs::file_name;
use vibest_ui::picture;

use crate::line::Drawing;

/// The most room a picture takes above the next words.
const HIGHEST: f32 = 480.0;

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
    /// Puts the pictures into the words with this id. One that was not read, or not yet, is a link.
    pub fn with_named(&self, drawn: Markdown, id: &str, words: &str) -> Markdown {
        let named = named(words);
        if named.is_empty() {
            return drawn;
        }
        let read = |address: &String| {
            let image = self.page.pictures.get(&name_of(id, address))?.clone()?;
            (image.is_ready() && image.error().is_none()).then(|| (address.clone(), image))
        };
        let read: HashMap<String, Image> = named.iter().filter_map(read).collect();
        let links = named.into_iter().filter(|address| !read.contains_key(address));
        let links: Vec<String> = links.collect();
        let key = links.clone();
        let id = id.to_owned();
        drawn
            .input_transform(InputTransform::new(move |words| as_links(words, &links)).key(key))
            .images(move |address| read.get(address).cloned())
            .image_frame(move |shown, frame| {
                let image = frame.image.clone();
                let [wide, high] = image.intrinsic_size().unwrap_or([1.0, 1.0]);
                let name = if frame.alt.is_empty() {
                    file_name(frame.src)
                } else {
                    frame.alt
                };
                shown
                    .key(format!("chat-named-{}", name_of(&id, frame.src)))
                    .max_w(wide.min(HIGHEST * wide / high))
                    .label(format!("Open {name}"))
                    .role("button")
                    .focusable(true)
                    .on_press(move |app: &mut App| picture::open(app, image.clone()))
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
