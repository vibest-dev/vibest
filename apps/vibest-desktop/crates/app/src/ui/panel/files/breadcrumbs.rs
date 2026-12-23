//! The path of the open file. Each part lists its folder, from which another file can be opened.

use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::popover::Popover;
use gpui_kit::component::{Sizable as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, Context, Entity, InteractiveElement as _, IntoElement, ParentElement as _, Render, SharedString,
    Stateful, StatefulInteractiveElement as _, Styled as _, Task, Window, div,
};
use vibest_state::file_meta::{Breadcrumb, FolderEntry, PROJECT_FILES, breadcrumb_menus};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{PanelFile, file_name};

use super::folder::{PER_FOLDER, list_folder};
use crate::exec::Exec;
use crate::store::Store;
use crate::style::{BODY, INLINE_ICON, META, RADIUS, color, palette, scaled};
use crate::ui::parts::{file_glyph, icon, id};

/// The folder that is listed.
struct Listed {
    /// The path of the part that was clicked.
    part: String,
    folder: String,
    /// None while it is read.
    entries: Option<Result<Vec<FolderEntry>, String>>,
    _reading: Task<()>,
}

pub struct Breadcrumbs {
    store: Entity<Store>,
    exec: Exec,
    file: Option<PanelFile>,
    /// The folder the file is shown in.
    cwd: Option<String>,
    listed: Option<Listed>,
}

impl Breadcrumbs {
    pub fn new(store: Entity<Store>, exec: Exec) -> Breadcrumbs {
        Breadcrumbs {
            store,
            exec,
            file: None,
            cwd: None,
            listed: None,
        }
    }

    pub fn show(&mut self, file: Option<&PanelFile>, cwd: Option<&str>, cx: &mut Context<Self>) {
        if self.file.as_ref() != file {
            self.file = file.cloned();
            self.listed = None;
        }
        self.cwd = cwd.map(String::from);
        cx.notify();
    }

    fn list(&mut self, part: String, folder: String, cx: &mut Context<Self>) {
        let Some(file) = self.file.clone() else { return };
        let (exec, path) = (self.exec.clone(), folder.clone());
        let reading = cx.spawn(async move |this, cx| {
            let mut entries = list_folder(&exec, file.on.as_deref(), &path).await;
            if let (Ok(entries), Some(project)) = (&mut entries, &file.project)
                && path == project.directory
            {
                entries.retain(|entry| PROJECT_FILES.contains(&entry.name.as_str()));
            }
            let _ = this.update(cx, |this, cx| {
                if let Some(listed) = &mut this.listed {
                    listed.entries = Some(entries);
                }
                cx.notify();
            });
        });
        self.listed = Some(Listed {
            part,
            folder,
            entries: None,
            _reading: reading,
        });
        cx.notify();
    }

    fn close(&mut self, cx: &mut Context<Self>) {
        self.listed = None;
        cx.notify();
    }

    fn open(&mut self, path: String, cx: &mut Context<Self>) {
        self.close(cx);
        if let Some(file) = &self.file {
            let file = PanelFile { path, ..file.clone() };
            self.store
                .update(cx, |store, cx| store.open_item(PanelItem::File(file), false, cx));
        }
    }

