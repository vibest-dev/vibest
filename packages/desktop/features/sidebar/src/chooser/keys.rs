//! Keyboard navigation and shortcuts for the "Add project" folder chooser.

use std::time::{Duration, Instant};

use rune::{Key, KeyEvent, Tx};
use vibest_kernel::App;
use vibest_state::folder_chooser::{InputKind, RowKind, parent_dir, row_path, row_root};

use super::{
    CHOOSER, FIELD, LIST, close, current_list, host_projects, leave_url_mode, opens_at_key, reveal_match, row_el_key,
    start_dirs, submit, submit_action,
};

const TYPEAHEAD_WINDOW: Duration = Duration::from_millis(800);
const PAGE_STEP: usize = 10;

pub(crate) fn on_key(app: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    if event.key == Key::Escape {
        close(app);
        return true;
    }
    let Some(is_busy) = app[&CHOOSER]
        .as_ref()
        .map(|c| c.cloning.is_some() || c.adding.is_some())
    else {
        return false;
    };
    if is_busy {
        return false;
    }

    let in_field = tx.focus_within(FIELD);
    let in_list = tx.focus_within(LIST);
    if !in_field && !in_list {
        return false;
    }

    if event.key == Key::Enter {
        if event.mods.cmd || event.mods.ctrl {
            submit(app, tx);
        } else {
            handle_enter(app, tx);
        }
        return true;
    }

    if in_field && event.key == Key::Tab && !event.mods.shift && !event.mods.cmd && !event.mods.ctrl && !event.mods.alt
    {
        return handle_tab_complete(app, tx);
    }

    if in_field
        && event.key == Key::Backspace
        && app[&CHOOSER]
            .as_ref()
            .is_some_and(|c| c.field.text.is_empty() && c.state.force_url)
    {
        leave_url_mode(app, tx);
        return true;
    }

    match &event.key {
        Key::Down => {
            step_down(app, tx);
            true
        }
        Key::Up if in_list => {
            step_up(app, tx);
            true
        }
        Key::Home if in_list => jump_edge(app, true, tx),
        Key::End if in_list => jump_edge(app, false, tx),
        Key::PageUp if in_list => step_page(app, false, tx),
        Key::PageDown if in_list => step_page(app, true, tx),
        Key::Right if in_list => handle_right(app, tx),
        Key::Left if in_list => handle_left(app, tx),
        Key::Text(ch)
            if in_list
                && ch.chars().count() == 1
                && !event.mods.cmd
                && !event.mods.ctrl
                && !event.mods.alt
                && !ch.chars().all(char::is_whitespace) =>
        {
            handle_typeahead(app, ch, tx)
        }
        _ => false,
    }
}

fn handle_enter(app: &mut App, tx: &mut Tx) {
    let Some((host_id, hp, listed)) = current_list(app) else {
        return;
    };
    let Some(action) = listed.action.as_ref() else {
        return;
    };
    if action.enter_acts {
        submit_action(app, host_id, action);
        return;
    }
    let mark = app[&CHOOSER].as_ref().and_then(|c| c.state.mark.as_deref());
    let Some(row) = mark.and_then(|key| listed.row(key)) else {
        return;
    };
    if row.is_leaf_action() {
        return;
    }
    if listed.kind == InputKind::Find {
        reveal_match(app, &row.path, tx);
        return;
    }
    if row.expanded == Some(false) {
        let fetch = app[&CHOOSER]
            .as_mut()
            .map(|c| c.state.open_tree_row(&row.key, &hp.dirs))
            .unwrap_or_default();
        if !fetch.is_empty() {
            start_dirs(app, &host_id, fetch);
        }
    }
    tx.focus(LIST, true);
}

fn handle_tab_complete(app: &mut App, tx: &mut Tx) -> bool {
    let Some((host_id, text)) = app[&CHOOSER]
        .as_ref()
        .map(|c| (c.state.host_id.clone(), c.field.text.clone()))
    else {
        return false;
    };
    let hp = host_projects(app, &host_id, app[&CHOOSER].as_ref().and_then(|c| c.story.as_ref()));
    let completed = {
        let Some(chooser) = app[&CHOOSER].as_mut() else {
            return false;
        };
        if chooser.state.kind(&text) != InputKind::Dir {
            return false;
        }
        chooser.state.tab_complete(&text, &hp.dirs, &hp.parents)
    };
    let Some((next, fetch)) = completed else {
        return false;
    };
    if let Some(chooser) = app[&CHOOSER].as_mut() {
        chooser.field.replace_text(next);
    }
    if !fetch.is_empty() {
        start_dirs(app, &host_id, fetch);
    }
    tx.focus(FIELD, false);
    true
}

fn mark_key(app: &mut App, key: String, tx: &mut Tx) {
    if let Some(chooser) = app[&CHOOSER].as_mut() {
        chooser.state.mark = Some(key.clone());
        chooser.state.say = None;
        chooser.clone_error = None;
    }
    tx.scroll_into_view_in(LIST, row_el_key(&key));
}

fn step_down(app: &mut App, tx: &mut Tx) {
    let Some((_, hp, listed)) = current_list(app) else {
        return;
    };
    let rows = listed.rows();
    if rows.is_empty() {
        return;
    }
    let current = app[&CHOOSER].as_ref().and_then(|c| c.state.mark.as_deref());
    let at = current.and_then(|m| rows.iter().position(|r| r.key == m));
    let start_key = app[&CHOOSER]
        .as_ref()
        .and_then(|c| opens_at_key(c, hp.last_dir.as_deref()));
    let next = match at {
        None => rows.first().copied(),
        Some(i) => {
            let cur = rows[i];
            let leaving_likely =
                cur.kind == RowKind::Likely && rows.get(i + 1).is_some_and(|n| n.kind != RowKind::Likely);
            if leaving_likely
                && let Some(target) = start_key.as_deref()
                && let Some(hit) = rows.iter().copied().find(|r| r.key == target)
            {
                Some(hit)
            } else {
                rows.get(i + 1).copied()
            }
        }
    };
    if let Some(key) = next.map(|row| row.key.clone()) {
        mark_key(app, key, tx);
    }
    tx.focus(LIST, true);
}

