//! What floats over the end of a form's text: the answer, which stays at hand while the text scrolls.

use super::{Button, Drawn, TextField};

/// The field and the buttons that a form ends with, in the order it was written in.
#[derive(Clone, Debug, PartialEq)]
pub struct Dock {
    pub field: Option<TextField>,
    pub buttons: Vec<Button>,
}

/// A form separated into the words before its first control, its controls (with any text between them), and the dock at
/// its end. Small caption lines taken from the end belong to the words.
#[derive(Clone, Debug, PartialEq)]
pub struct FormParts {
    pub words: Vec<Drawn>,
    pub controls: Vec<Drawn>,
    pub dock: Option<Dock>,
}

/// Separates a form into its leading words, its controls, and the answer dock at its end.
pub fn parts(mut form: Drawn) -> FormParts {
    let mut root = &mut form;
    while let Drawn::Card { child, .. } = root {
        root = child;
    }
    let Drawn::Stack {
        row: false, children, ..
    } = root
    else {
        return match contains_control(&form) {
            true => FormParts {
                words: vec![],
                controls: vec![form],
                dock: None,
            },
            false => FormParts {
                words: vec![form],
                controls: vec![],
                dock: None,
            },
        };
    };
    let (small, dock) = take_dock(children);
    if let Drawn::Stack { children, .. } = form {
        let first_control = children.iter().position(contains_control);
        let (mut words, controls) = match first_control {
            Some(at) => {
                let mut rest = children;
                let controls = rest.split_off(at);
                (rest, controls)
            }
            None => (children, vec![]),
        };
        words.extend(small);
        return FormParts { words, controls, dock };
    }
    // Wrapped in a Card: keep the card intact in controls when it holds controls, else in words.
    let (words, controls) = match contains_control(&form) {
        true => (small, vec![form]),
        false => {
            let mut words = vec![form];
            words.extend(small);
            (words, vec![])
        }
    };
    FormParts { words, controls, dock }
}

/// Takes the answer off the end of a form's root column: the buttons there and the text field right before them. Small
/// lines among them become the end of the text. A form that does not end with buttons stays whole.
pub fn split(mut form: Drawn) -> (Drawn, Option<Dock>) {
    let mut root = &mut form;
    while let Drawn::Card { child, .. } = root {
        root = child;
    }
    let Drawn::Stack {
        row: false, children, ..
    } = root
    else {
        return (form, None);
    };
    let (small, dock) = take_dock(children);
    children.extend(small);
    (form, dock)
}

fn take_dock(children: &mut Vec<Drawn>) -> (Vec<Drawn>, Option<Dock>) {
    let is_text = |part: &Drawn| !is_small(part) && !has_only_buttons(part);
    let end = children.iter().rposition(is_text).map_or(0, |last| last + 1);
    if !children[end..].iter().any(has_only_buttons) {
        return (vec![], None);
    }
    let (small, answers): (Vec<Drawn>, Vec<Drawn>) = children.split_off(end).into_iter().partition(is_small);
    let field = match children.pop_if(|last| matches!(last, Drawn::Field(_))) {
        Some(Drawn::Field(field)) => Some(field),
        _ => None,
    };
    // The line that set the answer apart from the text has nothing under it any more.
    if children.last() == Some(&Drawn::Divider) {
        children.pop();
    }
    let buttons = answers.into_iter().flat_map(buttons_of).collect();
    (small, Some(Dock { field, buttons }))
}

fn contains_control(part: &Drawn) -> bool {
    match part {
        Drawn::Button(_) | Drawn::Field(_) | Drawn::Check { .. } | Drawn::Choice { .. } => true,
        Drawn::Card { child, .. } => contains_control(child),
        Drawn::Stack { children, .. } => children.iter().any(contains_control),
        Drawn::Divider | Drawn::Text { .. } => false,
    }
}

fn is_small(part: &Drawn) -> bool {
    matches!(part, Drawn::Text { caption: true, .. })
}