    /// What is in the listed folder. `top` is the folder of the first part, above which nothing is listed.
    fn menu(&self, top: &str, cx: &mut Context<Self>) -> AnyElement {
        let Some(listed) = &self.listed else {
            return div().into_any_element();
        };
        let p = palette(cx);
        let hover = color(p.hover);
        let row = |name: String| -> Stateful<gpui_kit::Div> {
            h_flex()
                .id(id(name))
                .h(scaled(28.))
                .flex_none()
                .gap(scaled(8.))
                .px(scaled(8.))
                .rounded(scaled(RADIUS))
                .cursor_pointer()
                .hover(move |row| row.bg(hover))
        };
        let up = (listed.folder != top).then(|| {
            let (part, folder) = (listed.part.clone(), parent(&listed.folder).to_string());
            row("file-path-up".into())
                .child(icon("chevron-left", INLINE_ICON))
                .child(file_name(&listed.folder).to_string())
                .on_click(cx.listener(move |this, _, _, cx| this.list(part.clone(), folder.clone(), cx)))
        });
        let (message, entries): (SharedString, &[FolderEntry]) = match &listed.entries {
            None => ("Loading…".into(), &[]),
            Some(Err(problem)) => (problem.clone().into(), &[]),
            Some(Ok(entries)) if entries.is_empty() => ("Empty folder".into(), &[]),
            Some(Ok(entries)) => ("".into(), entries.as_slice()),
        };
        let rows: Vec<_> = entries
            .iter()
            .take(PER_FOLDER)
            .map(|entry| {
                let path = format!("{}/{}", listed.folder.trim_end_matches('/'), entry.name);
                let glyph = match entry.dir {
                    true => icon("folder", INLINE_ICON)
                        .text_color(color(p.muted))
                        .into_any_element(),
                    false => file_glyph(&entry.name, p).into_any_element(),
                };
                let (part, dir) = (listed.part.clone(), entry.dir);
                row(format!("file-path-{path}"))
                    .when(path == listed.part, |row| row.bg(color(p.selected)))
                    .child(glyph)
                    .child(div().flex_1().min_w_0().truncate().child(entry.name.clone()))
                    .on_click(cx.listener(move |this, _, _, cx| match dir {
                        true => this.list(part.clone(), path.clone(), cx),
                        false => this.open(path.clone(), cx),
                    }))
            })
            .collect();
        v_flex()
            .id("file-path-folder")
            .w(scaled(300.))
            .max_h(scaled(320.))
            .overflow_y_scroll()
            .text_size(scaled(BODY))
            .children(up)
            .when(!message.is_empty(), |list| {
                list.child(div().p(scaled(8.)).text_color(color(p.muted)).child(message))
            })
            .children(rows)
            .into_any_element()
    }

    fn part(&self, at: usize, crumb: Breadcrumb, top: String, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let this = cx.entity();
        let open = self.listed.as_ref().is_some_and(|listed| listed.part == crumb.path);
        let (tone, size, width) = match crumb.is_file {
            true => (p.foreground, BODY, 176.),
            false => (p.muted, META, 106.),
        };
        let trigger = Button::new(("file-path-part", at))
            .ghost()
            .xsmall()
            .tooltip(crumb.path.clone())
            .child(
                div()
                    .max_w(scaled(width))
                    .truncate()
                    .text_size(scaled(size))
                    .text_color(color(tone))
                    .child(crumb.label),
            );
        h_flex()
            .flex_none()
            .when(at > 0, |row| {
                row.child(icon("chevron-right", INLINE_ICON).text_color(color(p.dim)))
            })
            .child(
                Popover::new(("file-path-popover", at))
                    .open(open)
                    .on_open_change(cx.listener(move |this, open: &bool, _, cx| match open {
                        true => this.list(crumb.path.clone(), crumb.directory.clone(), cx),
                        false => this.close(cx),
                    }))
                    .trigger(trigger)
                    .content(move |_, _, cx| this.update(cx, |this, cx| this.menu(&top, cx))),
            )
    }
}

impl Render for Breadcrumbs {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let crumbs = match &self.file {
            Some(file) => breadcrumb_menus(file, self.cwd.as_deref()),
            None => vec![],
        };
        let top = crumbs.first().map(|crumb| crumb.directory.clone()).unwrap_or_default();
        let parts: Vec<_> = crumbs
            .into_iter()
            .enumerate()
            .map(|(at, crumb)| self.part(at, crumb, top.clone(), cx))
            .collect();
        h_flex()
            .id("file-path")
            .flex_1()
            .min_w_0()
            .overflow_x_scroll()
            .children(parts)
    }
}

fn parent(path: &str) -> &str {
    match path.rsplit_once('/') {
        Some((folder, _)) if !folder.is_empty() => folder,
        _ => "/",
    }
}
