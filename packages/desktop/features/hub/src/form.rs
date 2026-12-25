//! From the present client, apps/vibest-desktop/crates/app/src/ui/hub/form.rs at aa0908a79; changed: the fields of Rune's
//! kit, whose text the form reads where it lies, so that nothing follows their changes.
//!
//! The form of an attention item: read once the item is shown, and answered with the reply of the button pressed.

use std::collections::HashMap;

use rune::{El, TextEdit, col, el, row, text};
use rune_kit::{Checkbox, Field, Kit, RadioGroup, RadioItem, TextArea, TextInput};
use serde_json::Value;
use vibest_api::types::AttentionUiMessages;
use vibest_api::{Error, Target};
use vibest_client::a2ui::{Choice, Data, Drawn, Surface, chosen, fields_of, layout, set_at, surface_of};
use vibest_client::store::{AskKey, Store};
use vibest_client::work::Job;
use vibest_kernel::App;
use vibest_ui::parts::pill;
use vibest_ui::style::{CARD_INSET_X, INLINE_GAP, META, RADIUS};
use vibest_ui::theme::Palette;

use crate::attention::{ATTENTION, resolve, sending};
use crate::{PART_GAP, prose};

/// The lines a long field shows, and how many it grows to before it scrolls.
const LINES: usize = 5;
const MAX_LINES: usize = 12;

pub(crate) enum Form {
    Reading(Job<Result<AttentionUiMessages, Error>>),
    /// No form the desktop can draw: the summary stands.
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
}

struct Written {
    path: Option<String>,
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

    /// Whether it is drawn, or still read.
    pub fn is_there(&self) -> bool {
        matches!(self, Self::Reading(_) | Self::Filled(_))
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
}

impl Filled {
    fn new(surface: Surface) -> Option<Self> {
        let data = surface.data.clone();
        let drawn = layout(&surface, &data)?;
        let written = |field: &Drawn| match field {
            Drawn::Field { id, value, path, .. } => {
                let (path, text) = (path.clone(), TextEdit::new(value.as_str()));
                Some((id.clone(), Written { path, text }))
            }
            _ => None,
        };
        let fields = fields_of(&drawn).into_iter().filter_map(written).collect();
        Some(Self { surface, data, fields })
    }

    /// The form as it stands, with the text of its fields.
    pub fn drawn(&self) -> Option<Drawn> {
        let mut data = self.data.clone();
        for Written { path, text } in self.fields.values() {
            if let Some(path) = path {
                set_at(&mut data, path, Value::String(text.text.clone()));
            }
        }
        layout(&self.surface, &data)
    }
}

/// The form of the item that is shown; None where the summary stands alone.
pub(crate) fn view(app: &App, ask: &AskKey, project_id: &str, k: &Kit) -> Option<El> {
    let p = k.ext::<Palette>();
    match app[&ATTENTION].forms.get(ask) {
        None | Some(Form::Reading(_)) => Some(text("Loading the form…").font(META).color(p.dim)),
        Some(Form::Summary) => None,
        Some(Form::Failed(why)) => Some(failure(ask, why, k)),
        Some(Form::Filled(filled)) => {
            let ui = Ui {
                ask,
                project_id,
                fields: &filled.fields,
                is_sending: sending(app, ask),
                k,
            };
            Some(ui.node(&filled.drawn()?))
        }
    }
}

/// Why the form could not be read, with a button that reads it again.
fn failure(ask: &AskKey, why: &str, k: &Kit) -> El {
    let again = ask.clone();
    let again = pill("Try again", false).on_press(move |app: &mut App| app[&ATTENTION].read_again(&again));
    row()
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .child(small(&format!("Couldn't load the form: {why}"), k).shrink().min_w(0.0))
        .child(again.build(k).key(format!("att-again-{}", ask.1)))
}

fn small(words: &str, k: &Kit) -> El {
    text(words).font(META).color(k.ext::<Palette>().muted).wrap()
}

/// Sets a value of the form's data.
fn put(app: &mut App, ask: &AskKey, path: Option<&str>, value: Value) {
    if let (Some(Form::Filled(filled)), Some(path)) = (app[&ATTENTION].forms.get_mut(ask), path) {
        set_at(&mut filled.data, path, value);
    }
}

fn grown(el: El, grow: bool) -> El {
    match grow {
        true => el.grow(1.0).shrink().min_w(0.0),
        false => el,
    }
}

struct Ui<'a> {
    ask: &'a AskKey,
    project_id: &'a str,
    fields: &'a HashMap<String, Written>,
    is_sending: bool,
    k: &'a Kit,
}

