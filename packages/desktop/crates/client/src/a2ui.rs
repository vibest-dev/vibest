//! From apps/vibest-desktop/crates/app/src/a2ui.rs.
//!
//! The Attention detail's form: an attention item's A2UI v1.0 messages as a surface, laid out against the data the
//! person edits (herdr-app vibest-hub/attention-ui.ts). A surface the desktop cannot draw (an unknown component or
//! function, a shared or missing child, an image) is refused, and the detail shows the summary instead.

use std::collections::HashMap;

use serde_json::{Map, Value};

mod dock;

pub use dock::{Dock, split};

pub type Data = Map<String, Value>;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Func {
    FormatString,
    Required,
    And,
    Or,
    Not,
}

#[derive(Clone, Debug, PartialEq)]
enum Dynamic {
    Literal(Value),
    Path(String),
    Call(Func, Vec<(String, Dynamic)>),
    List(Vec<Dynamic>),
}

#[derive(Clone, Debug, PartialEq)]
struct Check {
    condition: Dynamic,
    message: String,
}

#[derive(Clone, Debug, PartialEq)]
struct Pick {
    label: Dynamic,
    value: String,
}

#[derive(Clone, Debug, PartialEq)]
enum Kind {
    Stack {
        row: bool,
        children: Vec<String>,
        align: Option<String>,
        justify: Option<String>,
    },
    Card {
        child: String,
    },
    Divider,
    Text {
        text: Dynamic,
        caption: bool,
    },
    Button {
        child: String,
        primary: bool,
        reply: Option<Dynamic>,
        checks: Vec<Check>,
    },
    TextField {
        label: Dynamic,
        value: Dynamic,
        placeholder: Dynamic,
        long: bool,
        checks: Vec<Check>,
    },
    CheckBox {
        label: Dynamic,
        value: Dynamic,
        checks: Vec<Check>,
    },
    ChoicePicker {
        label: Dynamic,
        value: Dynamic,
        many: bool,
        chips: bool,
        options: Vec<Pick>,
        checks: Vec<Check>,
    },
}

#[derive(Clone, Debug, PartialEq)]
struct Component {
    grow: bool,
    kind: Kind,
}

