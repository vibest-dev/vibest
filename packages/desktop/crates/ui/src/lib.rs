//! The design system: colours, text styles, motion and the parts the features draw with.
//!
//! Controls are Rune's kit, which [`look`] draws in our colours and sizes: `Button`, `TextInput`, `Select`, `Switch`,
//! `Menu`, `scroll_bar` and the others. What is here is what the kit does not have.

#![forbid(unsafe_code)]

pub mod apps;
pub mod beside;
pub mod changed;
pub mod choose;
pub mod clock;
pub mod comments;
pub mod dialog;
pub mod drag;
pub mod feedback;
pub mod hover;
pub mod icons;
pub mod lines;
pub mod link_tiles;
pub mod look;
pub mod markdown_files;
mod markdown_story;
pub mod marks;
pub mod messages;
pub mod motion;
mod palette;
pub mod parts;
pub mod picture;
pub mod prose;
pub mod qr;
pub mod reading;
pub mod recovery;
pub mod split;
pub mod still;
pub mod stories;
pub mod style;
pub mod tab_row;
pub mod theme;
pub mod things;
pub mod tile;
mod tokens;
pub mod tree;

use vibest_kernel::{Builder, Layer};

/// Adds the look, the questions and the messages to the app.
pub fn register(app: &mut Builder) {
    rune::text::set_icon_swap(Some(look::instead_of));
    app.slot(&look::LOOK)
        .slot(&clock::CLOCK)
        .slot(&dialog::ASKED)
        .slot(&choose::CHOOSING)
        .slot(&messages::MESSAGES)
        .slot(&messages::PLACES)
        .slot(&feedback::COPIED)
        .slot(&prose::DETAILS)
        .slot(&prose::WRAPPED)
        .slot(&prose::MATH)
        .slot(&split::OVER)
        .slot(&reading::POSITIONS)
        .slot(&beside::OPENED)
        .slot(&tab_row::ROWS)
        .slot(&hover::CARD)
        .on_poll(hover::poll)
        .slot(&still::STILL)
        .on_poll(still::poll)
        .slot(&stories::SHOWN)
        .slot(&marks::DRAFTS)
        .slot(&marks::story::DEMO)
        .slot(&markdown_files::HOOKS)
        .slot(&markdown_files::DECODED)
        .slot(&markdown_files::INDEX_CACHE)
        .slot(&markdown_files::LINK_MENU)
        .slot(&link_tiles::LINK_TILES)
        .slot(&tile::PICTURES)
        .slot(&picture::OPEN)
        .on_start(tile::start)
        .on_start(prose::start)
        .on_start(|app, _| messages::keep_off(app, |_| vec![comments::BAR.into()]))
        .layer(Layer::Menu, markdown_files::draw_link_menu)
        .layer(Layer::Dialog, picture::draw)
        .layer(Layer::Dialog, choose::draw)
        .layer(Layer::Dialog, dialog::draw)
        .layer(Layer::Message, messages::draw)
        .on_poll(messages::poll)
        .on_poll(feedback::poll)
        .on_poll(picture::poll)
        .on_poll(tile::poll)
        .on_poll(prose::poll);
}