fn has_only_buttons(part: &Drawn) -> bool {
    match part {
        Drawn::Button(_) => true,
        Drawn::Stack { children, .. } => !children.is_empty() && children.iter().all(has_only_buttons),
        _ => false,
    }
}

fn buttons_of(part: Drawn) -> Vec<Button> {
    match part {
        Drawn::Button(button) => vec![button],
        Drawn::Stack { children, .. } => children.into_iter().flat_map(buttons_of).collect(),
        _ => vec![],
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::a2ui::{layout, surface_of};

    /// The shapes of 52 forms that agents wrote and of the example in skills/a2ui, by the parts of their root column:
    /// what each keeps in its text, and the answer it ends with. A word that is no part is a button, with a star the
    /// primary one.
    const FORMS: &[(&str, &str, Option<&str>)] = &[
        (
            "text check field row( *yes change ask ) small",
            "text check small",
            Some("field yes change ask"),
        ),
        (
            "text text field column( *yes ask change ) small",
            "text text small",
            Some("field yes ask change"),
        ),
        (
            "text choice choice field column( *yes change no ) small",
            "text choice choice small",
            Some("field yes change no"),
        ),
        ("text field row( *yes no ask )", "text", Some("field yes no ask")),
        (
            "text choice line text choice line field *yes",
            "text choice line text choice",
            Some("field yes"),
        ),
        (
            "text row( *do part no ) line field mine",
            "text row( do part no )",
            Some("field mine"),
        ),
        (
            "text choice check row( *do wait ) line field mine",
            "text choice check row( do wait )",
            Some("field mine"),
        ),
        ("text row( *yes no ) small", "text small", Some("yes no")),
        ("text row( *yes no ) field", "text row( yes no ) field", None),
        (
            "text column( *yes no ) field small",
            "text column( yes no ) field small",
            None,
        ),
        (
            "text column( *yes no ) field line small",
            "text column( yes no ) field line small",
            None,
        ),
        (
            "text row( *yes no ) line field mine line text",
            "text row( yes no ) line field mine line text",
            None,
        ),
    ];

    /// The form as the client gets it from vibestd.
    fn form(parts: &str) -> Drawn {
        let mut components = vec![];
        let mut open = vec![("root".to_owned(), "Column", vec![])];
        for (at, part) in parts.split(' ').chain([")"]).enumerate() {
            if part == ")" {
                let (id, component, children) = open.pop().unwrap();
                components.push(json!({ "id": id, "component": component, "children": children }));
                continue;
            }
            let id = format!("part-{at}");
            open.last_mut().unwrap().2.push(id.clone());
            let value = json!({ "@path": "/value" });
            let component = match part {
                "row(" | "column(" => {
                    open.push((id, if part == "row(" { "Row" } else { "Column" }, vec![]));
                    continue;
                }
                "text" => json!({ "id": id, "component": "Text", "text": part }),
                "small" => json!({ "id": id, "component": "Text", "text": part, "variant": "caption" }),
                "line" => json!({ "id": id, "component": "Divider" }),
                "field" => json!({ "id": id, "component": "TextField", "label": "", "value": value }),
                "check" => json!({ "id": id, "component": "CheckBox", "label": "", "value": value }),
                "choice" => json!({ "id": id, "component": "ChoicePicker", "options": [], "value": value }),
                button => {
                    let label = format!("{id}-label");
                    let words = button.trim_start_matches('*');
                    components.push(json!({ "id": label, "component": "Text", "text": words }));
                    let variant = if words == button { "default" } else { "primary" };
                    json!({ "id": id, "component": "Button", "child": label, "variant": variant })
                }
            };
            components.push(component);
        }
        let message = json!({ "version": "v1.0", "createSurface": { "surfaceId": "main", "components": components } });
        let surface = surface_of(&[message]).expect("drawable");
        layout(&surface, &surface.data)
    }

    fn names(parts: &[Drawn]) -> String {
        let names = parts.iter().map(|part| match part {
            Drawn::Stack { row, children, .. } => {
                format!("{}( {} )", if *row { "row" } else { "column" }, names(children))
            }
            Drawn::Text { text, .. } => text.clone(),
            Drawn::Button(button) => button.label.clone(),
            Drawn::Divider => "line".into(),
            Drawn::Field(_) => "field".into(),
            Drawn::Check { .. } => "check".into(),
            Drawn::Choice { .. } => "choice".into(),
            Drawn::Card { .. } => "card".into(),
        });
        names.collect::<Vec<_>>().join(" ")
    }

    #[test]
    fn a_card_keeps_its_fields_but_not_its_answer_buttons() {
        let card = |parts| Drawn::Card {
            grow: false,
            child: Box::new(form(parts)),
        };
        let (rest, dock) = split(card("field choice check line row( wait *go )"));
        assert_eq!(rest, card("field choice check"));
        let dock = dock.unwrap();
        assert_eq!(
            dock.buttons.iter().map(|b| b.label.as_str()).collect::<Vec<_>>(),
            ["wait", "go"]
        );
    }

    #[test]
    fn the_answer_at_the_end_of_a_form_floats() {
        for (parts, text, answer) in FORMS {
            let (rest, dock) = split(form(parts));
            let Drawn::Stack { children, .. } = &rest else {
                panic!("{rest:?}")
            };
            assert_eq!(names(children), *text, "{parts}");
            let dock = dock.map(|dock| {
                let field = dock.field.into_iter().map(Drawn::Field);
                names(
                    &field
                        .chain(dock.buttons.into_iter().map(Drawn::Button))
                        .collect::<Vec<_>>(),
                )
            });
            assert_eq!(dock.as_deref(), *answer, "{parts}");
        }
    }

    #[test]
    fn parts_separates_leading_words_and_controls_for_every_shape() {
        let expected: &[(&str, &str, &str, Option<&str>)] = &[
            (
                "text check field row( *yes change ask ) small",
                "text small",
                "check",
                Some("field yes change ask"),
            ),
            (
                "text text field column( *yes ask change ) small",
                "text text small",
                "",
                Some("field yes ask change"),
            ),
            (
                "text choice choice field column( *yes change no ) small",
                "text small",
                "choice choice",
                Some("field yes change no"),
            ),
            ("text field row( *yes no ask )", "text", "", Some("field yes no ask")),
            (
                "text choice line text choice line field *yes",
                "text",
                "choice line text choice",
                Some("field yes"),
            ),
            (
                "text row( *do part no ) line field mine",
                "text",
                "row( do part no )",
                Some("field mine"),
            ),
            (
                "text choice check row( *do wait ) line field mine",
                "text",
                "choice check row( do wait )",
                Some("field mine"),
            ),
            ("text row( *yes no ) small", "text small", "", Some("yes no")),
            ("text row( *yes no ) field", "text", "row( yes no ) field", None),
            (
                "text column( *yes no ) field small",
                "text",
                "column( yes no ) field small",
                None,
            ),
            (
                "text column( *yes no ) field line small",
                "text",
                "column( yes no ) field line small",
                None,
            ),
            (
                "text row( *yes no ) line field mine line text",
                "text",
                "row( yes no ) line field mine line text",
                None,
            ),
        ];
        for (input, words, controls, answer) in expected {
            let split = parts(form(input));
            assert_eq!(names(&split.words), *words, "words of {input}");
            assert_eq!(names(&split.controls), *controls, "controls of {input}");
            let dock = split.dock.map(|dock| {
                let field = dock.field.into_iter().map(Drawn::Field);
                names(
                    &field
                        .chain(dock.buttons.into_iter().map(Drawn::Button))
                        .collect::<Vec<_>>(),
                )
            });
            assert_eq!(dock.as_deref(), *answer, "dock of {input}");
        }
    }
}
