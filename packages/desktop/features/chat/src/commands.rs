//! The list over the field while the name of a command of the agent's program or, after "@", of a file is typed.

use rune::{Cx, El, Key, KeyEvent, Tx, text};
use rune_kit::list_nav::{NavAction, NavPolicy, page_size};
use rune_kit::{KitCx as _, PopupItem, PopupList};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::composer::mentioned;
use vibest_state::file_meta::filter_repo_files;
use vibest_state::identity::{Field, RowId};
use vibest_state::panel_tabs::file_name;
use vibest_ui::look::for_list;
use vibest_ui::messages::{self, Kind, Message};
use vibest_ui::parts::file_tile;
use vibest_ui::style::{INLINE_GAP, MENU_ITEM_HEIGHT, SIZE_TILE_SM, TEXT_SM, TEXT_XS};
use vibest_ui::theme::Palette;

use crate::field::{DRAFTS, Draft, choose, editor, mark_dirty, name};
use crate::line::to_terminal_clearing;

const LIST: &str = "chat-commands";
/// What says that a command was not given.
pub const REFUSED: &str = "chat-command-refused";
/// The most of the list that shows at once.
const HEIGHT: f32 = 240.0;
/// So many files are offered for what is typed.
const FILES: usize = 20;

struct Row {
    /// The name of a command, or the path of a file.
    id: String,
    label: String,
    about: String,
    /// A command that the chat cannot give. These are the last ones.
    is_in_terminal: bool,
}

impl Row {
    fn file(path: &str) -> Self {
        let name = file_name(path);
        Self {
            id: path.into(),
            label: name.into(),
            about: path[..path.len() - name.len()].trim_end_matches('/').into(),
            is_in_terminal: false,
        }
    }
}

/// The rows in the list of a pane; none when it is not open.
fn listed(app: &App, pane: &Field) -> Vec<Row> {
    let draft = app[&DRAFTS].by_pane.get(pane);
    let Some(draft) = draft.filter(|draft| draft.edit.focused && !draft.is_shut) else {
        return vec![];
    };
    if let Some((_, typed)) = draft.mention() {
        let files = filter_repo_files(app[&STORE].files_beside(pane), typed, FILES);
        return files.into_iter().map(Row::file).collect();
    }
    let Some(row) = pane.row() else {
        return vec![];
    };
    let commands = app[&STORE].commands(row, &draft.edit.text).into_iter();
    let rows = commands.map(|each| Row {
        id: each.name.clone(),
        label: format!("/{}", each.name),
        about: match each.terminal {
            true => "Only in the terminal".into(),
            false => each.description.clone(),
        },
        is_in_terminal: each.terminal,
    });
    rows.collect()
}

/// The place of the marked row; None when there is none that can be chosen.
fn marked_at(rows: &[Row], draft: &Draft) -> Option<usize> {
    let last = rows.iter().rposition(|row| !row.is_in_terminal)?;
    Some(draft.at.min(last))
}

/// The key of the marked row, which the field names to a screen reader; None when the list is not open.
pub fn marked(app: &App, pane: &Field) -> Option<String> {
    let rows = listed(app, pane);
    let row = rows.get(marked_at(&rows, app[&DRAFTS].by_pane.get(pane)?)?)?;
    Some(format!("{LIST}-option-{}", row.id))
}

pub fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    for (pane, draft) in &app[&DRAFTS].by_pane {
        let rows = listed(app, pane);
        let Some([width, _]) = cx.layout_size(&name("frame", pane)).filter(|_| !rows.is_empty()) else {
            continue;
        };
        let at = marked_at(&rows, draft);
        // The kit draws a name and what is said beside it in one style.
        let mut k = for_list(&cx.kit());
        k.ty.ui_compact = TEXT_XS;
        let ink = k.ext::<Palette>().foreground;
        let is_files = draft.mention().is_some();
        let items = rows.into_iter().map(|row| {
            let name = text(row.label.as_str()).font(TEXT_SM).color(ink).truncate();
            let lead = is_files.then(|| file_tile(&row.id, SIZE_TILE_SM, &k));
            let item = PopupItem::new(row.id, row.label)
                .label_with(name)
                .description(row.about)
                .disabled(row.is_in_terminal);
            match lead {
                Some(lead) => item.leading(lead),
                None => item,
            }
        });
        let label = match draft.mention() {
            Some(_) => "Files",
            None => "Commands",
        };
        let [marked, chosen] = [pane.clone(), pane.clone()];
        PopupList::new(LIST, name("frame", pane))
            .label(label)
            .offset(INLINE_GAP)
            .width(width)
            .max_height(HEIGHT)
            .items(items)
            .active(at)
            .on_active(move |app: &mut App, at: usize| app[&DRAFTS].of(&marked).at = at)
            .on_choose(move |app: &mut App, id: &str, tx: &mut Tx| fill(app, &chosen, id, tx))
            .build(&k, over);
        // The kit makes a button of the surface, so that a click beside a row does nothing: here it holds the rows.
        if let Some(list) = over.pop() {
            over.push(list.role("group").label(label));
        }
    }
}

/// What the keys do in the list, while the person types in the field.
pub fn hear(app: &mut App, pane: &Field, event: &KeyEvent, tx: &mut Tx) -> bool {
    let mut rows = listed(app, pane);
    let is_open = !rows.is_empty();
    rows.retain(|row| !row.is_in_terminal);
    let draft = app[&DRAFTS].of(pane);
    let action = NavPolicy::search_list(false).decode(event, page_size(HEIGHT, MENU_ITEM_HEIGHT));
    if is_open && matches!(action, Some(NavAction::Escape)) {
        draft.is_shut = true;
        return true;
    }
    let Some(Row { id, .. }) = rows.get(draft.at.min(rows.len().saturating_sub(1))) else {
        return false;
    };
    match action {
        Some(NavAction::Move { step, .. }) => {
            if let Some(at) = step.target(Some(draft.at), rows.len(), true) {
                draft.at = at;
            }
        }
        // A name that is there whole goes out as any message does.
        Some(NavAction::Activate) if draft.edit.text.strip_prefix('/') == Some(&**id) => return false,
        Some(NavAction::Activate) => fill(app, pane, id, tx),
        _ if event.key == Key::Tab => fill(app, pane, id, tx),
        _ => return false,
    }
    true
}

/// Says that a command works only in the terminal of the agent, and leads there.
pub fn refuse(app: &mut App, pane: &RowId, command: &str, tx: &mut Tx) {
    let (of, given) = (pane.clone(), format!("/{command}"));
    let message = Message::new(Kind::Failed, "Couldn't give the command")
        .text(format!("{given} works only in the agent's terminal"))
        .key(REFUSED)
        .more(move |_, cx| to_terminal_clearing(&of, given.clone(), &cx.kit()).self_start());
    messages::show(app, message, tx);
}

/// Writes a command or the path of a file into the field, where words can follow it.
fn fill(app: &mut App, pane: &Field, id: &str, tx: &mut Tx) {
    let draft = editor(app, pane);
    match draft.mention().map(|(at, _)| at) {
        Some(at) => {
            draft.edit.set_selection(at, draft.edit.focus);
            draft.edit.insert(&mentioned(id));
            draft.changed();
        }
        None => draft.write(format!("/{id} ")),
    }
    mark_dirty(app, pane);
    choose(pane, tx);
}