fn step_up(app: &mut App, tx: &mut Tx) {
    let Some((_, _, listed)) = current_list(app) else {
        return;
    };
    let rows = listed.rows();
    let current = app[&CHOOSER].as_ref().and_then(|c| c.state.mark.as_deref());
    let at = current.and_then(|m| rows.iter().position(|r| r.key == m));
    match at {
        None | Some(0) => {
            if let Some(chooser) = app[&CHOOSER].as_mut() {
                chooser.state.mark = None;
            }
            tx.focus(FIELD, false);
        }
        Some(i) => {
            let key = rows[i - 1].key.clone();
            mark_key(app, key, tx);
        }
    }
}

fn jump_edge(app: &mut App, first: bool, tx: &mut Tx) -> bool {
    let Some((_, _, listed)) = current_list(app) else {
        return true;
    };
    let rows = listed.rows();
    let target = if first { rows.first() } else { rows.last() };
    if let Some(key) = target.map(|row| row.key.clone()) {
        mark_key(app, key, tx);
    }
    true
}

fn step_page(app: &mut App, down: bool, tx: &mut Tx) -> bool {
    let Some((_, _, listed)) = current_list(app) else {
        return true;
    };
    let rows = listed.rows();
    if rows.is_empty() {
        return true;
    }
    let current = app[&CHOOSER].as_ref().and_then(|c| c.state.mark.as_deref());
    let at = current.and_then(|m| rows.iter().position(|r| r.key == m)).unwrap_or(0);
    let next = if down {
        (at + PAGE_STEP).min(rows.len() - 1)
    } else {
        at.saturating_sub(PAGE_STEP)
    };
    let key = rows[next].key.clone();
    mark_key(app, key, tx);
    true
}

fn handle_right(app: &mut App, tx: &mut Tx) -> bool {
    let Some((host_id, hp, listed)) = current_list(app) else {
        return false;
    };
    let rows = listed.rows();
    let current = app[&CHOOSER].as_ref().and_then(|c| c.state.mark.as_deref());
    let Some(i) = current.and_then(|m| rows.iter().position(|r| r.key == m)) else {
        return false;
    };
    let row = rows[i];
    match row.expanded {
        Some(true) => {
            if let Some(key) = rows
                .get(i + 1)
                .filter(|next| next.depth > row.depth)
                .map(|child| child.key.clone())
            {
                mark_key(app, key, tx);
            }
            true
        }
        Some(false) => {
            let key = row.key.clone();
            let fetch = app[&CHOOSER]
                .as_mut()
                .map(|c| c.state.open_tree_row(&key, &hp.dirs))
                .unwrap_or_default();
            if !fetch.is_empty() {
                start_dirs(app, &host_id, fetch);
            }
            true
        }
        None => false,
    }
}

fn handle_left(app: &mut App, tx: &mut Tx) -> bool {
    let Some((_, _, listed)) = current_list(app) else {
        return false;
    };
    let rows = listed.rows();
    let current = app[&CHOOSER].as_ref().and_then(|c| c.state.mark.as_deref());
    let Some(i) = current.and_then(|m| rows.iter().position(|r| r.key == m)) else {
        return false;
    };
    let row = rows[i];
    if row.kind != RowKind::Tree {
        return false;
    }
    if row.expanded == Some(true) {
        let key = row.key.clone();
        if let Some(chooser) = app[&CHOOSER].as_mut() {
            chooser.state.close_tree_row(&key);
        }
        return true;
    }
    if let Some(key) = rows[..i]
        .iter()
        .rev()
        .find(|cand| cand.kind == RowKind::Tree && cand.depth < row.depth)
        .map(|parent| parent.key.clone())
    {
        mark_key(app, key, tx);
        return true;
    }
    let parent_path = parent_dir(row_path(&row.key));
    let parent_key = format!("{}{parent_path}", row_root(&row.key));
    if rows.iter().any(|cand| cand.key == parent_key) {
        mark_key(app, parent_key, tx);
        return true;
    }
    false
}

fn handle_typeahead(app: &mut App, ch: &str, tx: &mut Tx) -> bool {
    let Some((_, _, listed)) = current_list(app) else {
        return false;
    };
    let rows = listed.rows();
    if rows.is_empty() {
        return false;
    }
    let now = Instant::now();
    let query = {
        let Some(chooser) = app[&CHOOSER].as_mut() else {
            return false;
        };
        if chooser
            .typeahead_at
            .is_some_and(|at| now.saturating_duration_since(at) < TYPEAHEAD_WINDOW)
        {
            chooser.typeahead.push_str(ch);
        } else {
            chooser.typeahead = ch.into();
        }
        chooser.typeahead_at = Some(now);
        chooser.typeahead.to_lowercase()
    };
    let current = app[&CHOOSER].as_ref().and_then(|c| c.state.mark.as_deref());
    let at = current.and_then(|m| rows.iter().position(|r| r.key == m));
    let start = match at {
        Some(i) if query.chars().count() == 1 => (i + 1) % rows.len(),
        Some(i) => i,
        None => 0,
    };
    let hit = rows[start..]
        .iter()
        .chain(rows[..start].iter())
        .find(|row| row.name.to_lowercase().starts_with(&query))
        .map(|row| row.key.clone());
    if let Some(key) = hit {
        mark_key(app, key, tx);
    }
    true
}
