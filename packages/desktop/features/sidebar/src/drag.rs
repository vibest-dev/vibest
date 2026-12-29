//! What a line of the sidebar does with a row or a project that is dragged over it.

use std::rc::Rc;

use rune::{El, PointerEvent, Tx};
use vibest_client::store::drops::{Landing, Spot};
use vibest_client::store::{STORE, Store};
use vibest_kernel::App;
use vibest_state::identity::ProjectKey;
use vibest_state::splits::Item;
use vibest_ui::split::{Moved, Over, lands};

use super::rows::{Line, row_height};
use super::{ROW_GAP, SIDEBAR};

/// The project whose lines this is one of.
fn owner<'a>(store: &'a Store, line: &'a Line) -> Option<&'a ProjectKey> {
    match line {
        Line::Project(project, ..) => Some(project),
        Line::Row(row) => Some(store.item_entry(row.item())?.0),
        Line::Member(item, _) => Some(store.item_entry(item)?.0),
        _ => None,
    }
}

fn item(line: &Line) -> Option<&Item> {
    match line {
        Line::Row(row) => Some(row.item()),
        Line::Member(item, _) => Some(item),
        _ => None,
    }
}

/// What a drop at this point of a line does, and what shows it.
fn answer(
    app: &App,
    lines: &[Line],
    at: usize,
    moved: &Moved,
    point: PointerEvent,
    window: (f32, f32),
) -> (Landing, Over) {
    let store = &app[&STORE];
    let refused = Over::Refused(point.window_x, point.window_y);
    let Some(project) = owner(store, &lines[at]) else {
        return (Landing::Refused, refused);
    };
    let ends = || {
        let is_other = |line: &Line| owner(store, line) != Some(project);
        let first = lines[..at].iter().rposition(is_other).map_or(0, |before| before + 1);
        let after = lines[at..].iter().position(is_other);
        (first, after.map_or(lines.len(), |after| at + after) - 1)
    };
    let row_pitch = |line: &Line| row_height(line) + ROW_GAP;
    let below = || {
        let (first, last) = ends();
        let before: f32 = lines[first..at].iter().map(row_pitch).sum();
        let total: f32 = lines[first..=last].iter().map(row_pitch).sum();
        before + point.y > total / 2.
    };
    let height = row_height(&lines[at]);
    let spot = Spot::Line {
        project,
        item: item(&lines[at]),
        ends: (point.y, height - point.y),
        below: &below,
    };
    let landing = store.landing_of(moved, &spot, window);
    let over = match &landing {
        Landing::Row { after, .. } | Landing::Pin { after, .. } => Over::Insert(lines[at].id(), *after),
        Landing::Project { after, .. } => {
            let (first, last) = ends();
            let seen = &app[&SIDEBAR].seen;
            let edge = match after {
                true => last.min(seen.end.saturating_sub(1)).max(at),
                false => first.max(seen.start).min(at),
            };
            Over::Insert(lines[edge].id(), *after)
        }
        Landing::Pane { .. } => Over::Join(lines[at].id(), point.window_x, point.window_y),
        Landing::Refused => refused,
        Landing::TakeOut(_) => Over::TakeOut(point.window_x, point.window_y),
        Landing::Stay | Landing::Shown { .. } => Over::Nothing,
    };
    (landing, over)
}

/// Lets a line take what is dragged.
pub fn target(line: El, lines: &Rc<Vec<Line>>, at: usize, window: (f32, f32)) -> El {
    if !matches!(lines[at], Line::Project(..) | Line::Row(_) | Line::Member(..)) {
        return line;
    }
    let (shown, dropped) = (lines.clone(), lines.clone());
    lands(
        line,
        move |app, moved, point| answer(app, &shown, at, moved, point, window).1,
        move |app: &mut App, moved, point, tx: &mut Tx| {
            let (landing, _) = answer(app, &dropped, at, moved, point, window);
            if matches!(landing, Landing::Pane { .. }) {
                tx.blur();
            }
            app[&STORE].land(landing);
        },
    )
}