/// The components of one A2UI surface and its starting data.
#[derive(Clone, Debug, PartialEq)]
pub struct Surface {
    components: HashMap<String, Component>,
    pub data: Data,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Choice {
    pub label: String,
    pub value: String,
    pub on: bool,
}

/// A button that answers.
#[derive(Clone, Debug, PartialEq)]
pub struct Button {
    pub id: String,
    pub label: String,
    pub primary: bool,
    pub blocked: Option<Blocked>,
    pub reply: Option<String>,
}

/// The first condition of a button that is not met.
#[derive(Clone, Debug, PartialEq)]
pub struct Blocked {
    pub why: String,
    /// The component that enters the value it is about.
    pub about: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TextField {
    pub id: String,
    pub grow: bool,
    pub label: String,
    pub long: bool,
    pub value: String,
    pub placeholder: String,
    pub path: Option<String>,
    pub error: Option<String>,
}

/// A surface laid out against its data: what the detail draws.
#[derive(Clone, Debug, PartialEq)]
pub enum Drawn {
    Stack {
        row: bool,
        grow: bool,
        align: Option<String>,
        justify: Option<String>,
        children: Vec<Drawn>,
    },
    Card {
        grow: bool,
        child: Box<Drawn>,
    },
    Divider,
    Text {
        id: String,
        grow: bool,
        caption: bool,
        text: String,
    },
    Button(Button),
    Field(TextField),
    Check {
        id: String,
        label: String,
        on: bool,
        path: Option<String>,
        error: Option<String>,
    },
    Choice {
        id: String,
        grow: bool,
        label: String,
        many: bool,
        chips: bool,
        path: Option<String>,
        options: Vec<Choice>,
        error: Option<String>,
    },
}

fn func(name: &str) -> Option<Func> {
    Some(match name {
        "formatString" => Func::FormatString,
        "required" => Func::Required,
        "and" => Func::And,
        "or" => Func::Or,
        "not" => Func::Not,
        _ => return None,
    })
}

fn text_of(value: Option<&Value>) -> Option<String> {
    value.and_then(Value::as_str).map(String::from)
}

fn dynamic(value: Option<&Value>) -> Option<Dynamic> {
    let Some(value) = value else {
        return Some(Dynamic::Literal(Value::Null));
    };
    match value {
        Value::Array(items) => items
            .iter()
            .map(|i| dynamic(Some(i)))
            .collect::<Option<_>>()
            .map(Dynamic::List),
        Value::Object(object) => {
            if let Some(path) = object.get("@path").and_then(Value::as_str) {
                return Some(Dynamic::Path(path.into()));
            }
            let name = func(object.get("@call")?.as_str()?)?;
            let args = object.get("args")?.as_object()?;
            let args = args
                .iter()
                .map(|(key, arg)| Some((key.clone(), dynamic(Some(arg))?)))
                .collect::<Option<_>>()?;
            Some(Dynamic::Call(name, args))
        }
        scalar => Some(Dynamic::Literal(scalar.clone())),
    }
}

/// A button's reply: None when it has no action, Err when the action is not a reply event.
fn reply_of(action: Option<&Value>) -> Result<Option<Dynamic>, ()> {
    let Some(action) = action else { return Ok(None) };
    let event = action.as_object().filter(|a| a.len() == 1).and_then(|a| a.get("event"));
    let event = event.and_then(Value::as_object).ok_or(())?;
    match (event.get("name").and_then(Value::as_str), event.get("userMessage")) {
        (Some("reply"), Some(message)) => dynamic(Some(message)).map(Some).ok_or(()),
        _ => Err(()),
    }
}

fn checks_of(raw: &Data) -> Option<Vec<Check>> {
    match raw.get("@checks") {
        None => Some(vec![]),
        Some(Value::Array(checks)) => checks
            .iter()
            .map(|check| {
                let check = check.as_object()?;
                Some(Check {
                    condition: dynamic(check.get("condition"))?,
                    message: text_of(check.get("message")).unwrap_or_default(),
                })
            })
            .collect(),
        Some(_) => None,
    }
}

fn component(raw: &Value) -> Option<(String, Component)> {
    let raw = raw.as_object()?;
    let id = text_of(raw.get("id"))?;
    let grow = raw.contains_key("weight");
    let variant = raw.get("variant").and_then(Value::as_str);
    let kind = match raw.get("component")?.as_str()? {
        name @ ("Column" | "Row") => Kind::Stack {
            row: name == "Row",
            children: raw
                .get("children")?
                .as_array()?
                .iter()
                .map(|c| c.as_str().map(String::from))
                .collect::<Option<_>>()?,
            align: text_of(raw.get("align")),
            justify: text_of(raw.get("justify")),
        },
        "Card" => Kind::Card {
            child: text_of(raw.get("child"))?,
        },
        "Divider" => Kind::Divider,
        "Text" => Kind::Text {
            text: dynamic(raw.get("text"))?,
            caption: variant == Some("caption"),
        },
        "Button" => Kind::Button {
            child: text_of(raw.get("child"))?,
            primary: variant == Some("primary"),
            reply: reply_of(raw.get("action")).ok()?,
            checks: checks_of(raw)?,
        },
        "TextField" => Kind::TextField {
            label: dynamic(raw.get("label"))?,
            value: dynamic(raw.get("value"))?,
            placeholder: dynamic(raw.get("placeholder"))?,
            long: variant == Some("longText"),
            checks: checks_of(raw)?,
        },
        "CheckBox" => Kind::CheckBox {
            label: dynamic(raw.get("label"))?,
            value: dynamic(raw.get("value"))?,
            checks: checks_of(raw)?,
        },
        "ChoicePicker" => Kind::ChoicePicker {
            label: dynamic(raw.get("label"))?,
            value: dynamic(raw.get("value"))?,
            many: variant == Some("multipleSelection"),
            chips: raw.get("displayStyle").and_then(Value::as_str) == Some("chips"),
            options: raw
                .get("options")?
                .as_array()?
                .iter()
                .map(|option| {
                    let option = option.as_object()?;
                    Some(Pick {
                        value: text_of(option.get("value"))?,
                        label: dynamic(option.get("label"))?,
                    })
                })
                .collect::<Option<_>>()?,
            checks: checks_of(raw)?,
        },
        _ => return None,
    };
    Some((id, Component { grow, kind }))
}

fn children(kind: &Kind) -> &[String] {
    match kind {
        Kind::Stack { children, .. } => children,
        Kind::Card { child } | Kind::Button { child, .. } => std::slice::from_ref(child),
        _ => &[],
    }
}

/// Every component from "root" down exists and is reached once.
fn is_tree(components: &HashMap<String, Component>) -> bool {
    fn visit<'c>(id: &'c str, components: &'c HashMap<String, Component>, seen: &mut Vec<&'c str>) -> bool {
        let Some(component) = components.get(id) else {
            return false;
        };
        if seen.contains(&id) {
            return false;
        }
        seen.push(id);
        children(&component.kind)
            .iter()
            .all(|child| visit(child, components, seen))
    }
    visit("root", components, &mut vec![])
}

/// The one surface of an item's messages, or None when the desktop cannot draw it.
pub fn surface_of(messages: &[Value]) -> Option<Surface> {
    let [message] = messages else { return None };
    let message = message.as_object()?;
    if !message.keys().all(|k| k == "version" || k == "createSurface") {
        return None;
    }
    let surface = message.get("createSurface")?.as_object()?;
    let data = match surface.get("dataModel") {
        None => Data::new(),
        Some(model) => model.as_object()?.clone(),
    };
    let parts: Vec<(String, Component)> = surface
        .get("components")?
        .as_array()?
        .iter()
        .map(component)
        .collect::<Option<_>>()?;
    let count = parts.len();
    let components: HashMap<String, Component> = parts.into_iter().collect();
    let drawable = Surface { components, data };
    (drawable.components.len() == count && is_tree(&drawable.components) && layout(&drawable, &drawable.data).is_some())
        .then_some(drawable)
}

fn keys_of(path: &str) -> Vec<String> {
    path.split('/')
        .skip(1)
        .filter(|k| !k.is_empty())
        .map(|k| k.replace("~1", "/").replace("~0", "~"))
        .collect()
}

fn value_at(data: &Data, path: &str) -> Value {
    let mut at = Value::Object(data.clone());
    for key in keys_of(path) {
        at = match &at {
            Value::Object(map) => map.get(&key).cloned().unwrap_or(Value::Null),
            Value::Array(list) => key
                .parse::<usize>()
                .ok()
                .and_then(|i| list.get(i).cloned())
                .unwrap_or(Value::Null),
            _ => Value::Null,
        };
    }
    at
}

/// Sets the value at a JSON pointer, making the objects on the way.
pub fn set_at(data: &mut Data, path: &str, value: Value) {
    let mut keys = keys_of(path);
    let Some(last) = keys.pop() else { return };
    let mut at = data;
    for key in keys {
        if !at.get(&key).is_some_and(Value::is_object) {
            at.insert(key.clone(), Value::Object(Data::new()));
        }
        let Some(Value::Object(next)) = at.get_mut(&key) else {
            return;
        };
        at = next;
    }
    at.insert(last, value);
}

fn shown(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Array(items) => items.iter().map(shown).collect::<Vec<_>>().join(", "),
        other => other.to_string(),
    }
}

fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

fn filled(value: &Value) -> bool {
    !matches!(value, Value::Null) && value != "" && !matches!(value, Value::Array(a) if a.is_empty())
}

/// `${/path}` in a formatString, replaced by the value at the path.
fn format(text: &str, data: &Data) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find("${/") {
        let Some(end) = rest[start..].find('}') else { break };
        out.push_str(&rest[..start]);
        out.push_str(&shown(&value_at(data, &rest[start + 2..start + end])));
        rest = &rest[start + end + 1..];
    }
    out + rest
}

fn resolve(value: &Dynamic, data: &Data) -> Value {
    match value {
        Dynamic::Literal(v) => v.clone(),
        Dynamic::Path(path) => value_at(data, path),
        Dynamic::List(items) => Value::Array(items.iter().map(|i| resolve(i, data)).collect()),
        Dynamic::Call(name, args) => {
            let arg = |key: &str| {
                args.iter()
                    .find(|(k, _)| k == key)
                    .map_or(Value::Null, |(_, each)| resolve(each, data))
            };
            let all = match arg("values") {
                Value::Array(all) => all,
                _ => vec![],
            };
            match name {
                Func::FormatString => Value::String(format(&shown(&arg("value")), data)),
                Func::Required => Value::Bool(filled(&arg("value"))),
                Func::And => Value::Bool(all.iter().all(truthy)),
                Func::Or => Value::Bool(all.iter().any(truthy)),
                Func::Not => Value::Bool(!truthy(&arg("value"))),
            }
        }
    }
}

