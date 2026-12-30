//! The form of an attention item: read once the item is shown, drawn whole in the agent's own order, and answered with
//! the reply of the button pressed.

use std::collections::HashMap;

use rune::{El, TextEdit, Tx, col, el, row, text};
use rune_kit::{
    ButtonVariant, Checkbox, Field, Kit, RadioGroup, RadioItem, SegmentedControl, TextArea, TextAreaMetrics, TextInput,
};
use serde_json::Value;
use vibest_api::types::AttentionUiMessages;
use vibest_api::{Error, Target};
use vibest_client::a2ui::{
    Blocked, Button, Choice, Data, Drawn, Surface, TextField, chosen, fields_of, layout, set_at, surface_of,
};
use vibest_client::store::{AskKey, Store};
use vibest_client::work::Job;
use vibest_kernel::App;
use vibest_ui::parts::{pill, refused, segmented_form};
use vibest_ui::style::{
    BORDER_LINE, INLINE_GAP, INPUT_PADDING, PANEL_CARD_ROUNDED, SPACING_2, SPACING_3, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::PART_GAP;
use crate::attention::links::attention_markdown;
use crate::attention::state::Place;
use crate::attention::{ATTENTION, resolve, sending};

/// The lines a long text field starts with, and how many it grows to before it scrolls.
const LINES: usize = 2;
const MAX_LINES: usize = 8;
/// Up to four choices with no more letters than this stand in one segmented control.
const SHORT_WORDS: usize = 32;

pub(crate) const CLOSED: &str = "Closed elsewhere. Your answer was not sent.";

pub(crate) enum Form {
    Reading(Job<Result<AttentionUiMessages, Error>>),
    /// No form the desktop can draw: the summary and program's own field stand.
    Summary,
    /// Why it could not be read.
    Failed(String),
    Filled(Filled),
}

/// A form with what the person has chosen and written in it.
pub(crate) struct Filled {
    surface: Surface,
    data: Data,
    fields: HashMap<String, Written>,
    /// The button pressed last whose condition was not met.
    missed: Option<String>,
}

struct Written {
    path: Option<String>,
    /// What stood in it before the person wrote.
    first: String,
    text: TextEdit,
}

impl Form {
    pub fn read(store: &Store, ask: &AskKey, project_id: &str) -> Self {
        let client = store.client().clone();
        let (to, id) = (Target::project(&ask.0, project_id), ask.1.clone());
        Self::Reading(store.work().start(async move { client.attention_ui(&to, &id).await }))
    }

    pub fn has_news(&self) -> bool {
        matches!(self, Self::Reading(job) if job.is_ready())
    }

    /// Whether the person has chosen or written something in it.
    pub fn is_filled_in(&self) -> bool {
        let Self::Filled(filled) = self else { return false };
        let is_written = |field: &Written| field.text.text != field.first;
        filled.data != filled.surface.data || filled.fields.values().any(is_written)
    }

    pub fn take(&mut self) {
        let Self::Reading(job) = self else { return };
        *self = match job.take() {
            Some(Ok(ui)) => surface_of(&ui.messages)
                .and_then(Filled::new)
                .map_or(Self::Summary, Self::Filled),
            Some(Err(error)) => Self::Failed(error.message()),
            None => return,
        };
    }

    /// The text of a field, for what is typed into it.
    pub fn text(&mut self, id: &str) -> Option<&mut TextEdit> {
        match self {
            Self::Filled(filled) => Some(&mut filled.fields.get_mut(id)?.text),
            _ => None,
        }
    }

    /// Raw Markdown strings of all Text components in tree order.
    pub fn raw_texts(&self) -> Vec<String> {
        match self {
            Self::Filled(filled) => filled.surface.raw_texts(&filled.data),
            _ => vec![],
        }
    }
}

impl Filled {
    fn new(surface: Surface) -> Option<Self> {
        let data = surface.data.clone();
        let drawn = layout(&surface, &data);
        let written = |field: &TextField| {
            let (path, first) = (field.path.clone(), field.value.clone());
            let text = TextEdit::new(first.as_str());
            (field.id.clone(), Written { path, first, text })
        };
        let fields = fields_of(&drawn).into_iter().map(written).collect();
        Some(Self {
            surface,
            data,
            fields,
            missed: None,
        })
    }

    /// The form as it stands, with the text of its fields.
    pub fn drawn(&self) -> Drawn {
        let mut data = self.data.clone();
        for Written { path, text, .. } in self.fields.values() {
            if let Some(path) = path {
                set_at(&mut data, path, Value::String(text.text.clone()));
            }
        }
        layout(&self.surface, &data)
    }
}

/// Draws the whole A2UI form in the agent's exact order, or None where the summary and own field should stand.
#[allow(clippy::too_many_arguments)]
pub(crate) fn view(
    app: &App,
    place: &Place,
    ask: &AskKey,
    project_id: &str,
    is_kept: bool,
    away: Option<&str>,
    k: &Kit,
) -> Option<El> {
    let p = k.ext::<Palette>();
    match app[&ATTENTION].forms.get(ask) {
        None | Some(Form::Failed(_)) if away.is_some() => None,
        None | Some(Form::Reading(_)) => Some(text("Loading the form…").font(TEXT_SM).color(p.muted_foreground)),
        Some(Form::Summary) => None,
        Some(Form::Failed(why)) => Some(failure(ask, why, k)),
        Some(Form::Filled(filled)) => {
            let is_sending = sending(app, ask);
            let drawn = filled.drawn();
            let missed_id = filled.missed.as_deref().filter(|_| !is_kept && away.is_none());
            let missed_about = missed_id
                .and_then(|id| find_button(&drawn, id))
                .and_then(|button| button.blocked.as_ref())
                .and_then(|blocked| blocked.about.as_deref());
            let ui = Ui {
                app,
                place,
                ask,
                project_id,
                fields: &filled.fields,
                missed: missed_id,
                missed_about,
                is_sending,
                is_closed: is_kept && !is_sending,
                away,
                k,
            };
            let body = ui.node(&drawn);
            let stopped = ui.why_stopped().map(|why| ui.reason(why).w_full());
            Some(
                col()
                    .key(format!("attention-answer-{}", ask.1))
                    .w_full()
                    .gap(PART_GAP)
                    .child(body)
                    .children(stopped),
            )
        }
    }
}

fn find_button<'a>(node: &'a Drawn, id: &str) -> Option<&'a Button> {
    match node {
        Drawn::Button(button) if button.id == id => Some(button),
        Drawn::Card { child, .. } => find_button(child, id),
        Drawn::Stack { children, .. } => children.iter().find_map(|child| find_button(child, id)),
        _ => None,
    }
}

