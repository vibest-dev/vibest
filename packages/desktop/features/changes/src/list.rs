//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/changes/mod.rs at c1ba40413; changed: Rune's
//! elements, whose lists have the arrows, and only the list of files is here.
//!
//! The changed files in their groups, which fold.

use std::rc::Rc;

use rune::{El, GrowthSpec, ScrollSpec, col, icon, row, text};
use rune_kit::Kit;
use vibest_client::changes_page::ChangesPage;
use vibest_client::store::{STORE, Store};
use vibest_kernel::App;
use vibest_state::changes::{ChangedFile, FileGroup, GroupKind, Selection};
use vibest_ui::changed::{line_counts, status_letter};
use vibest_ui::drag::draggable;
use vibest_ui::icons;
use vibest_ui::parts::{chevron, file_words, icon_place, list_line, list_row, ringed};
use vibest_ui::reading::remember;
use vibest_ui::style::{
    EDGE, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, LIST_ROW_ROUNDED, SIZE_ICON_SM, TEXT_SM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;

use crate::{CHANGES, Changes, with_page};

pub const LIST: &str = "changes-list";
/// How wide the list is when the heading of the commits says what they are compared with.
const NAMES_BASE: f32 = 320.0;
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

pub fn view(changes: &Changes, rows: Vec<Row>, alone: bool, k: &Rc<Kit>) -> El {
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
            LIST_ROW_HEIGHT,
            move |_: &App, at| keys[at].key().into(),
            move |app: &App, at| draw(&app[&CHANGES], &app[&STORE], &rows[at], alone, &k),
        )
        .whole_rows();
    let list = col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec { stick_bottom: false })
        .child(list);
    let read = changes.page.read().map(|read| read.key()).unwrap_or_default();
    bars.scroll_bar(remember(list, read.as_str(), LIST))
}

fn draw(changes: &Changes, store: &Store, row: &Row, alone: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let read = changes.page.read();
    let drawn = match row {
        Row::Group(kind) => {
            let group = read.and_then(|read| read.groups.iter().find(|group| group.kind == *kind));
            group.map(|group| heading(group, changes, &p))
        }
        Row::File(selection) => {
            let drawn = read.and_then(|read| read.file(selection));
            drawn.map(|drawn| file(selection, drawn, &changes.page, store, alone, &p))
        }
        Row::NoBase => Some(list_line().child(text(NO_BASE).font(TEXT_SM).color(p.muted_foreground).truncate())),
    };
    drawn.unwrap_or_else(list_line)
}

fn heading(group: &FileGroup, changes: &Changes, p: &Palette) -> El {
    let (kind, whole) = (group.kind, group.title.as_str());
    let folded = changes.folded.contains(&kind);
    let sum = |lines: fn(&ChangedFile) -> u64| group.files.iter().map(lines).sum();
    let count = text(group.files.len().to_string())
        .font(TEXT_XS)
        .color(p.muted_foreground);
    let short = whole.split_once(" ahead of ").map(|(commits, _)| commits);
    let short = short.filter(|_| !changes.list_width.reaches(NAMES_BASE));
    let title = text(short.unwrap_or(whole))
        .font(TEXT_XS_MEDIUM)
        .color(p.muted_foreground)
        .truncate();
    let title = match short {
        Some(_) => title.help(whole),
        None => title.help_when_truncated(whole),
    };
    ringed(list_line(), p)
        .radius(LIST_ROW_ROUNDED)
        .label(whole)
        .focusable(true)
        .focus_on_press()
        .expanded(!folded)
        .child(icon_place(chevron(!folded, p)))
        .child(
            row()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .gap(INLINE_GAP_TIGHT)
                .center_y()
                .child(title)
                .child(count),
        )
        .children(line_counts(sum(|file| file.stat.add), sum(|file| file.stat.del), p))
        .on_press(move |app: &mut App| {
            let folded = &mut app[&CHANGES].folded;
            if !folded.remove(&kind) {
                folded.insert(kind);
            }
        })
}

fn file(selection: &Selection, file: &ChangedFile, page: &ChangesPage, store: &Store, alone: bool, p: &Palette) -> El {
    let is_open = page.open() == Some(selection);
    let opens = |selection: &Selection| {
        let selection = selection.clone();
        move |app: &mut App| {
            if alone {
                app[&STORE].change_panel(|panel| panel.changes_list_hidden = true);
            }
            if !is_open {
                with_page(app, |page, store| {
                    if alone {
                        // The list stands until the file can be drawn: there is no diff beside it.
                        page.leave_patch();
                    }
                    page.select(store, selection.clone());
                });
            }
        }
    };
    let count = page.comments_on(store, selection);
    let comments = (count > 0).then(|| {
        row()
            .key(format!("comments-{:?}-{}", selection.group, selection.path))
            .center_y()
            .gap(INLINE_GAP_TIGHT)
            .child(icon(&icons::SQUARE_PEN, SIZE_ICON_SM).color(p.muted_foreground))
            .child(text(count.to_string()).font(TEXT_XS).color(p.muted_foreground))
    });
    let seen = page.is_seen(store, selection).then(|| {
        let seen = icon(&icons::CHECK, SIZE_ICON_SM).color(p.muted_foreground);
        seen.key(format!("seen-{:?}-{}", selection.group, selection.path))
    });
    let line = list_row(is_open, p);
    let line = match page.on_disk(file) {
        Some(there) => draggable(line, there),
        None => line,
    };
    line.label(file.path.as_str())
        .help(file.path.as_str())
        .focusable(true)
        .focus_on_press()
        .focus_selected(is_open)
        .child(icon_place(status_letter(file.status, p)))
        .children(file_words(&file.path, p))
        .children(comments)
        .children(seen)
        .children(line_counts(file.stat.add, file.stat.del, p))
        .on_press(opens(selection))
        // The second click of two at once is about the same file.
        .on_double_press(opens(selection))
}
