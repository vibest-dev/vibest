//! An attention item's A2UI form in the Attention detail (herdr-app vibest-hub/attention-card.ts): read once the item
//! is shown, its text fields mounted on the next frame, and answered with the reply of the button pressed.

use std::collections::HashMap;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::input::{Input, InputEvent, InputState, Textarea, TextareaState};
use gpui_kit::component::text::TextView;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, AppContext as _, Context, Div, Entity, InteractiveElement, IntoElement, ParentElement,
    StatefulInteractiveElement, Styled, Subscription, Window, div,
};
use serde_json::Value;
use vibest_api::Target;

use super::attention::Attention;
use crate::a2ui::{Choice, Data, Drawn, Surface, chosen, fields_of, layout, set_at, surface_of};
use crate::store::AskKey;
use crate::style::{BODY, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS, RADIUS_SMALL, palette, scaled};
use crate::theme::Palette;
use crate::ui::parts::{color, id, pill, pressable};

pub enum Field {
    Line(Entity<InputState>),
    Area(Entity<TextareaState>),
}

pub enum Form {
    Loading,
    /// No form the desktop can draw: the summary stands.
    Summary,
    /// Why it could not be read.
    Failed(String),
    /// Read, waiting for a frame to mount its fields.
    Read(Surface),
    Drawn {
        surface: Surface,
        data: Data,
        fields: HashMap<String, Field>,
        _changes: Vec<Subscription>,
    },
}

const MARK: f32 = 16.;
const LONG_FIELD: f32 = 112.;

/// Reads the item's form the first time it is shown, and mounts its fields once it is read.
pub fn follow(page: &mut Attention, key: &AskKey, project_id: &str, window: &mut Window, cx: &mut Context<Attention>) {
    match page.forms.remove(key) {
        None => {
            page.forms.insert(key.clone(), Form::Loading);
            let client = page.store.read(cx).client().clone();
            let to = Target::project(&key.0, project_id);
            let key = key.clone();
            cx.spawn(async move |this, cx| {
                let ui = client.attention_ui(&to, &key.1).await;
                let _ = this.update(cx, |page, cx| {
                    let form = match ui {
                        Ok(ui) => surface_of(&ui.messages).map_or(Form::Summary, Form::Read),
                        Err(error) => Form::Failed(error.message()),
                    };
                    page.forms.insert(key, form);
                    cx.notify();
                });
            })
            .detach();
        }
        Some(Form::Read(surface)) => {
            let form = mount(surface, key, window, cx);
            page.forms.insert(key.clone(), form);
        }
        Some(form) => {
            page.forms.insert(key.clone(), form);
        }
    }
}

fn mount(surface: Surface, key: &AskKey, window: &mut Window, cx: &mut Context<Attention>) -> Form {
    let data = surface.data.clone();
    let mut fields = HashMap::new();
    let mut changes = vec![];
    let Some(tree) = layout(&surface, &data) else {
        return Form::Summary;
    };
    for field in fields_of(&tree) {
        let Drawn::Field {
            id,
            long,
            value,
            placeholder,
            path,
            ..
        } = field
        else {
            continue;
        };
        let (key, path) = (key.clone(), path.clone());
        let follow = move |this: &mut Attention, text: String, cx: &mut Context<Attention>| {
            if let (Some(Form::Drawn { data, .. }), Some(path)) = (this.forms.get_mut(&key), &path) {
                set_at(data, path, Value::String(text));
            }
            cx.notify();
        };
        let (value, placeholder) = (value.clone(), placeholder.clone());
        if *long {
            let state = cx.new(|cx| {
                TextareaState::new(window, cx)
                    .placeholder(placeholder)
                    .default_value(value)
            });
            changes.push(cx.subscribe(&state, move |this, state, event: &InputEvent, cx| {
                if matches!(event, InputEvent::Change) {
                    let text = state.read(cx).value().to_string();
                    follow(this, text, cx);
                }
            }));
            fields.insert(id.clone(), Field::Area(state));
        } else {
            let state = cx.new(|cx| {
                InputState::new(window, cx)
                    .placeholder(placeholder)
                    .default_value(value)
            });
            changes.push(cx.subscribe(&state, move |this, state, event: &InputEvent, cx| {
                if matches!(event, InputEvent::Change) {
                    let text = state.read(cx).value().to_string();
                    follow(this, text, cx);
                }
            }));
            fields.insert(id.clone(), Field::Line(state));
        }
    }
    Form::Drawn {
        surface,
        data,
        fields,
        _changes: changes,
    }
}

