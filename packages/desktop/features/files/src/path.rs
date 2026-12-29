//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/files/breadcrumbs.rs at c1ba40413; changed: the
//! menu of Rune's kit, which has the arrows.
//!
//! The path of the open file. Each part lists its folder, from which another file can be opened.

use rune::{Cx, El, icon, row, text};
use rune_kit::{Kit, KitCx as _, Menu, MenuItem};
use vibest_client::files_page::FilesPage;
use vibest_kernel::App;
use vibest_state::file_meta::Breadcrumb;
use vibest_state::panel_tabs::{PanelFile, file_name};
use vibest_ui::icons;
use vibest_ui::look::for_menu;
use vibest_ui::parts::{file_glyph, icon_place, menu_note};
use vibest_ui::style::{
    BUTTON_XS_HEIGHT, BUTTON_XS_ROUNDED, INLINE_GAP_TIGHT, SIZE_ICON_SM, SIZE_POPOVER, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::{PAGE, PageId, open_file, with_page};

fn menu_key(id: PageId, at: usize) -> String {
    id.key(&format!("file-path-{at}"))
}

pub fn view(id: PageId, page: &FilesPage, k: &Kit, p: &Palette) -> El {
    let parts = page.crumbs().into_iter().enumerate();
    row()
        .key("file-path")
        .ml(-INLINE_GAP_TIGHT)
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .center_y()
        .scroll_x()
        .children(parts.map(|(at, crumb)| part(id, page, at, crumb, k, p)))
}

fn part(id: PageId, page: &FilesPage, at: usize, crumb: Breadcrumb, k: &Kit, p: &Palette) -> El {
    let (tone, font, width) = match crumb.is_file {
        true => (p.foreground, TEXT_SM, 176.0),
        false => (p.muted_foreground, TEXT_XS, 106.0),
    };
    let between = (at > 0).then(|| icon(&icons::CHEVRON_RIGHT, SIZE_ICON_SM).color(p.muted_foreground));
    let button = row()
        .key(format!("file-path-part-{at}"))
        .label(crumb.label.as_str())
        .focusable(true)
        .help(crumb.path.as_str())
        .h(BUTTON_XS_HEIGHT)
        .px(INLINE_GAP_TIGHT)
        .center_y()
        .radius(BUTTON_XS_ROUNDED)
        .hover_fill(p.accent)
        .child(
            text(crumb.label.as_str())
                .font(font)
                .color(tone)
                .truncate()
                .max_w(width),
        );
    let is_open = page.listed().is_some_and(|listed| listed.part == crumb.path);
    let trigger = Menu::new(menu_key(id, at))
        .trigger(button)
        .open(is_open)
        .on_toggle(move |app: &mut App| {
            let (part, folder) = (crumb.path.clone(), crumb.directory.clone());
            with_page(app, id, |page, store| match is_open {
                true => page.close_list(),
                false => page.list(store, part, folder),
            });
        });
    row().center_y().children(between).child(trigger.build_trigger(k))
}

/// Lists a folder, or opens a file.
fn choose(app: &mut App, id: PageId, path: &str, is_folder: bool) {
    let page = &app[&PAGE][id].page;
    let part = page.listed().map(|listed| listed.part.clone());
    match part.filter(|_| is_folder) {
        Some(part) => with_page(app, id, |page, store| page.list(store, part, path.into())),
        None => {
            let file = page.file().cloned();
            with_page(app, id, |page, _| page.close_list());
            if let Some(file) = file {
                open_file(
                    app,
                    PanelFile {
                        path: path.into(),
                        as_text: false,
                        ..file
                    },
                );
            }
        }
    }
}

/// What is in the listed folder.
pub(crate) fn menu(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(id) = crate::focused(app) else { return };
    let page = &app[&PAGE][id].page;
    let Some(listed) = page.listed() else { return };
    let Some(at) = page.crumbs().iter().position(|crumb| crumb.path == listed.part) else {
        return;
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let sign = |glyph| icon_place(icon(glyph, SIZE_ICON_SM).color(p.muted_foreground));
    let mut menu = Menu::new(menu_key(id, at))
        .label("Files of this folder")
        .max_width(SIZE_POPOVER)
        .open(true)
        .on_close(move |app: &mut App| with_page(app, id, |page, _| page.close_list()));
    if let Some(up) = page.up() {
        let item = MenuItem::new(file_name(&listed.folder))
            .key("file-path-up")
            .lead(sign(&icons::CHEVRON_LEFT));
        menu = menu.item(item.on_select(move |app: &mut App| choose(app, id, &up, true)));
    }
    let message = match &listed.entries {
        None => "Loading…",
        Some(Err(problem)) => problem.as_str(),
        Some(Ok(entries)) if entries.is_empty() => "Empty folder",
        Some(Ok(_)) => "",
    };
    if !message.is_empty() {
        menu = menu.item(menu_note(message));
    }
    for entry in listed.shown() {
        let (path, is_folder) = (listed.path(entry), entry.dir);
        let item = MenuItem::new(entry.name.as_str())
            .key(format!("file-path-{path}"))
            .selected(path == listed.part);
        let item = match is_folder {
            true => item.lead(sign(&icons::FOLDER)),
            false => item.lead(file_glyph(&entry.name, &p)),
        };
        menu = menu.item(item.on_select(move |app: &mut App| choose(app, id, &path, is_folder)));
    }
    menu.build_overlay(&for_menu(&k), over);
}
