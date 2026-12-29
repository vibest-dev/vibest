//! The changes of a pull request: the line over each file, which is that of the page Changes and folds the file.

use rune::{El, Tx, row, text};
use rune_kit::diff::FileStatus as Became;
use vibest_kernel::App;
use vibest_state::changes::FileStatus;
use vibest_ui::changed::{file_head, line_counts, status_color};
use vibest_ui::parts::chevron;
use vibest_ui::style::{BORDER_LINE, CONTROL_INSET_X, SIZE_ICON, TEXT_SM_MEDIUM};
use vibest_ui::theme::Palette;

use crate::Target;

pub fn file_line(app: &App, target: Target, at: usize, is_folded: bool, p: &Palette) -> El {
    let diff = &target.pulls(app).diff;
    let file = &diff.files()[at];
    let (state, status) = match file.status {
        Became::Added => ("Added", FileStatus::Added),
        Became::Deleted => ("Deleted", FileStatus::Deleted),
        Became::Modified => ("Modified", FileStatus::Modified),
        Became::Renamed => ("Renamed", FileStatus::Modified),
        Became::Copied => ("Copied", FileStatus::Modified),
    };
    let path = match (&file.old_path, &file.new_path) {
        (Some(old), Some(new)) if old != new => format!("{old} → {new}"),
        _ => file.path().to_string(),
    };
    let path = text(path).font(TEXT_SM_MEDIUM).color(p.foreground);
    let fold = row().w(SIZE_ICON).center().child(chevron(!is_folded, p));
    // The line under a folded file is there already.
    let is_after_lines = at > 0 && !diff.collapsed(at - 1);
    let above = if is_after_lines { BORDER_LINE } else { 0.0 };
    file_head(Some(fold), (state, status_color(status, p)), path, p)
        .key(format!("pull-fold-{}", file.path()))
        .px(CONTROL_INSET_X)
        .border_sides([above, 0.0, BORDER_LINE, 0.0], p.border)
        // It stays over the lines while they scroll.
        .fill(p.background)
        .hover(p.accent)
        .children(line_counts(file.additions() as u64, file.deletions() as u64, p))
        .focusable(true)
        .expanded(!is_folded)
        .on_press(move |app: &mut App, tx: &mut Tx| {
            let diff = &mut target.pulls_mut(app).diff;
            let is_over_lines = diff.sticky_file() == Some(at);
            diff.set_collapsed(at, !is_folded);
            if is_over_lines {
                diff.scroll_to_file(at, tx);
            }
        })
}
