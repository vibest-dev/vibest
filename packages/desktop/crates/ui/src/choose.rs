//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/palette.rs at 03220b032; changed: the dialog,
//! the field and the list of Rune's kit, and a row does its own thing when it is chosen. The palette of the commands is
//! not here.
//!
//! A list to choose from by typing.

use rune::{Cx, El, KeyEvent, TextEdit, Transition, Tx, col, el};
use rune_kit::headless::Dialog;
use rune_kit::list_nav::{NavAction, NavPolicy};
use rune_kit::{Kit, KitCx as _, PopupItem, PopupList, TextInput, popover};
use vibest_kernel::{App, Slot};

use crate::motion;
use crate::style::RADIUS;

const WIDTH: f32 = 560.0;
const HEIGHT: f32 = 300.0;
/// How far under the top of the window it is.
const TOP: f32 = 70.0;
/// The rows that Page Up and Page Down go over.
const PAGE: usize = 8;

type Lead = Box<dyn Fn(&Kit) -> El>;
type Pick = Box<dyn FnOnce(&mut App, &mut Tx)>;

/// A row of the list.
pub struct Choice {
    name: String,
    lead: Option<Lead>,
    pick: Pick,
}

impl Choice {
    /// `pick` runs once the list is gone and the keyboard is back where it was.
    pub fn new(name: impl Into<String>, pick: impl FnOnce(&mut App, &mut Tx) + 'static) -> Self {
        Self {
            name: name.into(),
            lead: None,
            pick: Box::new(pick),
        }
    }

    /// Draws what stands before the name.
    pub fn lead(mut self, lead: impl Fn(&Kit) -> El + 'static) -> Self {
        self.lead = Some(Box::new(lead));
        self
    }
}

/// The open list.
pub(crate) struct Choosing {
    words: &'static str,
    groups: Vec<(String, Vec<Choice>)>,
    typed: TextEdit,
    /// The row that was gone to by key, and what was typed then: more typing marks the first row again.
    moved: (String, usize),
}

pub(crate) static CHOOSING: Slot<Option<Choosing>> = Slot::new();

/// Opens a list of groups, each under its heading. `words` stand in the empty field.
pub fn choose(app: &mut App, words: &'static str, groups: Vec<(String, Vec<Choice>)>) {
    app[&CHOOSING] = Some(Choosing {
        words,
        groups,
        typed: TextEdit::default(),
        moved: (String::new(), 0),
    });
}

impl Choosing {
    /// The rows whose name has what is typed in it, each by its group and its place there.
    fn fitting(&self) -> Vec<(usize, usize)> {
        let typed = self.typed.text.to_lowercase();
        let groups = self.groups.iter().enumerate();
        let rows = groups.flat_map(|(group, (_, rows))| rows.iter().enumerate().map(move |(at, row)| (group, at, row)));
        rows.filter(|(.., row)| row.name.to_lowercase().contains(&typed))
            .map(|(group, at, _)| (group, at))
            .collect()
    }

    /// The marked row, by its place among those that fit.
    fn marked(&self) -> usize {
        if self.moved.0 == self.typed.text {
            self.moved.1
        } else {
            0
        }
    }
}

fn close(app: &mut App) {
    app[&CHOOSING] = None;
}

fn pick(app: &mut App, (group, at): (usize, usize), tx: &mut Tx) {
    if let Some(mut open) = app[&CHOOSING].take() {
        let row = open.groups.swap_remove(group).1.swap_remove(at);
        (row.pick)(app, tx);
    }
}

fn key(app: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    let Some(open) = &app[&CHOOSING] else { return false };
    let (fitting, marked) = (open.fitting(), open.marked());
    match NavPolicy::search_list(open.typed.text.is_empty()).decode(event, PAGE) {
        Some(NavAction::Move { step, .. }) => {
            if let (Some(to), Some(open)) = (step.target(Some(marked), fitting.len(), true), &mut app[&CHOOSING]) {
                open.moved = (open.typed.text.to_string(), to);
            }
            true
        }
        Some(NavAction::Activate) => {
            if let Some(row) = fitting.get(marked) {
                pick(app, *row, tx);
            }
            true
        }
        _ => false,
    }
}

pub(crate) fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(open) = &app[&CHOOSING] else { return };
    let k = cx.kit();
    let field = TextInput::new(&open.typed)
        .label(open.words)
        .placeholder(open.words)
        .large()
        .plain()
        .width(None)
        .on_edit_opt(|app: &mut App| Some(&mut app[&CHOOSING].as_mut()?.typed))
        .autofocus()
        .build(&k)
        .key("choose-field");
    let (fitting, now) = (open.fitting(), open.marked());
    let mut items = vec![];
    let mut marked = None;
    for (at, &(group, place)) in fitting.iter().enumerate() {
        let (heading, rows) = &open.groups[group];
        if at == 0 || fitting[at - 1].0 != group {
            items.push(PopupItem::section_header(format!("group-{group}"), heading.as_str()));
        }
        if at == now {
            marked = Some(items.len());
        }
        let row = &rows[place];
        let item = PopupItem::new(format!("{group}-{place}"), row.name.as_str());
        items.push(match &row.lead {
            Some(lead) => item.leading(lead(&k)),
            None => item,
        });
    }
    let list = PopupList::new("choices", "")
        .label(open.words)
        .max_height(HEIGHT)
        .header(field)
        .items(items)
        .active(marked)
        .on_choose(|app: &mut App, id: &str, tx: &mut Tx| {
            let row = id
                .split_once('-')
                .and_then(|(group, at)| Some((group.parse().ok()?, at.parse().ok()?)));
            if let Some(row) = row {
                pick(app, row, tx);
            }
        })
        .build_list(&k);
    let list = col().w(WIDTH).on_key_preview(key).child(list);
    let list = popover::raised(&k, list, RADIUS).transition(motion::fade().combined(Transition::offset(0.0, -8.0)));
    Dialog::new("choose")
        .open(true)
        .modal(true)
        .label(open.words)
        .scrim(el().fill(k.c.scrim).transition(motion::fade()))
        .layer_box(col().items_center().pt(TOP))
        .on_close(close)
        .content(list)
        .build(over);
}
