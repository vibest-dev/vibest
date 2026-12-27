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
    let root = layout(&surface, &surface.data);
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
    let root = layout(&surface, &data);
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
    let mut unknown = every_component();
    unknown[0]["createSurface"]["components"][6]["component"] = json!("Slider");
    assert_eq!(surface_of(&unknown), None);
    assert_eq!(surface_of(&[every_component(), every_component()].concat()), None);
}

#[test]
fn a_picture_refuses_no_form() {
    let mut form = every_component();
    form[0]["createSurface"]["components"][2]["text"] = json!("![chart](a.png)");
    let surface = surface_of(&form).expect("drawable");
    let root = layout(&surface, &surface.data);
    let Drawn::Stack { children, .. } = &column(&root)[0] else {
        panic!("{root:?}");
    };
    assert!(matches!(&children[..], [Drawn::Text { text, caption: true, .. }] if text == "Picture: chart"));
    assert_eq!(column(&root).len(), 7);
}

#[test]
fn sets_nested_paths() {
    let mut data = Data::new();
    set_at(&mut data, "/a/b~1c", json!(1));
    assert_eq!(Value::Object(data), json!({"a": {"b/c": 1}}));
}
