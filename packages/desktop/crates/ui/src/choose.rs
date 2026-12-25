//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/list.rs at aa0908a79; changed: the dialog,
//! the field and the list of Rune's kit, and what is open is state.
//!
//! A list to choose from by typing.

use rune::{Chord, ChordKey, ChordMod, Cx, El, KeyEvent, TextEdit, Transition, Tx, col, el};
use rune_kit::headless::Dialog;
use rune_kit::list_nav::{NavAction, NavPolicy, page_size};
use rune_kit::{Kit, KitCx as _, PopupItem, PopupList, TextInput, popover};
use vibest_kernel::{App, Slot};
use vibest_state::find::fit;

use crate::icons;
use crate::look::for_list;
use crate::style::{BODY, MENU_ROW, RADIUS};

const WIDTH: f32 = 560.0;
/// How far under the top of the window it is.
const TOP: f32 = 70.0;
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

/// A list to choose from.
pub struct Choices {
    /// The command that opens it, and closes it again.
    pub own: &'static str,
    /// The commands whose keys are heard while it is open, its own too.
    pub heard: &'static [&'static str],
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
    });
}

pub fn close(app: &mut App) {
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

    fn view(&self, app: &App, k: &Kit) -> El {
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
            .text_style(BODY)
            .height(FIELD)
            .width(None)
            .leading_icon(&icons::SEARCH)
            .active_descendant(chosen.map(|(_, row)| format!("{LIST}-option-{}", row.id)))
            .on_edit_opt(|app: &mut App| Some(&mut app[&CHOOSING].as_mut()?.field))
            .on_change(|app: &mut App, _: &mut Tx| mark(app, 0))
            .autofocus()
            .build(k);
        let list = PopupList::new(LIST, "")
            .label(asks)
            .max_height(HEIGHT)
            .header(field.key("choices-field"))
            .items(items)
            .active(chosen.map(|(line, _)| *line))
            .on_active(point)
            .on_choose(|app: &mut App, id: &str, tx: &mut Tx| pick(app, id, tx))
            .build_list(&for_list(k));
        col().w(WIDTH).on_key_preview(hear).child(list)
    }
}

pub(crate) fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(open) = &app[&CHOOSING] else { return };
    let (k, choices) = (cx.kit(), &open.choices);
    dialog(choices.own, choices.asks, choices.heard, open.view(app, &k), close, &k).build(over);
}

/// Puts a list over the page, open while it is drawn. The key that closes a tab closes it, and the keys of `heard` do
/// what they do.
pub fn dialog(
    own: &'static str,
    label: &'static str,
    heard: &'static [&'static str],
    list: El,
    close: fn(&mut App),
    k: &Kit,
) -> Dialog {
    let list = list.on_action_id("tab.close", move |app: &mut App, _: &mut Tx| {
        close(app);
        true
    });
    let list = heard.iter().copied().fold(list, |list, command| {
        list.on_action_id(command, move |app: &mut App, tx: &mut Tx| app.run(command, tx))
    });
    // It is there at once and gone at once: whoever opens it types already.
    let list = popover::raised(k, list, RADIUS).transition(Transition::none());
    Dialog::new(own)
        .open(true)
        .label(label)
        .scrim(el().fill(k.c.scrim).transition(Transition::none()))
        .layer_box(
            col()
                .items_center()
                .pt(TOP)
                .mount_whole()
                .transition(Transition::none()),
        )
        .on_close(close)
        .content(list)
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

fn hear(app: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    let Some(open) = &app[&CHOOSING] else { return false };
    let rows = open.rows();
    let chosen = rows.get(open.at).map(|(_, row)| (row.id.clone(), row.close.is_some()));
    if CLOSE.matches_tx(event, tx) {
        if let Some((id, true)) = chosen
            && let Some(close) = take(app, &id).and_then(|row| row.close)
        {
            close(app, tx);
        }
        return true;
    }
    let keys = NavPolicy::search_list(open.field.text.is_empty());
    match keys.decode(event, page_size(HEIGHT, MENU_ROW)) {
        Some(NavAction::Move { step, .. }) => {
            if let Some(at) = step.target(Some(open.at), rows.len(), true) {
                mark(app, at);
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
    let sections = app[&CHOOSING].take()?.choices.sections;
    let mut rows = sections.into_iter().flat_map(|(_, rows)| rows);
    rows.find(|row| row.id == id)
}

fn pick(app: &mut App, id: &str, tx: &mut Tx) {
    if let Some(row) = take(app, id) {
        (row.pick)(app, tx);
    }
}
