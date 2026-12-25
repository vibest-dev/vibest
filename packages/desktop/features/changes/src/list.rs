//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/changes/mod.rs at c1ba40413; changed: Rune's
//! elements, whose lists have the arrows, and only the list of files is here.
//!
//! The changed files in their groups, which fold.

use std::rc::Rc;

use rune::{El, GrowthSpec, ScrollSpec, col, icon, row, text};
use rune_kit::Kit;
use vibest_client::changes_page::ChangesPage;
use vibest_kernel::App;
use vibest_state::changes::{ChangedFile, FileGroup, GroupKind, Selection};
use vibest_ui::changed::{line_counts, status_letter};
use vibest_ui::drag::draggable;
use vibest_ui::icons;
use vibest_ui::parts::chevron;
use vibest_ui::style::{
    BODY, CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, META_MEDIUM, RADIUS,
};
use vibest_ui::theme::Palette;

use crate::{CHANGES, Changes, with_page};

pub const ROW: f32 = 26.0;
/// The list is this high at least, beside a diff that takes the rest.
const LEAST: f32 = 44.0;
pub const LIST: &str = "changes-list";
pub const NO_BASE: &str = "No main or origin/main to compare this branch's commits against";

/// A row of the list.
#[derive(Clone, PartialEq)]
pub enum Row {
    Group(GroupKind),
    File(Selection),
    NoBase,
}

impl Row {
    fn key(&self) -> String {
        match self {
            Row::Group(kind) => format!("changes-{kind:?}"),
            Row::File(file) => format!("change-{:?}-{}", file.group, file.path),
            Row::NoBase => "changes-no-base".into(),
        }
    }
}

pub fn rows(changes: &Changes) -> Vec<Row> {
    let Some(read) = changes.page.read() else {
        return vec![];
    };
    let mut rows = vec![];
    for group in &read.groups {
        rows.push(Row::Group(group.kind));
        if !changes.folded.contains(&group.kind) {
            rows.extend(group.files.iter().map(|file| {
                Row::File(Selection {
                    group: group.kind,
                    path: file.path.clone(),
                })
            }));
        }
    }
    if !rows.is_empty() && read.base.is_none() {
        rows.push(Row::NoBase);
    }
    rows
}

pub fn view(rows: Vec<Row>, k: &Rc<Kit>) -> El {
    let border = k.ext::<Palette>().border;
    let (count, k) = (rows.len(), k.clone());
    let rows = Rc::new(rows);
    let keys = rows.clone();
    let bars = k.clone();
    let list = col()
        .key("changes-rows")
        .label("Changed files")
        .role("list")
        .focus_group()
        .w_full()
        .padding(EDGE)
        .growth(GrowthSpec::default())
        .virtual_rows(
            count,
            ROW,
            move |_: &App, at| keys[at].key().into(),
            move |app: &App, at| draw(&app[&CHANGES], &rows[at], &k),
        )
        .whole_rows();
    let list = col()
        .key(LIST)
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(LEAST)
        .max_h(count as f32 * ROW + 2.0 * EDGE)
        .scroll(ScrollSpec { stick_bottom: false })
        .child(list);
    bars.scroll_bar(list).border_sides([0.0, 0.0, 1.0, 0.0], border)
}

fn draw(changes: &Changes, row: &Row, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let read = changes.page.read();
    let drawn = match row {
        Row::Group(kind) => {
            let group = read.and_then(|read| read.groups.iter().find(|group| group.kind == *kind));
            group.map(|group| heading(group, changes.folded.contains(kind), &p))
        }
        Row::File(selection) => {
            let drawn = read.and_then(|read| read.file(selection));
            drawn.map(|drawn| file(selection, drawn, &changes.page, &p))
        }
        Row::NoBase => Some(line().child(text(NO_BASE).font(META).color(p.dim).truncate())),
    };
    drawn.unwrap_or_else(line)
}

fn line() -> El {
    row()
        .w_full()
        .h(ROW)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP)
        .center_y()
        .radius(RADIUS)
}

fn heading(group: &FileGroup, folded: bool, p: &Palette) -> El {
    let kind = group.kind;
    let sum = |lines: fn(&ChangedFile) -> u64| group.files.iter().map(lines).sum();
    let count = text(group.files.len().to_string()).font(META).color(p.dim);
    line()
        .label(group.title.as_str())
        .focusable(true)
        .focus_on_press()
        .expanded(!folded)
        .child(chevron(!folded, p))
        .child(text(group.title.as_str()).font(META_MEDIUM).color(p.muted).truncate())
        .child(row().grow(1.0).child(count))
        .children(line_counts(sum(|file| file.stat.add), sum(|file| file.stat.del), p))
        .on_press(move |app: &mut App| {
            let folded = &mut app[&CHANGES].folded;
            if !folded.remove(&kind) {
                folded.insert(kind);
            }
        })
}

fn file(selection: &Selection, file: &ChangedFile, page: &ChangesPage, p: &Palette) -> El {
    let (folder, name) = match file.path.rfind('/') {
        Some(end) => file.path.split_at(end + 1),
        None => ("", file.path.as_str()),
    };
    let is_open = page.open() == Some(selection);
    let toggles = |selection: &Selection| {
        let selection = selection.clone();
        move |app: &mut App| with_page(app, |page, store| page.toggle(store, selection.clone()))
    };
    let path = row()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .child(text(folder).font(BODY).color(p.dim).truncate().shrink().min_w(0.0))
        .child(text(name).font(BODY).color(p.foreground).truncate().max_w_full());
    let line = match is_open {
        true => line().fill(p.hover),
        false => line(),
    };
    let count = page.comments_on(selection);
    let comments = (count > 0).then(|| {
        row()
            .center_y()
            .gap(INLINE_GAP_TIGHT)
            .child(icon(&icons::SQUARE_PEN, INLINE_ICON).color(p.muted))
            .child(text(count.to_string()).font(META).color(p.muted))
    });
    let seen = page.is_seen(selection).then(|| {
        let seen = icon(&icons::CHECK, INLINE_ICON).color(p.dim);
        seen.key(format!("seen-{:?}-{}", selection.group, selection.path))
    });
    let line = match page.on_disk(file) {
        Some(there) => draggable(line, there),
        None => line,
    };
    line.label(file.path.as_str())
        .help(file.path.as_str())
        .focusable(true)
        .focus_on_press()
        .focus_selected(is_open)
        .hover_fill(p.hover)
        .child(row().w(INLINE_ICON).child(status_letter(file.status, p)))
        .child(path)
        .children(comments)
        .children(seen)
        .children(line_counts(file.stat.add, file.stat.del, p))
        .on_press(toggles(selection))
        // The second click of two at once is about the same file.
        .on_double_press(toggles(selection))
}
