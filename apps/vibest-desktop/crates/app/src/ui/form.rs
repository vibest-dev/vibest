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
    StatefulInteractiveElement, Styled, Subscription, Window, div, px,
};
use serde_json::Value;

use super::parts::{color, id, pill};
use super::{AskKey, Desktop};
use crate::a2ui::{Choice, Data, Drawn, Surface, chosen, fields_of, layout, set_at, surface_of};
use crate::api::Call;
use crate::style::{BODY, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS, RADIUS_SMALL, palette};
use crate::theme::Palette;

pub enum Field {
    Line(Entity<InputState>),
    Area(Entity<TextareaState>),
}

pub enum Form {
    Loading,
    /// No form the desktop can draw: the summary stands.
    Summary,
    /// Read, waiting for a frame to mount its fields.
    Read(Surface),
    Drawn {
        surface: Surface,
        data: Data,
        fields: HashMap<String, Field>,
        _changes: Vec<Subscription>,
        answered: bool,
    },
}

const MARK: f32 = 16.;
const LONG_FIELD: f32 = 112.;

/// Reads the item's form the first time it is shown, and mounts its fields once it is read.
pub fn follow(desktop: &mut Desktop, key: &AskKey, project_id: &str, window: &mut Window, cx: &mut Context<Desktop>) {
    match desktop.forms.remove(key) {
        None => {
            desktop.forms.insert(key.clone(), Form::Loading);
            let (reply, answer) = tokio::sync::oneshot::channel();
            let call = Call::AttentionUi {
                environment_id: key.0.clone(),
                project_id: project_id.into(),
                attention_id: key.1.clone(),
                reply,
            };
            if desktop.calls.send(call).is_err() {
                desktop.forms.insert(key.clone(), Form::Summary);
                return;
            }
            let key = key.clone();
            cx.spawn(async move |this, cx| {
                let messages = answer.await.ok().flatten();
                let _ = this.update(cx, |desktop, cx| {
                    let form = match messages.as_deref().and_then(surface_of) {
                        Some(surface) => Form::Read(surface),
                        None => Form::Summary,
                    };
                    desktop.forms.insert(key, form);
                    cx.notify();
                });
            })
            .detach();
        }
        Some(Form::Read(surface)) => {
            let form = mount(surface, key, window, cx);
            desktop.forms.insert(key.clone(), form);
        }
        Some(form) => {
            desktop.forms.insert(key.clone(), form);
        }
    }
}

fn mount(surface: Surface, key: &AskKey, window: &mut Window, cx: &mut Context<Desktop>) -> Form {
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
        let follow = move |this: &mut Desktop, text: String, cx: &mut Context<Desktop>| {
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
        answered: false,
    }
}

/// The drawn form, or None when there is none to draw (still loading, or the summary stands).
pub fn answer(desktop: &Desktop, key: &AskKey, project_id: &str, cx: &mut Context<Desktop>) -> Option<AnyElement> {
    let Some(Form::Drawn {
        surface,
        data,
        fields,
        answered,
        ..
    }) = desktop.forms.get(key)
    else {
        return None;
    };
    let tree = layout(surface, data)?;
    let ui = Ui {
        key,
        project_id,
        fields,
        sending: desktop.busy.contains(key),
        answered: *answered,
    };
    Some(ui.node(&tree, cx))
}

pub fn loading(desktop: &Desktop, key: &AskKey) -> bool {
    matches!(desktop.forms.get(key), Some(Form::Loading | Form::Read(_)))
}

struct Ui<'a> {
    key: &'a AskKey,
    project_id: &'a str,
    fields: &'a HashMap<String, Field>,
    sending: bool,
    answered: bool,
}

fn grown(el: Div, grow: bool) -> Div {
    el.when(grow, |el| el.flex_1().min_w_0())
}

