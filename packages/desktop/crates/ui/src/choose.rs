//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/list.rs at aa0908a79; changed: the dialog,
//! the field and the list of Rune's kit, and what is open is state.
//!
//! A list to choose from by typing.

use rune::{Cx, El, KeyEvent, TextEdit, Transition, Tx, col, el};
use rune_kit::headless::Dialog;
use rune_kit::list_nav::{NavAction, NavPolicy, page_size};
use rune_kit::{Kit, KitCx as _, PopupItem, PopupList, TextInput, popover};
use vibest_kernel::{App, Slot};
use vibest_state::find::fit;

use crate::dialog::room;
use crate::icons;
use crate::look::for_list;
use crate::style::{
    COMMAND_POPUP_ROUNDED, COMMAND_POPUP_WIDTH, DIALOG_POPUP_TOP, GAP, INPUT_HEIGHT, MENU_ITEM_HEIGHT, SPACING_1,
    SPACING_2, TEXT_SM,
};

/// The width of a list over a button.
const NARROW: f32 = 340.0;
/// The most of the list that shows at once.
const HEIGHT: f32 = 400.0;
/// What stands over and under the rows: the field, a line, and what is free around both.
const AROUND: f32 = INPUT_HEIGHT + 4.0 * SPACING_2 + 1.0;
const LIST: &str = "choices";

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

/// A list to choose from.
pub struct Choices {
    /// The command that opens it, and closes it again.
    pub own: &'static str,
    /// What the field says while it is empty.
    pub asks: &'static str,
    pub sections: Vec<Section>,
}

/// The list that is open.
pub(crate) struct Choosing {
    choices: Choices,
    /// What is typed.
    field: TextEdit,
    /// The place of the chosen row among those that are listed.
    at: usize,
    /// The keys of the button that it opens over, and of what it does not reach beyond at the sides.
    over: Option<(String, String)>,
}

pub(crate) static CHOOSING: Slot<Option<Choosing>> = Slot::new();

/// Opens a list in place of the one that is open. The command that opened it closes it.
pub fn choose(app: &mut App, choices: Choices) {
    let open = app[&CHOOSING].as_ref();
    let is_own = open.is_some_and(|open| open.choices.own == choices.own);
    let mut rows = choices.sections.iter().flat_map(|(_, rows)| rows);
    let at = rows.position(|row| row.is_here).unwrap_or(0);
    app[&CHOOSING] = (!is_own).then(|| Choosing {
        choices,
        field: TextEdit::default(),
        at,
        over: None,
    });
}

/// The same over a button, no wider than what the button is in.
pub fn choose_over(app: &mut App, button: String, inside: String, choices: Choices) {
    choose(app, choices);
    if let Some(open) = &mut app[&CHOOSING] {
        open.over = Some((button, inside));
    }
}

fn close(app: &mut App) {
    app[&CHOOSING] = None;
}

enum Line<'a> {
    Heading(&'a str),
    Row(&'a Choice),
}

impl Choosing {
    /// All rows under their headings, or those that fit what is typed, the best ones first.
    fn lines(&self) -> Vec<Line<'_>> {
        let (typed, sections) = (&*self.field.text, self.choices.sections.iter());
        if typed.trim().is_empty() {
            let sections = sections.filter(|(_, rows)| !rows.is_empty());
            let lines = sections.flat_map(|(title, rows)| {
                let rows = rows.iter().map(Line::Row);
                std::iter::once(Line::Heading(title)).chain(rows)
            });
            return lines.collect();
        }
        let rows = sections.flat_map(|(_, rows)| rows);
        let mut rows: Vec<(f32, &Choice)> = rows
            .filter_map(|row| Some((fit(typed, &row.name, &row.words)?, row)))
            .collect();
        rows.sort_by(|(a, _), (b, _)| b.total_cmp(a));
        rows.into_iter().map(|(_, row)| Line::Row(row)).collect()
    }

    /// The rows that are listed, each with its line.
    fn rows(&self) -> Vec<(usize, &Choice)> {
        let lines = self.lines().into_iter().enumerate();
        let rows = lines.filter_map(|(at, line)| match line {
            Line::Row(row) => Some((at, row)),
            Line::Heading(_) => None,
        });
        rows.collect()
    }

    /// `height` is that of what shows of the rows.
    fn view(&self, app: &App, k: &Kit, (width, height): (f32, f32)) -> El {
        let (rows, asks) = (self.rows(), self.choices.asks);
        let chosen = rows.get(self.at);
        let items = self.lines().into_iter().map(|line| match line {
            Line::Heading(title) => PopupItem::section_header(title, title),
            Line::Row(row) => row.item(app, k),
        });
        let field = TextInput::new(&self.field)
            .label(asks)
            .placeholder(asks)
            .plain()
            .text_style(TEXT_SM)
            .height(INPUT_HEIGHT)
            .width(None)
            .leading_icon(&icons::SEARCH)
            .active_descendant(chosen.map(|(_, row)| format!("{LIST}-option-{}", row.id)))
            .on_edit_opt(|app: &mut App| Some(&mut app[&CHOOSING].as_mut()?.field))
            .on_change(|app: &mut App, _: &mut Tx| mark(app, 0))
            .autofocus()
            .build(k);
        // Its icon stands over those of the rows.
        let field = col().px(SPACING_1).py(SPACING_2).child(field.key("choices-field"));
        let list = PopupList::new(LIST, "")
            .label(asks)
            .max_height(height)
            .padding(SPACING_2)
            .header(field)
            .items(items)
            .active(chosen.map(|(line, _)| *line))
            .on_active(point)
            .on_choose(|app: &mut App, id: &str, tx: &mut Tx| pick(app, id, tx))
            .build_list(&for_list(k));
        col()
            .w(width)
            .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| hear(app, event, height, tx))
            .child(list)
    }
}