/// The drawn form, or None when there is none to draw (still loading, or the summary stands).
pub fn answer(page: &Attention, key: &AskKey, project_id: &str, cx: &Context<Attention>) -> Option<AnyElement> {
    let Some(Form::Drawn {
        surface, data, fields, ..
    }) = page.forms.get(key)
    else {
        return None;
    };
    let tree = layout(surface, data)?;
    let ui = Ui {
        key,
        project_id,
        fields,
        sending: page.busy.contains(key),
    };
    Some(ui.node(&tree, cx))
}

/// Why the form could not be read, with a button that reads it again.
pub fn failure(page: &Attention, key: &AskKey, cx: &Context<Attention>) -> Option<AnyElement> {
    let Some(Form::Failed(why)) = page.forms.get(key) else {
        return None;
    };
    let (p, again) = (palette(cx), key.clone());
    let again = cx.listener(move |page, _: &gpui_kit::ClickEvent, _, cx| {
        page.forms.remove(&again);
        cx.notify();
    });
    let button = pill(format!("att-again-{}", key.1), "Try again", false, false, cx).on_click(again);
    let failure = h_flex()
        .gap(scaled(INLINE_GAP))
        .child(Ui::small(format!("Couldn't load the form: {why}"), p))
        .child(button.test_support());
    Some(failure.into_any_element())
}

pub fn loading(page: &Attention, key: &AskKey) -> bool {
    matches!(page.forms.get(key), Some(Form::Loading | Form::Read(_)))
}

struct Ui<'a> {
    key: &'a AskKey,
    project_id: &'a str,
    fields: &'a HashMap<String, Field>,
    sending: bool,
}

fn grown(el: Div, grow: bool) -> Div {
    el.when(grow, |el| el.flex_1().min_w_0())
}

