//! Right-click context menu (Open, Copy link) for links in Markdown.

use rune::{Cx, El, PointerPress, Tx};
use rune_kit::{KitCx as _, Menu, MenuItem};
use vibest_kernel::{App, Slot};
use vibest_state::markdown_files::Scope;

use crate::icons;
use crate::look::for_menu;

pub(crate) struct LinkMenu {
    at: PointerPress,
    url: String,
    scope: Scope,
    tag: (u64, u64),
    heading_slugs: Vec<String>,
    is_gone: bool,
}

pub(crate) static LINK_MENU: Slot<Option<LinkMenu>> = Slot::new();

pub(super) fn open(
    app: &mut App,
    at: PointerPress,
    url: String,
    scope: Scope,
    tag: (u64, u64),
    heading_slugs: Vec<String>,
    is_gone: bool,
) {
    app[&LINK_MENU] = Some(LinkMenu {
        at,
        url,
        scope,
        tag,
        heading_slugs,
        is_gone,
    });
}

pub(crate) fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(asked) = &app[&LINK_MENU] else {
        return;
    };
    let (url_open, scope, tag, heading_slugs) = (
        asked.url.clone(),
        asked.scope.clone(),
        asked.tag,
        asked.heading_slugs.clone(),
    );
    let url_copy = asked.url.clone();
    let open = MenuItem::new("Open")
        .key("markdown-link-open")
        .icon(&icons::EXTERNAL_LINK)
        .on_select_tx(move |app: &mut App, tx: &mut Tx| {
            app[&LINK_MENU] = None;
            super::handle_link(app, &url_open, &scope, tag, &heading_slugs, tx);
        });
    let copy = MenuItem::new("Copy link")
        .key("markdown-link-copy")
        .icon(&icons::FILES)
        .on_select_tx(move |app: &mut App, tx: &mut Tx| {
            app[&LINK_MENU] = None;
            tx.copy(url_copy.as_str());
        });
    let mut menu = Menu::new("markdown-link-menu")
        .at(asked.at.x, asked.at.y)
        .open(true)
        .on_close(|app: &mut App| app[&LINK_MENU] = None);
    if !asked.is_gone {
        menu = menu.item(open);
    }
    menu.item(copy).build_overlay(&for_menu(&cx.kit()), over);
}