fn failing<'c>(checks: &'c [Check], data: &Data) -> Option<&'c Check> {
    checks.iter().find(|c| !truthy(&resolve(&c.condition, data)))
}

fn unmet(checks: &[Check], data: &Data) -> Option<String> {
    failing(checks, data).map(|c| c.message.clone())
}

/// The value that keeps a condition from being met; of several together, that of the first one that fails.
fn missing<'c>(condition: &'c Dynamic, data: &Data) -> Option<&'c str> {
    match condition {
        Dynamic::Literal(_) => None,
        Dynamic::Path(path) => Some(path),
        Dynamic::Call(_, args) => args.iter().find_map(|(_, arg)| missing(arg, data)),
        Dynamic::List(all) => all
            .iter()
            .filter(|each| !truthy(&resolve(each, data)))
            .find_map(|each| missing(each, data)),
    }
}

fn blocked(checks: &[Check], surface: &Surface, data: &Data) -> Option<Blocked> {
    let check = failing(checks, data)?;
    let path = missing(&check.condition, data);
    let enters = |component: &Component| match &component.kind {
        Kind::TextField { value, .. } | Kind::CheckBox { value, .. } | Kind::ChoicePicker { value, .. } => {
            path.is_some() && path_of(value).as_deref() == path
        }
        _ => false,
    };
    let about = surface.components.iter().find(|(_, component)| enters(component));
    Some(Blocked {
        why: check.message.clone(),
        about: about.map(|(id, _)| id.clone()),
    })
}

fn text(value: &Dynamic, data: &Data) -> String {
    shown(&resolve(value, data))
}

fn path_of(value: &Dynamic) -> Option<String> {
    match value {
        Dynamic::Path(path) => Some(path.clone()),
        _ => None,
    }
}

fn shows_image(node: &Drawn) -> bool {
    match node {
        Drawn::Text { text, .. } => text.contains("!["),
        Drawn::Card { child, .. } => shows_image(child),
        Drawn::Stack { children, .. } => children.iter().any(shows_image),
        _ => false,
    }
}

/// The surface laid out against the data, or None when it shows an image.
pub fn layout(surface: &Surface, data: &Data) -> Option<Drawn> {
    fn draw(id: &str, surface: &Surface, data: &Data) -> Drawn {
        let c = &surface.components[id];
        let id = id.to_string();
        match &c.kind {
            Kind::Stack {
                row,
                children,
                align,
                justify,
            } => Drawn::Stack {
                row: *row,
                grow: c.grow,
                align: align.clone(),
                justify: justify.clone(),
                children: children.iter().map(|child| draw(child, surface, data)).collect(),
            },
            Kind::Card { child } => Drawn::Card {
                grow: c.grow,
                child: Box::new(draw(child, surface, data)),
            },
            Kind::Divider => Drawn::Divider,
            Kind::Text { text: t, caption } => Drawn::Text {
                id,
                grow: c.grow,
                caption: *caption,
                text: text(t, data),
            },
            Kind::Button {
                child,
                primary,
                reply,
                checks,
            } => Drawn::Button(Button {
                id,
                label: match &surface.components[child].kind {
                    Kind::Text { text: t, .. } => text(t, data),
                    _ => String::new(),
                },
                primary: *primary,
                blocked: blocked(checks, surface, data),
                reply: reply.as_ref().map(|r| text(r, data)),
            }),
            Kind::TextField {
                label,
                value,
                placeholder,
                long,
                checks,
            } => Drawn::Field(TextField {
                id,
                grow: c.grow,
                label: text(label, data),
                long: *long,
                value: text(value, data),
                placeholder: text(placeholder, data),
                path: path_of(value),
                error: unmet(checks, data),
            }),
            Kind::CheckBox { label, value, checks } => Drawn::Check {
                id,
                label: text(label, data),
                on: resolve(value, data) == Value::Bool(true),
                path: path_of(value),
                error: unmet(checks, data),
            },
            Kind::ChoicePicker {
                label,
                value,
                many,
                chips,
                options,
                checks,
            } => {
                let picked: Vec<String> = match resolve(value, data) {
                    Value::Array(items) => items.iter().map(shown).collect(),
                    one => vec![shown(&one)],
                };
                Drawn::Choice {
                    id,
                    grow: c.grow,
                    label: text(label, data),
                    many: *many,
                    chips: *chips,
                    path: path_of(value),
                    options: options
                        .iter()
                        .map(|o| Choice {
                            label: text(&o.label, data),
                            value: o.value.clone(),
                            on: picked.contains(&o.value),
                        })
                        .collect(),
                    error: unmet(checks, data),
                }
            }
        }
    }
    let root = draw("root", surface, data);
    (!shows_image(&root)).then_some(root)
}

