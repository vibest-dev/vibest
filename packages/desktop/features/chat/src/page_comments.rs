//! Renders an outgoing live-page comments message inside the Chat view as a clickable numbered list (clicking a row
//! opens the page and flashes the part) with a collapsible "What the agent gets" disclosure showing the exact raw text.

use rune::{Cursor, El, Tx, col, el, row, text};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::comments::ParsedPageComments;
use vibest_ui::parts::{chat_bubble, chevron, ringed};
use vibest_ui::prose::selectable;
use vibest_ui::style::{
    BADGE_TYPOGRAPHY, INLINE_GAP_TIGHT, RADIUS_MD, RADIUS_XS, SIZE_TILE_SM, SPACING_0_5, SPACING_1, SPACING_2, TEXT_SM,
    TEXT_SM_MEDIUM, TEXT_XS,
};

use crate::conversation::toggle;
use crate::line::Drawing;

const MAX_LIST_WIDTH: f32 = 380.0;

/// Own-message bubble showing parsed live-page comments as a numbered list plus "What the agent gets".
pub(crate) fn view(draw: &Drawing<'_>, key: &str, parsed: &ParsedPageComments, raw: &str, opacity: f32) -> El {
    let p = draw.p;
    let width = (draw.width * 0.8).min(MAX_LIST_WIDTH);
    let count = match parsed.items.len() {
        1 => "1 comment".to_owned(),
        n => format!("{n} comments"),
    };
    let head = text(format!("{count} on {}", parsed.file))
        .font(TEXT_SM_MEDIUM)
        .color(p.foreground)
        .truncate()
        .w_full()
        .px(SPACING_2)
        .pb(SPACING_1);

    let rows = parsed.items.iter().enumerate().map(|(idx, item)| {
        let number = idx + 1;
        let subtitle = item.subtitle();
        let pane = draw.pane.to_owned();
        let path = parsed.path.clone();
        let selector = item.selector.clone();
        let line = item.line;

        let badge = el()
            .size(SIZE_TILE_SM, SIZE_TILE_SM)
            .mt(SPACING_0_5)
            .radius(SIZE_TILE_SM / 2.0)
            .fill(p.link)
            .center()
            .child(text(number.to_string()).font(BADGE_TYPOGRAPHY).color(p.link_foreground));
        let words = col()
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .child(
                text(item.comment.as_str())
                    .font(TEXT_SM)
                    .color(p.foreground)
                    .wrap_anywhere()
                    .w_full(),
            )
            .child(
                text(subtitle.as_str())
                    .font(TEXT_XS)
                    .color(p.muted_foreground)
                    .truncate()
                    .w_full(),
            );
        ringed(
            row()
                .key(format!("chat-page-note-{key}-{number}"))
                .role("button")
                .label(format!("Comment {number}: {}, {subtitle}", item.comment))
                .focusable(true)
                .cursor(Cursor::Pointer)
                .w_full()
                .items_start()
                .gap(SPACING_2)
                .px(SPACING_2)
                .py(SPACING_1)
                .radius(RADIUS_MD)
                .hover_fill(p.accent)
                .on_press(move |app: &mut App| {
                    app[&STORE].open_page_part(&pane, &path, selector.clone(), line);
                })
                .child(badge)
                .child(words),
            p,
        )
    });

    let raw_key = format!("{key}-raw");
    let is_open = draw.is_open(&raw_key);
    let pane = draw.pane.to_owned();
    let toggle_key = raw_key.clone();
    let disclosure = ringed(
        row()
            .key(format!("chat-page-raw-{key}"))
            .role("button")
            .label("What the agent gets")
            .expanded(is_open)
            .focusable(true)
            .cursor(Cursor::Pointer)
            .gap(INLINE_GAP_TIGHT)
            .px(SPACING_2)
            .py(SPACING_1)
            .center_y()
            .radius(RADIUS_XS)
            .hover_group()
            .self_start()
            .child(chevron(is_open, p))
            .child(
                text("What the agent gets")
                    .font(TEXT_XS)
                    .color(p.muted_foreground)
                    .group_color(p.foreground),
            )
            .on_press(move |app: &mut App, tx: &mut Tx| toggle(app, &pane, &toggle_key, tx)),
        p,
    );
    let raw_block = is_open.then(|| {
        col()
            .key(format!("chat-page-raw-text-{key}"))
            .w_full()
            .px(SPACING_2)
            .pt(SPACING_1)
            .child(selectable(
                text(raw)
                    .font(TEXT_XS.mono())
                    .color(p.muted_foreground)
                    .wrap_anywhere()
                    .w_full(),
            ))
    });

    chat_bubble(col(), true, p)
        .key(format!("chat-page-notes-{key}"))
        .opacity(opacity)
        .w(width)
        .px(SPACING_2)
        .child(head)
        .children(rows)
        .child(disclosure)
        .children(raw_block)
}
