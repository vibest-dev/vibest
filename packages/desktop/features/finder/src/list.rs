//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/list.rs at aa0908a79; changed: the field and the
//! list of Rune's kit.
//!
//! A list to choose from by typing.

use std::rc::Rc;

use rune::{El, KeyEvent, TextEdit, Tx, col, hairline};
use rune_kit::list_nav::{NavAction, NavPolicy, page_size};
use rune_kit::{Kit, PopupItem, PopupList, TextInput};
use vibest_kernel::App;
use vibest_state::find::fit;
use vibest_ui::icons;
use vibest_ui::style::{BODY, INLINE_GAP_TIGHT, MENU_ROW};

use crate::{OPEN, Open, Shows};

const WIDTH: f32 = 560.0;
/// The most of the list that shows at once.
const HEIGHT: f32 = 400.0;
const FIELD: f32 = 40.0;
const LIST: &str = "choices";

type Does = Rc<dyn Fn(&mut App, &mut Tx)>;
type Draw = Box<dyn Fn(&App, &Kit) -> Option<El>>;

pub struct Row {
    /// What tells it from the others.
    pub id: String,
    pub name: String,
    /// What else it is found by, after the rows with a name that fits.
    pub words: String,
    /// What stands at its end.
    pub end: Draw,
    /// Done once the list is gone and the keyboard is back where it was.
    pub pick: Does,
}

/// Rows under a heading.
pub type Section = (String, Vec<Row>);

pub struct Choices {
    /// What the field says while it is empty.
    pub asks: &'static str,
    pub sections: Vec<Section>,
    /// The place of the chosen row among those that are listed.
    pub at: usize,
}

enum Line<'a> {
    Heading(&'a str),
    Row(&'a Row),
}

impl Choices {
    /// All rows under their headings, or those that fit what is typed, the best ones first.
    fn lines(&self, typed: &str) -> Vec<Line<'_>> {
        if typed.trim().is_empty() {
            let sections = self.sections.iter().filter(|(_, rows)| !rows.is_empty());
            let lines = sections.flat_map(|(title, rows)| {
                let rows = rows.iter().map(Line::Row);
                std::iter::once(Line::Heading(title)).chain(rows)
            });
            return lines.collect();
        }
        let rows = self.sections.iter().flat_map(|(_, rows)| rows);
        let mut rows: Vec<(f32, &Row)> = rows
            .filter_map(|row| Some((fit(typed, &row.name, &row.words)?, row)))
            .collect();
        rows.sort_by(|(a, _), (b, _)| b.total_cmp(a));
        rows.into_iter().map(|(_, row)| Line::Row(row)).collect()
    }

    /// The rows that are listed, each with its line.
    fn rows(&self, typed: &str) -> Vec<(usize, &Row)> {
        let lines = self.lines(typed).into_iter().enumerate();
        let rows = lines.filter_map(|(at, line)| match line {
            Line::Row(row) => Some((at, row)),
            Line::Heading(_) => None,
        });
        rows.collect()
    }

    pub fn view(&self, app: &App, typed: &TextEdit, k: &Kit) -> El {
        let rows = self.rows(&typed.text);
        let chosen = rows.get(self.at);
        let items = self.lines(&typed.text).into_iter().map(|line| match line {
            Line::Heading(title) => PopupItem::section_header(title, title),
            Line::Row(row) => {
                let item = PopupItem::new(&row.id, &row.name);
                match (row.end)(app, k) {
                    Some(end) => item.trailing(end),
                    None => item,
                }
            }
        });
        let list = PopupList::new(LIST, "")
            .label(self.asks)
            .max_height(HEIGHT)
            .items(items)
            .active(chosen.map(|(line, _)| *line))
            .on_active(point)
            .on_choose(|app: &mut App, id: &str, tx: &mut Tx| pick(app, id, tx))
            .build_list(k);
        let field = TextInput::new(typed)
            .label(self.asks)
            .placeholder(self.asks)
            .plain()
            .text_style(BODY)
            .height(FIELD)
            .width(None)
            .leading_icon(&icons::SEARCH)
            .active_descendant(chosen.map(|(_, row)| format!("{LIST}-option-{}", row.id)))
            .on_edit_opt(|app: &mut App| Some(&mut app[&OPEN].as_mut()?.field))
            .on_change(|app: &mut App, _: &mut Tx| choose(app, 0))
            .on_key(hear)
            .autofocus()
            .build(k);
        col()
            .w(WIDTH)
            .child(field.key("choices-field"))
            .child(hairline(k.c.border_base).w_full())
            .child(list.w_full().padding(INLINE_GAP_TIGHT))
    }
}

/// The list that is open, with what is typed.
fn open(app: &App) -> Option<(&Choices, &str)> {
    match app[&OPEN].as_ref()? {
        Open {
            shows: Shows::Choices(choices),
            field,
            ..
        } => Some((choices, &field.text)),
        _ => None,
    }
}

fn choose(app: &mut App, at: usize) {
    if let Some(Open {
        shows: Shows::Choices(choices),
        ..
    }) = &mut app[&OPEN]
    {
        choices.at = at;
    }
}

/// The pointer moved onto a line.
fn point(app: &mut App, line: usize) {
    let at = open(app).and_then(|(choices, typed)| {
        let rows = choices.rows(typed);
        rows.iter().position(|(at, _)| *at == line)
    });
    if let Some(at) = at {
        choose(app, at);
    }
}

fn hear(app: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    let Some((choices, typed)) = open(app) else {
        return false;
    };
    let rows = choices.rows(typed);
    let keys = NavPolicy::search_list(typed.is_empty());
    match keys.decode(event, page_size(HEIGHT, MENU_ROW)) {
        Some(NavAction::Move { step, .. }) => {
            if let Some(at) = step.target(Some(choices.at), rows.len(), true) {
                choose(app, at);
            }
        }
        Some(NavAction::Activate) => {
            if let Some(id) = rows.get(choices.at).map(|(_, row)| row.id.clone()) {
                pick(app, &id, tx);
            }
        }
        _ => return false,
    }
    true
}

fn pick(app: &mut App, id: &str, tx: &mut Tx) {
    let row = open(app).and_then(|(choices, _)| {
        let mut rows = choices.sections.iter().flat_map(|(_, rows)| rows);
        rows.find(|row| row.id == id).map(|row| row.pick.clone())
    });
    app[&OPEN] = None;
    if let Some(pick) = row {
        pick(app, tx);
    }
}