/// The words that the answer to this one was not sent. Only once they come into view can it be let go.
pub(crate) fn tells_closed(words: El, ask: &AskKey) -> El {
    let key = ask.clone();
    words
        .key(format!("attention-closed-{}", ask.1))
        .on_visible(move |app: &mut App, visible: bool, tx: &mut Tx| {
            if visible {
                app[&ATTENTION].told(&key);
            }
            tx.live_only();
        })
}

/// Why the form could not be read, with a button that reads it again.
fn failure(ask: &AskKey, why: &str, k: &Kit) -> El {
    let again = ask.clone();
    let again = pill("Try again", false).on_press(move |app: &mut App| app[&ATTENTION].read_again(&again));
    row()
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .child(
            text(format!("Couldn't load the form: {why}"))
                .font(TEXT_SM)
                .color(k.ext::<Palette>().destructive_foreground)
                .wrap()
                .shrink()
                .min_w(0.0),
        )
        .child(again.build(k).key(format!("att-again-{}", ask.1)))
}

/// The kit for a field of several lines, whose text starts where that of a field of one line does.
pub(crate) fn writing(k: &Kit) -> Kit {
    let mut k = k.clone();
    k.metrics.text_area = Some(TextAreaMetrics {
        style: TEXT_SM,
        padding: INPUT_PADDING,
    });
    k
}

fn small(words: &str, k: &Kit) -> El {
    text(words)
        .font(TEXT_XS)
        .color(k.ext::<Palette>().muted_foreground)
        .wrap()
        .w_full()
}

/// Sets a value of the form's data.
fn put(app: &mut App, ask: &AskKey, path: Option<&str>, value: Value) {
    if let (Some(Form::Filled(filled)), Some(path)) = (app[&ATTENTION].forms.get_mut(ask), path) {
        set_at(&mut filled.data, path, value);
    }
}

/// Says why a button sends nothing yet, and gives the keyboard to what it is about.
fn miss(app: &mut App, ask: &AskKey, button: &str, about: Option<&str>, tx: &mut Tx) {
    if let Some(Form::Filled(filled)) = app[&ATTENTION].forms.get_mut(ask) {
        filled.missed = Some(button.into());
    }
    if let Some(about) = about {
        tx.scroll_into_view(about);
        tx.focus(about, tx.by_keys());
    }
}

fn grown(el: El, grow: bool) -> El {
    match grow {
        true => el.grow(1.0).shrink().min_w(0.0),
        false => el,
    }
}

fn name_of(field: &TextField) -> &str {
    match field.label.as_str() {
        "" => &field.placeholder,
        label => label,
    }
}

