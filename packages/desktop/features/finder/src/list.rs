//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/list.rs at aa0908a79; changed: the field and the
//! list of Rune's kit.
//!
//! A list to choose from by typing.

use rune::{Chord, ChordKey, ChordMod, El, KeyEvent, TextEdit, Tx, col};
use rune_kit::list_nav::{NavAction, NavPolicy, page_size};
use rune_kit::{Kit, PopupItem, PopupList, TextInput};
use vibest_kernel::App;
use vibest_state::find::fit;
use vibest_ui::icons;
use vibest_ui::style::{BODY, MENU_ROW};

use crate::{OPEN, Open, Shows};

const WIDTH: f32 = 560.0;
/// The most of the list that shows at once.
const HEIGHT: f32 = 400.0;
const FIELD: f32 = 40.0;
const LIST: &str = "choices";
/// Closes what a row stands for.
const CLOSE: Chord = Chord::new(ChordKey::Char('d')).with(ChordMod::Ctrl);

type Does = Box<dyn FnOnce(&mut App, &mut Tx)>;
type Draw = Box<dyn Fn(&App, &Kit) -> El>;

/// A row of the list.
pub struct Choice {
    /// What tells it from the others.
    id: String,
    name: String,
    words: String,
    lead: Option<Draw>,
    end: Option<Draw>,
    is_here: bool,
    pick: Does,
    close: Option<Does>,
}

impl Choice {
    /// `pick` runs once the list is gone and the keyboard is back where it was.
    pub fn new(id: impl Into<String>, name: impl Into<String>, pick: impl FnOnce(&mut App, &mut Tx) + 'static) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            words: String::new(),
            lead: None,
            end: None,
            is_here: false,
            pick: Box::new(pick),
            close: None,
        }
    }

    /// What else it is found by, after the rows with a name that fits.
    pub fn words(mut self, words: impl Into<String>) -> Self {
        self.words = words.into();
        self
    }

    /// Draws what stands before the name.
    pub fn lead(mut self, lead: impl Fn(&App, &Kit) -> El + 'static) -> Self {
        self.lead = Some(Box::new(lead));
        self
    }

    /// Draws what stands at the row's end.
    pub fn end(mut self, end: impl Fn(&App, &Kit) -> El + 'static) -> Self {
        self.end = Some(Box::new(end));
        self
    }

    /// Whether the person is there now, where the list opens.
    pub fn here(mut self, is_here: bool) -> Self {
        self.is_here = is_here;
        self
    }

    /// What Ctrl-D does, once the list is gone.
    pub fn on_close(mut self, close: impl FnOnce(&mut App, &mut Tx) + 'static) -> Self {
        self.close = Some(Box::new(close));
        self
    }

    fn item(&self, app: &App, k: &Kit) -> PopupItem {
        let item = PopupItem::new(&self.id, &self.name);
        let item = match &self.lead {
            Some(lead) => item.leading(lead(app, k)),
            None => item,
        };
        match &self.end {
            Some(end) => item.trailing(end(app, k)),
            None => item,
        }
    }
}

/// Rows under a heading.
pub type Section = (String, Vec<Choice>);

pub struct Choices {
    /// What the field says while it is empty.
    pub asks: &'static str,
    sections: Vec<Section>,
    /// The place of the chosen row among those that are listed.
    at: usize,
}

enum Line<'a> {
    Heading(&'a str),
    Row(&'a Choice),
}

impl Choices {
    pub fn new(asks: &'static str, sections: Vec<Section>) -> Self {
        let mut rows = sections.iter().flat_map(|(_, rows)| rows);
        let at = rows.position(|row| row.is_here).unwrap_or(0);
        Self { asks, sections, at }
    }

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
        let mut rows: Vec<(f32, &Choice)> = rows
            .filter_map(|row| Some((fit(typed, &row.name, &row.words)?, row)))
            .collect();
        rows.sort_by(|(a, _), (b, _)| b.total_cmp(a));
        rows.into_iter().map(|(_, row)| Line::Row(row)).collect()
    }

    /// The rows that are listed, each with its line.
    fn rows(&self, typed: &str) -> Vec<(usize, &Choice)> {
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
            Line::Row(row) => row.item(app, k),
        });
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
            .autofocus()
            .build(k);
        let list = PopupList::new(LIST, "")
            .label(self.asks)
            .max_height(HEIGHT)
            .header(field.key("choices-field"))
            .items(items)
            .active(chosen.map(|(line, _)| *line))
            .on_active(point)
            .on_choose(|app: &mut App, id: &str, tx: &mut Tx| pick(app, id, tx))
            .build_list(k);
        col().w(WIDTH).on_key_preview(hear).child(list)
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
    let chosen = rows
        .get(choices.at)
        .map(|(_, row)| (row.id.clone(), row.close.is_some()));
    if CLOSE.matches_tx(event, tx) {
        if let Some((id, true)) = chosen
            && let Some(close) = take(app, &id).and_then(|row| row.close)
        {
            close(app, tx);
        }
        return true;
    }
    let keys = NavPolicy::search_list(typed.is_empty());
    match keys.decode(event, page_size(HEIGHT, MENU_ROW)) {
        Some(NavAction::Move { step, .. }) => {
            if let Some(at) = step.target(Some(choices.at), rows.len(), true) {
                choose(app, at);
            }
        }
        Some(NavAction::Activate) => {
            if let Some((id, _)) = chosen {
                pick(app, &id, tx);
            }
        }
        _ => return false,
    }
    true
}

/// Closes the list for one of its rows.
fn take(app: &mut App, id: &str) -> Option<Choice> {
    let Shows::Choices(choices) = app[&OPEN].take()?.shows else {
        return None;
    };
    let mut rows = choices.sections.into_iter().flat_map(|(_, rows)| rows);
    rows.find(|row| row.id == id)
}

fn pick(app: &mut App, id: &str, tx: &mut Tx) {
    if let Some(row) = take(app, id) {
        (row.pick)(app, tx);
    }
}