/// The text fields of a layout, in order.
pub fn fields_of(node: &Drawn) -> Vec<&TextField> {
    match node {
        Drawn::Field(field) => vec![field],
        Drawn::Card { child, .. } => fields_of(child),
        Drawn::Stack { children, .. } => children.iter().flat_map(fields_of).collect(),
        _ => vec![],
    }
}

/// A choice's value once `value` is picked: the one value, or the many with `value` toggled.
pub fn chosen(many: bool, options: &[Choice], value: &str) -> Value {
    let on: Vec<&str> = options.iter().filter(|o| o.on).map(|o| o.value.as_str()).collect();
    let next: Vec<&str> = match (many, on.contains(&value)) {
        (false, _) => vec![value],
        (true, true) => on.into_iter().filter(|v| *v != value).collect(),
        (true, false) => on.into_iter().chain([value]).collect(),
    };
    Value::Array(next.into_iter().map(|v| Value::String(v.into())).collect())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn required(path: &str, message: &str) -> Value {
        json!({"condition": {"@call": "required", "args": {"value": {"@path": path}}}, "message": message})
    }

    /// What the A2UI compiler makes of a form with every component.
    fn every_component() -> Vec<Value> {
        vec![json!({"version": "v1.0", "createSurface": {
            "surfaceId": "attention",
            "dataModel": {"plan": ["b"], "keep": true, "note": ""},
            "components": [
                {"id": "root", "component": "Card", "child": "column"},
                {"id": "column", "component": "Column", "children": ["bold", "small", "plan", "keep", "line", "note", "row"]},
                {"id": "bold", "component": "Text", "text": "**Pick** a plan"},
                {"id": "small", "component": "Text", "text": "Small print", "variant": "caption"},
                {"id": "plan", "component": "ChoicePicker", "options": [{"label": "Plan A", "value": "a"}, {"label": "Plan B", "value": "b"}], "value": {"@path": "/plan"}},
                {"id": "keep", "component": "CheckBox", "label": "Keep the old table", "value": {"@path": "/keep"}},
                {"id": "line", "component": "Divider"},
                {"id": "note", "component": "TextField", "label": "Note", "value": {"@path": "/note"}, "placeholder": "Why", "weight": 1},
                {"id": "row", "component": "Row", "children": ["go", "wait"], "align": "end", "justify": "spaceBetween"},
                {"id": "go-label", "component": "Text", "text": "Go"},
                {"id": "go", "component": "Button", "child": "go-label", "variant": "primary",
                    "action": {"event": {"name": "reply", "userMessage": {"@call": "formatString", "args": {"value": "Plan ${/plan}, keep ${/keep}: ${/note}"}}}},
                    "@checks": [required("/note", "Write a note first")]},
                {"id": "wait-label", "component": "Text", "text": "Wait"},
                {"id": "wait", "component": "Button", "child": "wait-label", "action": {"event": {"name": "reply", "userMessage": "Wait."}}}
            ]
        }})]
    }

    fn column(root: &Drawn) -> &[Drawn] {
        match root {
            Drawn::Card { child, .. } => match child.as_ref() {
                Drawn::Stack { children, .. } => children,
                other => panic!("{other:?}"),
            },
            other => panic!("{other:?}"),
        }
    }

    fn buttons(root: &Drawn) -> &[Drawn] {
        match &column(root)[6] {
            Drawn::Stack {
                children, row: true, ..
            } => children,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn draws_every_component_of_the_set() {
        let surface = surface_of(&every_component()).expect("drawable");
        let root = layout(&surface, &surface.data).unwrap();
        let parts = column(&root);
        assert!(matches!(&parts[0], Drawn::Text { text, caption: false, .. } if text == "**Pick** a plan"));
        assert!(matches!(&parts[1], Drawn::Text { caption: true, .. }));
        match &parts[2] {
            Drawn::Choice {
                many, path, options, ..
            } => {
                assert!(!many);
                assert_eq!(path.as_deref(), Some("/plan"));
                assert_eq!(options.iter().map(|o| o.on).collect::<Vec<_>>(), [false, true]);
            }
            other => panic!("{other:?}"),
        }
        assert!(matches!(&parts[3], Drawn::Check { on: true, .. }));
        assert_eq!(parts[4], Drawn::Divider);
        assert!(
            matches!(&parts[5], Drawn::Field(TextField { grow: true, long: false, placeholder, .. }) if placeholder == "Why")
        );
        assert_eq!(fields_of(&root).len(), 1);
        match buttons(&root) {
            [Drawn::Button(go), Drawn::Button(wait)] => {
                assert_eq!((go.label.as_str(), go.primary), ("Go", true));
                let blocked = Blocked {
                    why: "Write a note first".into(),
                    about: Some("note".into()),
                };
                assert_eq!(go.blocked, Some(blocked));
                assert_eq!((wait.primary, &wait.blocked), (false, &None));
                assert_eq!(wait.reply.as_deref(), Some("Wait."));
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_reply_follows_what_the_person_picked_and_typed() {
        let surface = surface_of(&every_component()).unwrap();
        let mut data = surface.data.clone();
        set_at(&mut data, "/plan", json!(["a"]));
        set_at(&mut data, "/keep", json!(false));
        set_at(&mut data, "/note", json!("after the release"));
        let root = layout(&surface, &data).unwrap();
        match &buttons(&root)[0] {
            Drawn::Button(Button { blocked, reply, .. }) => {
                assert_eq!(*blocked, None);
                assert_eq!(reply.as_deref(), Some("Plan a, keep false: after the release"));
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn choices_toggle_for_many_and_replace_for_one() {
        let options = vec![
            Choice {
                label: "A".into(),
                value: "a".into(),
                on: true,
            },
            Choice {
                label: "B".into(),
                value: "b".into(),
                on: false,
            },
        ];
        assert_eq!(chosen(false, &options, "b"), json!(["b"]));
        assert_eq!(chosen(true, &options, "b"), json!(["a", "b"]));
        assert_eq!(chosen(true, &options, "a"), json!([]));
    }

    #[test]
    fn refuses_what_it_cannot_draw() {
        let mut shared = every_component();
        shared[0]["createSurface"]["components"][1]["children"] = json!(["bold", "bold"]);
        assert_eq!(surface_of(&shared), None);
        let mut image = every_component();
        image[0]["createSurface"]["components"][2]["text"] = json!("![chart](a.png)");
        assert_eq!(surface_of(&image), None);
        let mut unknown = every_component();
        unknown[0]["createSurface"]["components"][6]["component"] = json!("Slider");
        assert_eq!(surface_of(&unknown), None);
        assert_eq!(surface_of(&[every_component(), every_component()].concat()), None);
    }

    #[test]
    fn sets_nested_paths() {
        let mut data = Data::new();
        set_at(&mut data, "/a/b~1c", json!(1));
        assert_eq!(Value::Object(data), json!({"a": {"b/c": 1}}));
    }
}
