//! Keyboard navigation and shortcuts for the "Add project" folder chooser.

use rune::{Key, KeyEvent, Tx};
use vibest_kernel::App;
use vibest_state::folder_chooser::{HostOption, InputKind, Row, RowKind, parent_dir, row_path, row_root};

use super::{
    CHOOSER, FIELD, HOSTS, LIST, close, current_action, current_hosts, host_projects, leave_url_mode, opens_at_key,
    reveal_match, row_el_key, select_host, start_dirs, submit,
};

const TYPEAHEAD_WINDOW: f64 = 0.8;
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

    if tx.focus_within(HOSTS) && matches!(event.key, Key::Left | Key::Right) {
        return step_host(app, event.key == Key::Right, tx);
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

fn step_host(app: &mut App, forward: bool, tx: &mut Tx) -> bool {
    let hosts: Vec<HostOption> = current_hosts(app, app[&CHOOSER].as_ref().and_then(|c| c.story.as_ref()))
        .into_iter()
        .filter(|h| h.offline.is_none())
        .collect();
    if hosts.len() < 2 {
        return false;
    }
    let current = app[&CHOOSER].as_ref().map(|c| c.state.host_id.as_str());
    let at = hosts
        .iter()
        .position(|h| Some(h.environment_id.as_str()) == current)
        .unwrap_or(0);
    let next = if forward {
        (at + 1) % hosts.len()
    } else {
        (at + hosts.len() - 1) % hosts.len()
    };
    let chosen = hosts[next].clone();
    select_host(app, chosen, tx);
    true
}

fn handle_enter(app: &mut App, tx: &mut Tx) {
    let Some(action) = current_action(app) else { return };
    if action.enter_acts {
        submit(app, tx);
        return;
    }
    let Some((host_id, text)) = app[&CHOOSER]
        .as_ref()
        .map(|c| (c.state.host_id.clone(), c.field.text.clone()))
    else {
        return;
    };
    let hp = host_projects(app, &host_id, app[&CHOOSER].as_ref().and_then(|c| c.story.as_ref()));
    let (kind, row) = {
        let Some(chooser) = app[&CHOOSER].as_ref() else { return };
        (
            chooser.state.kind(&text),
            chooser.state.marked_row(&text, &hp.dirs, &hp.parents),
        )
    };
    let Some(row) = row else { return };
    if row.is_leaf_action() {
        return;
    }
    if kind == InputKind::Find {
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

fn visible_rows(app: &App) -> Vec<Row> {
    let Some(chooser) = app[&CHOOSER].as_ref() else {
        return vec![];
    };
    let hp = host_projects(app, &chooser.state.host_id, chooser.story.as_ref());
    chooser
        .state
        .selectable_rows(&chooser.field.text, &hp.dirs, &hp.parents)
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
    let rows = visible_rows(app);
    if rows.is_empty() {
        return;
    }
    let current = app[&CHOOSER].as_ref().and_then(|c| c.state.mark.as_deref());
    let at = current.and_then(|m| rows.iter().position(|r| r.key == m));
    let start_key = app[&CHOOSER].as_ref().and_then(|c| opens_at_key(app, c));
    let next = match at {
        None => rows.first(),
        Some(i) => {
            let cur = &rows[i];
            let leaving_likely =
                cur.kind == RowKind::Likely && rows.get(i + 1).is_some_and(|n| n.kind != RowKind::Likely);
            if leaving_likely
                && let Some(target) = start_key.as_deref()
                && let Some(hit) = rows.iter().find(|r| r.key == target)
            {
                Some(hit)
            } else {
                rows.get(i + 1)
            }
        }
    };
    if let Some(row) = next {
        mark_key(app, row.key.clone(), tx);
    }
    tx.focus(LIST, true);
}

fn step_up(app: &mut App, tx: &mut Tx) {
    let rows = visible_rows(app);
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
            mark_key(app, rows[i - 1].key.clone(), tx);
        }
    }
}

fn jump_edge(app: &mut App, first: bool, tx: &mut Tx) -> bool {
    let rows = visible_rows(app);
    let target = if first { rows.first() } else { rows.last() };
    if let Some(row) = target {
        mark_key(app, row.key.clone(), tx);
    }
    true
}

fn step_page(app: &mut App, down: bool, tx: &mut Tx) -> bool {
    let rows = visible_rows(app);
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
    mark_key(app, rows[next].key.clone(), tx);
    true
}

fn handle_right(app: &mut App, tx: &mut Tx) -> bool {
    let rows = visible_rows(app);
    let current = app[&CHOOSER].as_ref().and_then(|c| c.state.mark.as_deref());
    let Some(i) = current.and_then(|m| rows.iter().position(|r| r.key == m)) else {
        return false;
    };
    let row = &rows[i];
    match row.expanded {
        Some(true) => {
            if let Some(child) = rows.get(i + 1).filter(|next| next.depth > row.depth) {
                mark_key(app, child.key.clone(), tx);
            }
            true
        }
        Some(false) => {
            let Some(host_id) = app[&CHOOSER].as_ref().map(|c| c.state.host_id.clone()) else {
                return false;
            };
            let hp = host_projects(app, &host_id, app[&CHOOSER].as_ref().and_then(|c| c.story.as_ref()));
            let fetch = app[&CHOOSER]
                .as_mut()
                .map(|c| c.state.open_tree_row(&row.key, &hp.dirs))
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
    let rows = visible_rows(app);
    let current = app[&CHOOSER].as_ref().and_then(|c| c.state.mark.as_deref());
    let Some(i) = current.and_then(|m| rows.iter().position(|r| r.key == m)) else {
        return false;
    };
    let row = &rows[i];
    if row.kind != RowKind::Tree {
        return false;
    }
    if row.expanded == Some(true) {
        if let Some(chooser) = app[&CHOOSER].as_mut() {
            chooser.state.close_tree_row(&row.key);
        }
        return true;
    }
    if let Some(parent) = rows[..i]
        .iter()
        .rev()
        .find(|cand| cand.kind == RowKind::Tree && cand.depth < row.depth)
    {
        mark_key(app, parent.key.clone(), tx);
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
    let rows = visible_rows(app);
    if rows.is_empty() {
        return false;
    }
    let query = {
        let Some(chooser) = app[&CHOOSER].as_mut() else {
            return false;
        };
        if chooser.clock - chooser.typeahead_at < TYPEAHEAD_WINDOW {
            chooser.typeahead.push_str(ch);
        } else {
            chooser.typeahead = ch.into();
        }
        chooser.typeahead_at = chooser.clock;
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
        .find(|row| row.name.to_lowercase().starts_with(&query));
    if let Some(row) = hit {
        mark_key(app, row.key.clone(), tx);
    }
    true
}