impl Ui<'_> {
    fn name(&self, id: &str) -> String {
        format!("att-{}-{id}", self.key.1)
    }

    fn small(text: impl Into<String>, p: &Palette) -> Div {
        div().text_size(px(META)).text_color(color(p.muted)).child(text.into())
    }

    /// Sets a value of the form's data.
    fn put(
        &self,
        path: Option<String>,
        value: Value,
        cx: &Context<Desktop>,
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
            .size(px(MARK))
            .flex_none()
            .items_center()
            .justify_center()
            .rounded(px(if round { MARK / 2. } else { RADIUS_SMALL }))
            .border_1()
            .border_color(color(if on { p.solid } else { p.input }))
            .bg(color(if on { p.solid } else { p.background }))
            .text_size(px(META))
            .text_color(color(p.solid_foreground))
            .child(match (on, round) {
                (false, _) => "",
                (true, true) => "•",
                (true, false) => "✓",
            })
    }

    fn node(&self, node: &Drawn, cx: &mut Context<Desktop>) -> AnyElement {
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
                    .gap(px(INLINE_GAP))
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
                .p(px(12.))
                .rounded(px(RADIUS))
                .border_1()
                .border_color(color(p.border))
                .bg(color(p.background))
                .child(self.node(child, cx))
                .into_any_element(),
            Drawn::Divider => div().h(px(1.)).flex_none().bg(color(p.border)).into_any_element(),
            Drawn::Text {
                id: name,
                grow,
                caption,
                text,
            } => match caption {
                true => grown(Self::small(text.clone(), p), *grow).into_any_element(),
                false => grown(div(), *grow)
                    .text_size(px(BODY))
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
                let disabled = blocked.is_some() || reply.is_none() || self.sending || self.answered;
                let (key, project_id, reply) = (self.key.clone(), self.project_id.to_string(), reply.clone());
                h_flex()
                    .gap(px(INLINE_GAP))
                    .items_center()
                    .child(
                        pill(self.name(name), label.clone(), *primary, disabled, cx)
                            .when(!disabled, |el| {
                                el.on_click(cx.listener(move |this, _, _, cx| {
                                    if let Some(Form::Drawn { answered, .. }) = this.forms.get_mut(&key) {
                                        *answered = true;
                                    }
                                    this.resolve(key.clone(), project_id.clone(), reply.clone(), cx);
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
                    .rounded(px(RADIUS))
                    .text_size(px(BODY))
                    .text_color(color(p.foreground));
                let field = match self.fields.get(name) {
                    Some(Field::Area(state)) => frame.h(px(LONG_FIELD)).child(Textarea::new(state).size_full()),
                    Some(Field::Line(state)) => frame.child(Input::new(state)),
                    None => frame.h(px(if *long { LONG_FIELD } else { 32. })),
                };
                grown(v_flex(), *grow)
                    .gap(px(INLINE_GAP_TIGHT))
                    .when(!label.is_empty(), |el| el.child(Self::small(label.clone(), p)))
                    .child(field)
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
                .gap(px(INLINE_GAP_TIGHT))
                .child(
                    h_flex()
                        .id(id(self.name(name)))
                        .gap(px(INLINE_GAP))
                        .items_center()
                        .cursor_pointer()
                        .on_click(self.put(path.clone(), Value::Bool(!on), cx))
                        .child(Self::mark(false, *on, p))
                        .child(div().text_size(px(BODY)).child(label.clone())),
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
                let option = |(i, each): (usize, &Choice), cx: &mut Context<Desktop>| -> AnyElement {
                    let value = chosen(*many, options, &each.value);
                    let name = self.name(&format!("{name}-{i}"));
                    match chips {
                        true => pill(name, each.label.clone(), each.on, false, cx)
                            .on_click(self.put(path.clone(), value, cx))
                            .into_any_element(),
                        false => h_flex()
                            .id(id(name))
                            .gap(px(INLINE_GAP))
                            .items_center()
                            .cursor_pointer()
                            .on_click(self.put(path.clone(), value, cx))
                            .child(Self::mark(!many, each.on, p))
                            .child(div().flex_1().min_w_0().text_size(px(BODY)).child(each.label.clone()))
                            .into_any_element(),
                    }
                };
                let options: Vec<AnyElement> = options.iter().enumerate().map(|each| option(each, cx)).collect();
                let list = match chips {
                    true => h_flex().flex_wrap(),
                    false => v_flex(),
                };
                grown(v_flex(), *grow)
                    .gap(px(INLINE_GAP))
                    .when(!label.is_empty(), |el| el.child(Self::small(label.clone(), p)))
                    .child(list.gap(px(INLINE_GAP)).children(options))
                    .when_some(error.clone().filter(|e| !e.is_empty()), |el, e| {
                        el.child(Self::small(e, p))
                    })
                    .into_any_element()
            }
        }
    }
}
