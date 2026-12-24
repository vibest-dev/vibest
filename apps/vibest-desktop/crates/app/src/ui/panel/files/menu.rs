//! What can be done with a file: the menu of the open one, and of a row in the tree.

use std::path::PathBuf;

use gpui_kit::component::menu::{PopupMenu, PopupMenuItem};
use gpui_kit::{App, ClipboardItem, Entity};
use vibest_state::file_meta::relative_file_path;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{PanelFile, PanelTab};

use super::change_panel;
use super::preview::Preview;
use crate::store::Store;
use crate::style::INLINE_ICON;
use crate::ui::parts::icon;

/// The menu of the open file.
pub fn file_actions(
    menu: PopupMenu,
    file: &PanelFile,
    cwd: Option<&str>,
    store: &Entity<Store>,
    preview: &Entity<Preview>,
    cx: &App,
) -> PopupMenu {
    let shown = preview.read(cx);
    let menu = match (shown.is_markdown(), shown.is_source()) {
        (true, source) => {
            let label = if source { "Preview Markdown" } else { "View source" };
            let store = store.clone();
            menu.item(item(label, "file-text", move |cx| {
                change_panel(&store, |panel| panel.md_source = !source, cx);
            }))
        }
        (false, _) => menu,
    };
    let menu = match (shown.is_code(), shown.wraps()) {
        (true, wraps) => {
            let label = if wraps { "Disable soft wrap" } else { "Enable soft wrap" };
            let preview = preview.clone();
            menu.item(
                PopupMenuItem::new(label)
                    .icon(icon("layers", INLINE_ICON))
                    .on_click(move |_, window, cx| {
                        preview.update(cx, |preview, cx| preview.set_wrap(!wraps, window, cx));
                    }),
            )
        }
        (false, _) => menu,
    };
    let store = store.clone();
    let menu = menu
        .item(item("Show changes", "git-compare", move |cx| {
            store.update(cx, |store, cx| store.show_tab(PanelTab::Changes, cx));
        }))
        .separator();
    path_actions(menu, file, false, relative_file_path(file, cwd), "Copy path")
}

/// The menu of a file or folder in the tree.
pub fn tree_actions(menu: PopupMenu, file: PanelFile, path: &str, folder: bool, store: &Entity<Store>) -> PopupMenu {
    let menu = match folder {
        true => menu,
        false => {
            let (store, file) = (store.clone(), file.clone());
            menu.item(item("Open", "file-text", move |cx| {
                let file = PanelItem::File(file.clone());
                store.update(cx, |store, cx| store.open_item(file, false, cx));
            }))
            .separator()
        }
    };
    path_actions(menu, &file, folder, Some(path), "Copy full path")
}

fn path_actions(
    menu: PopupMenu,
    file: &PanelFile,
    folder: bool,
    relative: Option<&str>,
    label: &'static str,
) -> PopupMenu {
    let menu = match relative {
        Some(relative) if !relative.is_empty() => menu.item(copy("Copy relative path", "files", relative)),
        _ => menu,
    };
    let menu = menu.item(copy(label, "file-text", &file.path));
    if file.on.is_some() || !cfg!(target_os = "macos") {
        return menu;
    }
    let path = PathBuf::from(&file.path);
    let menu = match folder {
        true => menu,
        false => {
            let path = path.clone();
            menu.item(item(
                "Open in default app",
                "mods/vibest-prs/external-link.svg",
                move |cx| cx.open_with_system(&path),
            ))
        }
    };
    menu.item(item("Reveal in Finder", "folder", move |cx| cx.reveal_path(&path)))
}

fn copy(label: &'static str, glyph: &str, text: &str) -> PopupMenuItem {
    let text = text.to_string();
    item(label, glyph, move |cx| {
        cx.write_to_clipboard(ClipboardItem::new_string(text.clone()));
    })
}

fn item(label: &'static str, glyph: &str, on_click: impl Fn(&mut App) + 'static) -> PopupMenuItem {
    PopupMenuItem::new(label)
        .icon(icon(glyph, INLINE_ICON))
        .on_click(move |_, _, cx| on_click(cx))
}