struct Ui<'a> {
    app: &'a App,
    place: &'a Place,
    ask: &'a AskKey,
    project_id: &'a str,
    fields: &'a HashMap<String, Written>,
    missed: Option<&'a str>,
    missed_about: Option<&'a str>,
    is_sending: bool,
    is_closed: bool,
    away: Option<&'a str>,
    k: &'a Kit,
}

impl Ui<'_> {
    fn name(&self, id: &str) -> String {
        format!("att-{}-{id}", self.ask.1)
    }

    fn why_stopped(&self) -> Option<&str> {
        self.is_closed.then_some(CLOSED).or(self.away)
    }

    fn puts(&self, path: Option<&String>, value: Value) -> impl Fn(&mut App) + use<> {
        let (ask, path) = (self.ask.clone(), path.cloned());
        move |app: &mut App| put(app, &ask, path.as_deref(), value.clone())
    }

    fn button(&self, button: &Button) -> El {
        let (ask, project_id, reply) = (self.ask.clone(), self.project_id.to_owned(), button.reply.clone());
        let id = button.id.clone();
        let blocked = button
            .blocked
            .as_ref()
            .map(|blocked| blocked.about.as_deref().map(|about| self.name(about)));
        pill(&button.label, button.primary)
            .disabled(reply.is_none() || self.is_sending || self.is_closed)
            .on_press(move |app: &mut App, tx: &mut Tx| match &blocked {
                Some(about) => miss(app, &ask, &id, about.as_deref(), tx),
                None => resolve(app, &ask, &project_id, reply.clone(), "Sent"),
            })
            .build(self.k)
            .key(self.name(&button.id))
    }

    fn missed<'b>(&self, button: &'b Button) -> Option<&'b Blocked> {
        let blocked = button.blocked.as_ref()?;
        (self.missed == Some(button.id.as_str()) && !blocked.why.is_empty()).then_some(blocked)
    }

    fn reason(&self, why: &str) -> El {
        let p = self.k.ext::<Palette>();
        let (style, tone) = match self.why_stopped() {
            Some(_) => (TEXT_SM, p.blocked),
            None => (TEXT_XS, p.destructive_foreground),
        };
        let reason = text(why).font(style).color(tone).wrap();
        match self.is_closed {
            true => tells_closed(reason, self.ask),
            false => reason,
        }
    }

    fn area(&self, field: &TextField) -> Option<TextArea> {
        let (ask, of) = (self.ask.clone(), field.id.clone());
        let area = TextArea::new(&self.fields.get(&field.id)?.text)
            .label(name_of(field))
            .read_only(self.is_closed)
            .return_inserts_newline(true)
            .indent_with_tab(false)
            .width(None)
            .on_edit_opt(move |app: &mut App| app[&ATTENTION].forms.get_mut(&ask)?.text(&of));
        Some(area)
    }

    fn node(&self, node: &Drawn) -> El {
        let k = self.k;
        let p = k.ext::<Palette>();
        match node {
            Drawn::Stack {
                row: across,
                grow,
                align,
                justify,
                children,
            } => {
                let stack = match across {
                    true => row().flex_wrap().center_y().gap(SPACING_2),
                    false => col().w_full().gap(PART_GAP),
                };
                let stack = match align.as_deref() {
                    Some("start") => stack.items_start(),
                    Some("center") => stack.items_center(),
                    Some("end") => stack.items_end(),
                    _ => stack,
                };
                let stack = match justify.as_deref() {
                    Some("center") => stack.justify_center(),
                    Some("end") => stack.justify_end(),
                    Some("spaceBetween") => stack.justify_between(),
                    _ => stack,
                };
                let mut row_missed: Option<&Blocked> = None;
                let rendered: Vec<El> = children
                    .iter()
                    .filter_map(|child| match child {
                        Drawn::Button(_) if self.away.is_some() => None,
                        Drawn::Button(button) if *across => {
                            if let Some(blocked) = self.missed(button) {
                                row_missed = Some(blocked);
                            }
                            Some(self.button(button))
                        }
                        _ => Some(self.node(child)),
                    })
                    .collect();
                grown(stack, *grow)
                    .children(rendered)
                    .children(row_missed.map(|blocked| self.reason(&blocked.why)))
            }
            Drawn::Card { grow, child } => grown(col().w_full(), *grow)
                .padding(SPACING_3)
                .radius(PANEL_CARD_ROUNDED)
                .border(BORDER_LINE, p.border)
                .fill(p.card)
                .child(self.node(child)),
            Drawn::Divider => el().w_full().h(BORDER_LINE).fill(p.border),
            Drawn::Text {
                id,
                grow,
                caption,
                text,
            } => match caption {
                true => grown(small(text, k), *grow),
                false => grown(
                    attention_markdown(self.app, &self.name(id), text, self.place, self.ask, k),
                    *grow,
                ),
            },
            Drawn::Button(_) if self.away.is_some() => el(),
            Drawn::Button(button) => row()
                .flex_wrap()
                .gap(SPACING_2)
                .center_y()
                .child(self.button(button))
                .children(self.missed(button).map(|blocked| self.reason(&blocked.why))),
            Drawn::Field(field) => {
                let error = field.error.as_deref().filter(|error| !error.is_empty());
                let is_invalid = error.is_some() || self.missed_about == Some(field.id.as_str());
                let placeholder = field.placeholder.as_str();
                let control = match field.long {
                    true => self.area(field).map(|area| {
                        let area = area.placeholder(placeholder).auto_grow(LINES, MAX_LINES);
                        area.invalid(is_invalid).build(&writing(k))
                    }),
                    false => self.fields.get(&field.id).map(|written| {
                        let (ask, of) = (self.ask.clone(), field.id.clone());
                        TextInput::new(&written.text)
                            .label(name_of(field))
                            .placeholder(placeholder)
                            .read_only(self.is_closed)
                            .invalid(is_invalid)
                            .width(None)
                            .on_edit_opt(move |app: &mut App| app[&ATTENTION].forms.get_mut(&ask)?.text(&of))
                            .build(k)
                    }),
                };
                let Some(control) = control else { return col() };
                let control = control.key(self.name(&field.id));
                grown(self.labelled(&field.label, error, control), field.grow)
            }
            Drawn::Check {
                id,
                label,
                on,
                path,
                error,
            } => {
                let check = Checkbox::new(*on).label(label).wrap();
                let check = check.on_toggle(self.puts(path.as_ref(), Value::Bool(!on)));
                self.labelled("", error.as_deref(), check.build(k).key(self.name(id)))
            }
            Drawn::Choice {
                id,
                grow,
                label,
                many,
                chips,
                path,
                options,
                error,
            } => {
                let picks = |each: &Choice| self.puts(path.as_ref(), chosen(*many, options, &each.value));
                let each = options.iter().enumerate();
                let each = each.map(|(at, each)| (self.name(&format!("{id}-{at}")), each));
                let letters: usize = options.iter().map(|each| each.label.chars().count()).sum();
                let is_short = (2..=4).contains(&options.len()) && letters <= SHORT_WORDS;
                let list = match (chips, many) {
                    (true, false) if is_short => {
                        let labels: Vec<&str> = options.iter().map(|each| each.label.as_str()).collect();
                        let chosen = options.iter().position(|each| each.on);
                        let control = SegmentedControl::new(&labels, chosen).key(self.name(id)).label(label);
                        let picks: std::rc::Rc<Vec<_>> = std::rc::Rc::new(options.iter().map(picks).collect());
                        let control = each
                            .enumerate()
                            .fold(control, |control, (at, (name, _))| control.segment_key(at, name));
                        let control = control.fit().on_pick(move |app: &mut App, at, _: &mut Tx| {
                            if let Some(pick) = picks.get(at) {
                                pick(app);
                            }
                        });
                        row().child(segmented_form(control, k))
                    }
                    (true, _) => {
                        let chips = each.map(|(name, each)| {
                            let chip = pill(&each.label, false).variant(ButtonVariant::Ghost).pressed(each.on);
                            chip.on_press(picks(each)).build(k).key(name)
                        });
                        let list = row().key(self.name(id)).flex_wrap().gap(INLINE_GAP);
                        list.children(chips)
                    }
                    (false, true) => {
                        let checks = each.map(|(name, each)| {
                            let check = Checkbox::new(each.on).label(&each.label).wrap();
                            check.on_toggle(picks(each)).build(k).key(name)
                        });
                        col().key(self.name(id)).gap(INLINE_GAP).children(checks)
                    }
                    (false, false) => each
                        .fold(RadioGroup::new().key(self.name(id)), |group, (name, each)| {
                            let words = each.label.clone();
                            let item = RadioItem::new(&each.label, each.on).key(name);
                            let item = item.label_with(move |style, ink| text(words).font(style).color(ink).wrap());
                            group.item(item.on_select(picks(each)))
                        })
                        .gap(INLINE_GAP)
                        .label(label)
                        .hide_label()
                        .build(k),
                };
                grown(self.labelled(label, error.as_deref(), list), *grow)
            }
        }
    }

    fn labelled(&self, label: &str, error: Option<&str>, control: El) -> El {
        let field = match label {
            "" => Field::new(),
            _ => Field::new().label(label),
        };
        match error.filter(|error| !error.is_empty()) {
            Some(error) => refused(field, control, error, self.k),
            None if label.is_empty() => control,
            None => field.control(control).build(self.k),
        }
    }
}