impl Ui<'_> {
    fn name(&self, id: &str) -> String {
        format!("att-{}-{id}", self.ask.1)
    }

    /// What a press does that sets a value of the form's data.
    fn puts(&self, path: Option<&String>, value: Value) -> impl Fn(&mut App) + use<> {
        let (ask, path) = (self.ask.clone(), path.cloned());
        move |app: &mut App| put(app, &ask, path.as_deref(), value.clone())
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
                    true => row().flex_wrap().center_y().gap(INLINE_GAP),
                    false => col().gap(PART_GAP),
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
                let children = children.iter().map(|child| self.node(child));
                grown(stack, *grow).children(children)
            }
            Drawn::Card { grow, child } => grown(col(), *grow)
                .padding(CARD_INSET_X)
                .radius(RADIUS)
                .border(1.0, p.border)
                .fill(p.background)
                .child(self.node(child)),
            Drawn::Divider => el().w_full().h(1.0).fill(p.border),
            Drawn::Text {
                id,
                grow,
                caption,
                text,
            } => match caption {
                true => grown(small(text, k), *grow),
                false => grown(prose(self.name(id), text, k), *grow),
            },
            Drawn::Button {
                id,
                label,
                primary,
                blocked,
                reply,
            } => {
                let is_off = blocked.is_some() || reply.is_none() || self.is_sending;
                let (ask, project_id, reply) = (self.ask.clone(), self.project_id.to_owned(), reply.clone());
                let button = pill(label, *primary)
                    .disabled(is_off)
                    .on_press(move |app: &mut App| resolve(app, &ask, &project_id, reply.clone()));
                let why = blocked.as_deref().filter(|why| !why.is_empty());
                row()
                    .gap(INLINE_GAP)
                    .center_y()
                    .child(button.build(k).key(self.name(id)))
                    .children(why.map(|why| small(why, k)))
            }
            Drawn::Field {
                id,
                grow,
                label,
                long,
                placeholder,
                error,
                ..
            } => {
                let Some(field) = self.fields.get(id) else { return col() };
                let named = match label.as_str() {
                    "" => placeholder.as_str(),
                    label => label,
                };
                let (ask, of) = (self.ask.clone(), id.clone());
                let is_wrong = error.as_ref().is_some_and(|error| !error.is_empty());
                let field = match long {
                    true => TextArea::new(&field.text)
                        .label(named)
                        .placeholder(placeholder)
                        .auto_grow(LINES, MAX_LINES)
                        .return_inserts_newline(true)
                        .indent_with_tab(false)
                        .invalid(is_wrong)
                        .width(None)
                        .on_edit_opt(move |app: &mut App| app[&ATTENTION].forms.get_mut(&ask)?.text(&of))
                        .build(k),
                    false => TextInput::new(&field.text)
                        .label(named)
                        .placeholder(placeholder)
                        .invalid(is_wrong)
                        .width(None)
                        .on_edit_opt(move |app: &mut App| app[&ATTENTION].forms.get_mut(&ask)?.text(&of))
                        .build(k),
                };
                grown(self.labelled(label, error.as_deref(), field.key(self.name(id))), *grow)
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
                let list = match (chips, many) {
                    (true, _) => row().flex_wrap().gap(INLINE_GAP).children(each.map(|(name, each)| {
                        let chip = pill(&each.label, each.on).pressed(each.on);
                        chip.on_press(picks(each)).build(k).key(name)
                    })),
                    (false, true) => col().gap(INLINE_GAP).children(each.map(|(name, each)| {
                        let check = Checkbox::new(each.on).label(&each.label).wrap();
                        check.on_toggle(picks(each)).build(k).key(name)
                    })),
                    (false, false) => each
                        .fold(RadioGroup::new().key(self.name(id)), |group, (name, each)| {
                            let item = RadioItem::new(&each.label, each.on).key(name);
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

    /// A control with its label over it, and under it what is wrong with it.
    fn labelled(&self, label: &str, error: Option<&str>, control: El) -> El {
        let error = error.filter(|error| !error.is_empty());
        match (label, error) {
            ("", None) => control,
            ("", _) => Field::new().control(control).error_opt(error).build(self.k),
            _ => Field::new()
                .label(label)
                .control(control)
                .error_opt(error)
                .build(self.k),
        }
    }
}
