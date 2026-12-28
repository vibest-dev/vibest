//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/changes/mod.rs at c1ba40413 and 09dd61352; changed:
//! the diff of Rune's kit, and only the open file is here.
//!
//! The open file: its state, its path and its diff, or the picture it is.

use std::collections::HashSet;
use std::rc::Rc;

use rune::{El, col, row, text};
use rune_kit::Kit;
use rune_kit::diff::{Annotation, DiffState, LineRef, Side, parse};
use vibest_client::changes_page::ChangesPage;
use vibest_client::preview::{Content, Preview};
use vibest_client::settings::files::FILES;
use vibest_kernel::App;
use vibest_state::changes::{FileStatus, shown_patch};
use vibest_state::comments::{Line, shown_lines};
use vibest_ui::changed::{code_font, diff_view, status_color};
use vibest_ui::icons;
use vibest_ui::motion::{at_once, until_turned};
use vibest_ui::parts::icon_button;
use vibest_ui::prose::selectable;
use vibest_ui::reading::remember_lines;
use vibest_ui::style::{
    BORDER_LINE, CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::picture_page;

use crate::{CHANGES, comments, unread_tone, unreadable, with_page};

/// The lines of the open file.
pub const LINES: &str = "diff-lines";

/// The diff on screen.
#[derive(Default)]
pub struct Shown {
    patch: String,
    /// How many of its lines are left out.
    more: usize,
    pub lines: Rc<HashSet<Line>>,
    pub diff: DiffState,
}

impl Shown {
    /// Shows this patch. The same one keeps its place and what is selected in it.
    pub fn follow(&mut self, patch: &str) {
        if patch == self.patch {
            return;
        }
        let (shown, more) = shown_patch(patch);
        let mut files = parse(&shown);
        files.retain(|file| !file.binary);
        self.diff.set_files(files);
        self.lines = Rc::new(shown_lines(&shown));
        self.patch = patch.into();
        self.more = more;
    }

    /// Shows these below their lines.
    pub fn annotate(&mut self, annotations: Vec<Annotation>) {
        if annotations != self.diff.annotations() {
            self.diff.set_annotations(annotations);
        }
    }

    pub fn is_in_sight(&self, line: LineRef) -> bool {
        let mut rows = self.diff.visible_rows().filter_map(|row| self.diff.row_meta(row));
        rows.any(|row| match line.side {
            Side::Old => row.old_line == Some(line.line),
            Side::New => row.new_line == Some(line.line),
        })
    }
}

pub fn view(app: &App, k: &Rc<Kit>, p: &Palette) -> El {
    let (page, shown) = (&app[&CHANGES].page, &app[&CHANGES].diff);
    let open = page.shown();
    let Some((open, read, file)) = open.and_then(|open| {
        let read = page.read()?;
        Some((open, read, read.file(open)?))
    }) else {
        let hint = match page.is_late() {
            true => "Loading this diff…",
            false => "Select a file to see its changes",
        };
        let hint = text(hint).font(TEXT_XS).color(p.muted_foreground);
        return part().child(at_once(note(hint).key("diff-hint")));
    };
    let state = match file.status {
        FileStatus::Added => "Added",
        FileStatus::Modified => "Modified",
        FileStatus::Deleted => "Deleted",
        FileStatus::Conflicted => "Unmerged",
    };
    let unread = unread_tone(app, p);
    let said = |words: &str| Some((words.to_string(), p.muted_foreground));
    let picture = page.picture().map(Preview::content);
    let words = if let Some(picture) = picture {
        match picture {
            Content::Message(words) if !words.is_empty() => said(words),
            Content::Unread(why) => Some((why.clone(), unread)),
            _ => None,
        }
    } else if let Some(problem) = page.unread() {
        Some((unreadable("this diff", problem), unread))
    } else if shown.diff.files().is_empty() && !shown.patch.is_empty() {
        said("Cannot preview this diff")
    } else if shown.more > 0 {
        said(&format!("… {} more lines", shown.more))
    } else {
        None
    };
    let path = text(file.path.as_str()).font(TEXT_XS_MEDIUM).color(p.foreground);
    let seen = icon_button(&icons::CIRCLE_CHECK, "Seen", page.is_seen(open))
        .on_press(|app: &mut App| with_page(app, |page, _| page.toggle_seen()));
    let header = row()
        .key("diff-header")
        .w_full()
        .h(LIST_ROW_HEIGHT)
        .px(EDGE + CONTROL_INSET_X)
        .gap(INLINE_GAP)
        .center_y()
        .border_sides([0.0, 0.0, BORDER_LINE, 0.0], p.border)
        .child(text(state).font(TEXT_XS).color(status_color(file.status, p)))
        .child(selectable(path).truncate_head().grow(1.0).shrink().min_w(0.0))
        .child(seen.build(k).key("changes-seen"));
    let settings = app[&FILES].settings();
    let lines = match picture {
        Some(_) => picture_page(app[&CHANGES].picture.1.as_ref(), p).key("changes-picture"),
        None => diff_view(
            app,
            k,
            |app| &app[&CHANGES].diff.diff,
            |app| &mut app[&CHANGES].diff.diff,
            |view| {
                let diff = view
                    .key(format!("diff-{:?}-{}", open.group, open.path))
                    .header_height(0.0)
                    .code_font(code_font(&settings.terminal_font, settings.terminal_font_size as f32));
                // The lines after a diff that is cut off are not unchanged.
                let diff = match shown.more {
                    0 => diff.on_fetch_text(|app: &mut App, _, _| with_page(app, ChangesPage::ask_whole)),
                    _ => diff,
                };
                comments::on_lines(diff, shown, k)
            },
        ),
    };
    let lines = remember_lines(lines, read.key().as_str());
    let words = words.map(|(words, tone)| {
        let words = text(words).font(TEXT_XS).color(tone).wrap().w_full();
        at_once(note(words).key("diff-note"))
    });
    // It ends the lines, or stands in their place.
    let (instead, after) = match shown.diff.files().is_empty() {
        true => (words, None),
        false => (None, words),
    };
    let sheet = part()
        .children(instead)
        .child(part().key(LINES).child(at_once(lines)))
        .children(after);
    part().child(header).child(until_turned(sheet, page.is_late()))
}

fn part() -> El {
    col().w_full().grow(1.0).shrink().min_h(0.0)
}

fn note(words: El) -> El {
    col()
        .w_full()
        .px(EDGE + CONTROL_INSET_X)
        .py(INLINE_GAP_TIGHT)
        .child(selectable(words))
}