impl Ui<'_> {
    fn name(&self, id: &str) -> String {
        format!("att-{}-{id}", self.key.1)
    }

    fn small(text: impl Into<String>, p: &Palette) -> Div {
        div()
            .text_size(scaled(META))
            .text_color(color(p.muted))
            .child(text.into())
    }

    /// Sets a value of the form's data.
    fn put(
        &self,
        path: Option<String>,
        value: Value,
        cx: &Context<Attention>,
    ) -> impl Fn(&gpui_kit::ClickEvent, &mut Window, &mut gpui_kit::App) + 'static {
        let key = self.key.clone();
        cx.listener(move |this, _, _, cx| {
            if let (Some(Form::Drawn { data, .. }), Some(path)) = (this.forms.get_mut(&key), &path) {
                set_at(data, path, value.clone());
            }
            cx.notify();
        })
    }

    fn mark(round: bool, on: bool, p: &Palette) -> Div {
        h_flex()
            .size(scaled(MARK))
            .flex_none()
            .items_center()
            .justify_center()
            .rounded(scaled(if round { MARK / 2. } else { RADIUS_SMALL }))
            .border_1()
            .border_color(color(if on { p.solid } else { p.input }))
            .bg(color(if on { p.solid } else { p.background }))
            .text_size(scaled(META))
            .text_color(color(p.solid_foreground))
            .child(match (on, round) {
                (false, _) => "",
                (true, true) => "•",
                (true, false) => "✓",
            })
    }

    fn node(&self, node: &Drawn, cx: &Context<Attention>) -> AnyElement {
        let p = palette(cx);
        match node {
            Drawn::Stack {
                row,
                grow,
                align,
                justify,
                children,
            } => {
                let stack = match row {
                    true => h_flex().flex_wrap(),
                    false => v_flex(),
                };
                let children: Vec<AnyElement> = children.iter().map(|child| self.node(child, cx)).collect();
                grown(stack, *grow)
                    .gap(scaled(INLINE_GAP))
                    .when(align.as_deref() == Some("start"), |el| el.items_start())
                    .when(align.as_deref() == Some("center"), |el| el.items_center())
                    .when(align.as_deref() == Some("end"), |el| el.items_end())
                    .when(justify.as_deref() == Some("center"), |el| el.justify_center())
                    .when(justify.as_deref() == Some("end"), |el| el.justify_end())
                    .when(justify.as_deref() == Some("spaceBetween"), |el| el.justify_between())
                    .children(children)
                    .into_any_element()
            }
            Drawn::Card { grow, child } => grown(v_flex(), *grow)
                .p(scaled(12.))
                .rounded(scaled(RADIUS))
                .border_1()
                .border_color(color(p.border))
                .bg(color(p.background))
                .child(self.node(child, cx))
                .into_any_element(),
            Drawn::Divider => div().h(scaled(1.)).flex_none().bg(color(p.border)).into_any_element(),
            Drawn::Text {
                id: name,
                grow,
                caption,
                text,
            } => match caption {
                true => grown(Self::small(text.clone(), p), *grow).into_any_element(),
                false => grown(div(), *grow)
                    .text_size(scaled(BODY))
                    .text_color(color(p.foreground))
                    .child(TextView::markdown(id(self.name(name)), text.clone()).selectable(true))
                    .into_any_element(),
            },
            Drawn::Button {
                id: name,
                label,
                primary,
                blocked,
                reply,
            } => {
                let disabled = blocked.is_some() || reply.is_none() || self.sending;
                let (key, project_id, reply) = (self.key.clone(), self.project_id.to_string(), reply.clone());
                h_flex()
                    .gap(scaled(INLINE_GAP))
                    .items_center()
                    .child(
                        pill(self.name(name), label.clone(), *primary, disabled, cx)
                            .when(!disabled, |el| {
                                el.on_click(cx.listener(move |this, _, window, cx| {
                                    this.resolve(key.clone(), project_id.clone(), reply.clone(), window, cx);
                                }))
                            })
                            .test_support(),
                    )
                    .when_some(blocked.clone().filter(|b| !b.is_empty()), |el, why| {
                        el.child(Self::small(why, p))
                    })
                    .into_any_element()
            }
            Drawn::Field {
                id: name,
                grow,
                label,
                long,
                error,
                ..
            } => {
                let frame = div()
                    .id(id(self.name(name)))
                    .rounded(scaled(RADIUS))
                    .text_size(scaled(BODY))
                    .text_color(color(p.foreground));
                let field = match self.fields.get(name) {
                    Some(Field::Area(state)) => frame.h(scaled(LONG_FIELD)).child(Textarea::new(state).size_full()),
                    Some(Field::Line(state)) => frame.child(Input::new(state)),
                    None => frame.h(scaled(if *long { LONG_FIELD } else { 32. })),
                };
                grown(v_flex(), *grow)
                    .gap(scaled(INLINE_GAP_TIGHT))
                    .when(!label.is_empty(), |el| el.child(Self::small(label.clone(), p)))
                    .child(field.test_support())
                    .when_some(error.clone().filter(|e| !e.is_empty()), |el, e| {
                        el.child(Self::small(e, p))
                    })
                    .into_any_element()
            }
            Drawn::Check {
                id: name,
                label,
                on,
                path,
                error,
            } => v_flex()
                .gap(scaled(INLINE_GAP_TIGHT))
                .child(
                    pressable(h_flex().id(id(self.name(name))), p)
                        .rounded(scaled(RADIUS_SMALL))
                        .gap(scaled(INLINE_GAP))
                        .items_center()
                        .cursor_pointer()
                        .on_click(self.put(path.clone(), Value::Bool(!on), cx))
                        .child(Self::mark(false, *on, p))
                        .child(div().text_size(scaled(BODY)).child(label.clone()))
                        .test_support(),
                )
                .when_some(error.clone().filter(|e| !e.is_empty()), |el, e| {
                    el.child(Self::small(e, p))
                })
                .into_any_element(),
            Drawn::Choice {
                id: name,
                grow,
                label,
                many,
                chips,
                path,
                options,
                error,
            } => {
                let option = |(i, each): (usize, &Choice), cx: &Context<Attention>| -> AnyElement {
                    let value = chosen(*many, options, &each.value);
                    let name = self.name(&format!("{name}-{i}"));
                    match chips {
                        true => pill(name, each.label.clone(), each.on, false, cx)
                            .on_click(self.put(path.clone(), value, cx))
                            .test_support()
                            .into_any_element(),
                        false => pressable(h_flex().id(id(name)), p)
                            .rounded(scaled(RADIUS_SMALL))
                            .gap(scaled(INLINE_GAP))
                            .items_center()
                            .cursor_pointer()
                            .on_click(self.put(path.clone(), value, cx))
                            .child(Self::mark(!many, each.on, p))
                            .child(
                                div()
                                    .flex_1()
                                    .min_w_0()
                                    .text_size(scaled(BODY))
                                    .child(each.label.clone()),
                            )
                            .test_support()
                            .into_any_element(),
                    }
                };
                let options: Vec<AnyElement> = options.iter().enumerate().map(|each| option(each, cx)).collect();
                let list = match chips {
                    true => h_flex().flex_wrap(),
                    false => v_flex(),
                };
                grown(v_flex(), *grow)
                    .gap(scaled(INLINE_GAP))
                    .when(!label.is_empty(), |el| el.child(Self::small(label.clone(), p)))
                    .child(list.gap(scaled(INLINE_GAP)).children(options))
                    .when_some(error.clone().filter(|e| !e.is_empty()), |el, e| {
                        el.child(Self::small(e, p))
                    })
                    .into_any_element()
            }
        }
    }
}
