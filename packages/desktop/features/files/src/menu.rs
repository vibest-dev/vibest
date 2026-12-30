//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/menu.rs at c1ba40413; changed: the menu of
//! Rune's kit.
//!
//! What can be done with a file: the menu of the open one, and of a row in the tree.

use rune::{Cx, El};
use rune_kit::{KitCx as _, Menu, MenuEntry, MenuItem, MenuState};
use vibest_client::editors;
use vibest_client::files_page::{open_in_program, reveal_in_finder};
use vibest_client::preview::Content;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::file_meta::relative_file_path;
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::icons;
use vibest_ui::look::for_menu;

use crate::{Files, PAGE, PageId, open_file, web};

pub const ACTIONS: &str = "files-actions";

/// What the open menu is of.
#[derive(Clone, Debug, PartialEq)]
pub enum MenuOf {
    /// The open file.
    Actions,
    /// A file or folder in the tree, and where it was clicked.
    Row(String, f32, f32),
}

impl Files {
    pub fn open_menu(&mut self, of: MenuOf) {
        self.menu_of = Some(of);
        self.menu = MenuState::with_open(true);
    }
}

pub fn toggle_actions(files: &mut Files) {
    match files.menu.is_open() {
        true => files.menu = MenuState::with_open(false),
        false => files.open_menu(MenuOf::Actions),
    }
}

pub(crate) fn menus(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(id) = crate::focused(app) else { return };
    let files = &app[&PAGE][id];
    let of = files.menu_of.as_ref().filter(|_| files.menu.is_open());
    let menu = match (of, files.page.file(), files.page.folder()) {
        (Some(MenuOf::Actions), Some(file), folder) => {
            let cwd = folder.and_then(|folder| folder.root().cwd.as_deref());
            let menu = file_actions(app, id, Menu::new(id.key(ACTIONS)));
            let menu = copy_paths(menu, file, relative_file_path(file, cwd), "Copy path");
            path_actions(app, cx, id, menu, file, false)
        }
        (Some(MenuOf::Row(path, x, y)), _, Some(folder)) => {
            let (file, is_folder) = (folder.root().file(path), files.tree.is_folder(path));
            let menu = Menu::new("files-row-menu").at(*x, *y);
            let menu = match is_folder {
                true => menu,
                false => {
                    let file = file.clone();
                    let open = MenuItem::new("Open").icon(&icons::FILE_TEXT);
                    menu.item(open.on_select(move |app: &mut App| open_file(app, file.clone())))
                        .separator()
                }
            };
            let menu = copy_paths(menu, &file, Some(path.as_str()), "Copy full path");
            path_actions(app, cx, id, menu, &file, is_folder)
        }
        _ => return,
    };
    menu.open_state(&files.menu, move |app: &mut App| &mut app[&PAGE][id].menu)
        .build_overlay(&for_menu(&cx.kit()), over);
}

fn file_actions(app: &App, id: PageId, mut menu: Menu) -> Menu {
    let files = &app[&PAGE][id];
    let is_source = app[&STORE].panel().focused().options.md_source;
    let is_page = web::has_page(app, crate::Target::Page(id));
    let (is_markdown, is_text) = match files.page.preview().content() {
        Content::Text { document, .. } => (document.is_some(), true),
        _ => (false, false),
    };
    let is_document = is_markdown || is_page;
    if is_document {
        let (label, key, glyph) = match (is_source, is_page) {
            (true, true) => ("Preview page", "files-preview-page", &icons::EYE),
            (true, false) => ("Preview Markdown", "files-preview-md", &icons::EYE),
            (false, _) => ("View source", "files-view-source", &icons::FILE_TEXT),
        };
        let item = MenuItem::new(label).key(key).icon(glyph);
        menu = menu.item(item.on_select(move |app: &mut App| {
            app[&STORE].change_panel(|panel| panel.focused_mut().options.md_source = !is_source)
        }));
    }
    if is_page && files.page.folder().is_some() {
        let item = MenuItem::new("Search files")
            .key("files-menu-search")
            .icon(&icons::SEARCH);
        menu = menu.item(item.on_select_tx(move |app: &mut App, tx| crate::tree::search(app, id, tx)));
    }
    if is_text && (is_source || !is_document) {
        let label = match files.preview.wraps() {
            true => "Disable soft wrap",
            false => "Enable soft wrap",
        };
        let item = MenuItem::new(label).key("files-wrap").icon(&icons::LAYERS);
        menu = menu.item(item.on_select(move |app: &mut App| app[&PAGE][id].preview.toggle_wrap()));
    }
    // A text has an item above.
    match is_text {
        true => menu.separator(),
        false => menu,
    }
}

fn copy_paths(menu: Menu, file: &PanelFile, relative: Option<&str>, label: &str) -> Menu {
    let copy = |label: &str, text: &str| {
        let text = text.to_string();
        MenuItem::new(label).on_select_tx(move |_: &mut App, tx| tx.copy(text.as_str()))
    };
    let menu = match relative {
        Some(relative) if !relative.is_empty() => menu.item(copy("Copy relative path", relative).icon(&icons::FILES)),
        _ => menu,
    };
    menu.item(copy(label, &file.path).icon(&icons::FILE_TEXT))
}

fn path_actions(app: &App, cx: &Cx<App>, id: PageId, menu: Menu, file: &PanelFile, is_folder: bool) -> Menu {
    if file.on.is_some() || !cfg!(target_os = "macos") {
        return menu;
    }
    let (opened, revealed) = (file.path.clone(), file.path.clone());
    let menu = match is_folder {
        true => menu,
        false => menu.item(
            MenuItem::new("Open in default app")
                .icon(&icons::EXTERNAL_LINK)
                .on_select(move |app: &mut App| open_in_program(&app[&STORE], &opened)),
        ),
    };
    let page = &app[&PAGE][id].page;
    let menu = if !is_folder && !page.editors.installed.is_empty() {
        let line = page
            .file()
            .filter(|open| open.same(file))
            .and_then(|_| crate::preview::editor_line(app, cx, id));
        let choices = page.editors.installed.iter().cloned().map(|editor| {
            let path = file.path.clone();
            let item = MenuItem::new(editor.name).key(format!("files-editor-{}", editor.name));
            MenuEntry::item(item.on_select(move |app: &mut App| {
                app[&PAGE][id].page.editors.choose(editor.name);
                editors::open(&app[&STORE], &editor, &path, line);
            }))
        });
        menu.item(
            MenuItem::new("Open in…")
                .key("files-open-in")
                .icon(&icons::EXTERNAL_LINK)
                .submenu_entries(choices.collect()),
        )
    } else {
        menu
    };
    menu.item(
        MenuItem::new("Reveal in Finder")
            .icon(&icons::FOLDER)
            .on_select(move |app: &mut App| reveal_in_finder(&app[&STORE], &revealed)),
    )
}