pub(crate) fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(open) = &app[&CHOOSING] else { return };
    let k = cx.kit();
    let over_button = open.over.as_ref();
    let over_button = over_button.and_then(|(button, inside)| Some((cx.layout(button)?, cx.layout(inside)?)));
    let (size, place, scrim) = match over_button {
        Some(([x, y, button, _], [left, ..])) => {
            let right = x + button;
            let left = left.max(right - NARROW);
            let size = (right - left, HEIGHT.min(y - DIALOG_POPUP_TOP - AROUND));
            let place = col().items_start().justify_end().pl(left);
            (size, place.pb(cx.window_size().1 - y + GAP), el())
        }
        None => {
            let (width, height) = room(cx);
            let size = (COMMAND_POPUP_WIDTH.min(width), HEIGHT.min(height - AROUND));
            let place = col().items_center().pt(DIALOG_POPUP_TOP);
            (size, place, el().fill(k.c.scrim))
        }
    };
    // It is there at once and gone at once: whoever opens it types already.
    let list = popover::raised(&k, open.view(app, &k, size), COMMAND_POPUP_ROUNDED).transition(Transition::none());
    Dialog::new(open.choices.own)
        .open(true)
        .label(open.choices.asks)
        .scrim(scrim.transition(Transition::none()))
        .layer_box(place.mount_whole().transition(Transition::none()))
        .on_close(close)
        .content(list)
        .build(over);
}

fn mark(app: &mut App, at: usize) {
    if let Some(open) = &mut app[&CHOOSING] {
        open.at = at;
    }
}

/// The pointer moved onto a line.
fn point(app: &mut App, line: usize) {
    let open = app[&CHOOSING].as_ref();
    let at = open.and_then(|open| open.rows().iter().position(|(at, _)| *at == line));
    if let Some(at) = at {
        mark(app, at);
    }
}

/// `height` is that of what shows of the rows, for a whole page of them.
fn hear(app: &mut App, event: &KeyEvent, height: f32, tx: &mut Tx) -> bool {
    let Some(open) = &app[&CHOOSING] else { return false };
    let rows = open.rows();
    let chosen = rows.get(open.at).map(|(_, row)| row.id.clone());
    let keys = NavPolicy::search_list(open.field.text.is_empty());
    match keys.decode(event, page_size(height, MENU_ITEM_HEIGHT)) {
        Some(NavAction::Move { step, .. }) => {
            if let Some(at) = step.target(Some(open.at), rows.len(), true) {
                mark(app, at);
            }
        }
        Some(NavAction::Activate) => {
            if let Some(id) = chosen {
                pick(app, &id, tx);
            }
        }
        _ => return false,
    }
    true
}

/// Closes the list and does what a row of it says.
fn pick(app: &mut App, id: &str, tx: &mut Tx) {
    let sections = app[&CHOOSING].take().map(|open| open.choices.sections);
    let mut rows = sections.into_iter().flatten().flat_map(|(_, rows)| rows);
    if let Some(row) = rows.find(|row| row.id == id) {
        (row.pick)(app, tx);
    }
}
