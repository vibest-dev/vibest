//! Generates serde types for every schema in packages/protocol/openapi.json with typify, plus the two answers v1 reads
//! that the document declares inline (the event stream item and the session.archive answer), and PROTOCOL from
//! info.version. A schema typify cannot express is replaced by a hand-written type in src/manual.rs (HAND_WRITTEN).

#![allow(
    clippy::disallowed_methods,
    reason = "a build script reads the document and writes the types"
)]

use std::{env, fs, path::Path};

/// Schemas typify 0.11 cannot generate, by typify's type name, and the hand-written type used instead.
const HAND_WRITTEN: &[(&str, &str)] = &[
    ("FormWhen", "crate::manual::FormWhen"),
    ("FormValue", "crate::manual::FormValue"),
];

/// typify 0.11 names the inline schemas inside the members of an anyOf/oneOf after the union, not the member, and
/// reuses the first type of a name it has seen: every event's `data` would be server.connected's. Moving each inline
/// object member into a def of its own (`Event.ServerConnected`, named by its `type` or `_tag`) gives its nested
/// types unique names.
fn hoist_union_members(defs: &mut serde_json::Map<String, serde_json::Value>) {
    let mut work: Vec<String> = defs.keys().cloned().collect();
    while let Some(name) = work.pop() {
        let mut schema = defs[&name].take();
        let mut hoisted = vec![];
        hoist_in(&name, &mut schema, &mut hoisted);
        defs[&name] = schema;
        for (member, body) in hoisted {
            assert!(
                !defs.contains_key(&member),
                "hoisted union member {member} clashes with a schema"
            );
            defs.insert(member.clone(), body);
            work.push(member);
        }
    }
}

/// Effect writes the description of a union or of a reference beside it, in an `allOf` of its own, and says twice that an
/// optional one can be null: typify would make a type of each.
fn plain(schema: &mut serde_json::Value) {
    match schema {
        serde_json::Value::Array(items) => items.iter_mut().for_each(plain),
        serde_json::Value::Object(object) => {
            object.values_mut().for_each(plain);
            if let Some(members) = object.get_mut("anyOf").and_then(|m| m.as_array_mut()) {
                members.dedup();
            }
            let Some(all) = object.get_mut("allOf").and_then(|m| m.as_array_mut()) else {
                return;
            };
            all.retain(|each| each.as_object().is_none_or(|each| each.keys().ne(["description"])));
            match all.as_mut_slice() {
                [] => drop(object.remove("allOf")),
                [only] => *schema = only.take(),
                _ => {}
            }
        }
        _ => {}
    }
}

fn hoist_in(owner: &str, schema: &mut serde_json::Value, hoisted: &mut Vec<(String, serde_json::Value)>) {
    let Some(object) = schema.as_object_mut() else { return };
    for key in ["anyOf", "oneOf"] {
        let Some(members) = object.get_mut(key).and_then(|m| m.as_array_mut()) else {
            continue;
        };
        let objects = members
            .iter()
            .filter(|m| m["type"] == "object" && m.get("properties").is_some())
            .count();
        if objects < 2 {
            continue;
        }
        for (index, member) in members.iter_mut().enumerate() {
            if member["type"] != "object" || member.get("properties").is_none() {
                continue;
            }
            let tag = ["type", "_tag"]
                .iter()
                .find_map(|t| member["properties"][t]["enum"][0].as_str());
            let suffix = match tag {
                Some(tag) => tag
                    .split(['.', '-', '_'])
                    .map(|w| w[..1].to_uppercase() + &w[1..])
                    .collect::<String>(),
                None => format!("Variant{index}"),
            };
            let mut name = format!("{owner}.{suffix}");
            if hoisted.iter().any(|(taken, _)| *taken == name) {
                name = format!("{name}{index}");
            }
            let body = std::mem::replace(member, serde_json::json!({ "$ref": format!("#/$defs/{name}") }));
            hoisted.push((name, body));
        }
    }
    for (key, value) in object.iter_mut() {
        if key == "properties" {
            for (property, schema) in value.as_object_mut().into_iter().flatten() {
                hoist_in(&format!("{owner}.{property}"), schema, hoisted);
            }
        } else if matches!(key.as_str(), "items" | "additionalProperties") {
            hoist_in(owner, value, hoisted);
        }
    }
}

/// The literal properties of each member of a union (`type`, a tool part's `state`), which tell a kind this app knows
/// from a newer one.
fn kinds(union: &serde_json::Value) -> String {
    let members = union["anyOf"].as_array().expect("a union").iter().map(|member| {
        let literals: Vec<(&str, &str)> = member["properties"]
            .as_object()
            .expect("an object member")
            .iter()
            .filter_map(|(name, schema)| match schema["enum"].as_array()?.as_slice() {
                [value] => Some((name.as_str(), value.as_str()?)),
                _ => None,
            })
            .collect();
        format!("&{literals:?}")
    });
    format!("&[{}]", members.collect::<Vec<_>>().join(", "))
}

fn main() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../packages/protocol/openapi.json");
    println!("cargo::rerun-if-changed={}", path.display());
    let cli_pkg_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../packages/cli/package.json");
    println!("cargo::rerun-if-changed={}", cli_pkg_path.display());
    let cli_pkg: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&cli_pkg_path).expect("read packages/cli/package.json"))
            .expect("parse packages/cli/package.json");
    let app_version = cli_pkg["version"].as_str().expect("packages/cli/package.json version");
    let text = fs::read_to_string(&path).expect("read packages/protocol/openapi.json");
    let doc: serde_json::Value =
        serde_json::from_str(&text.replace("\"#/components/schemas/", "\"#/$defs/")).expect("parse openapi.json");

    let mut defs = doc["components"]["schemas"]
        .as_object()
        .expect("components.schemas")
        .clone();
    let inline = |pointer: &str| {
        doc.pointer(pointer)
            .unwrap_or_else(|| panic!("openapi.json has no {pointer}"))
            .clone()
    };
    defs.insert(
        "Event".into(),
        inline("/paths/~1api~1event/get/responses/200/content/text~1event-stream/schema/properties/data/contentSchema"),
    );
    defs.insert(
        "SessionArchiveAnswer".into(),
        inline("/paths/~1api~1session~1{sessionId}~1archive/post/responses/200/content/application~1json/schema"),
    );

    defs.values_mut().for_each(plain);
    // A vibestd that does not keep it leaves it out, and null says that nothing is needed: typify reads both as None.
    defs["SessionInfo"]["properties"]["needs"] = serde_json::json!({ "$ref": "#/$defs/SessionNeeds" });

    let event_kinds = kinds(&defs["Event"]);
    let part_kinds = kinds(&defs["SessionMessagePart"]);
    hoist_union_members(&mut defs);

    let root = serde_json::json!({ "$schema": "http://json-schema.org/draft-07/schema#", "$defs": defs });
    let schema: schemars::schema::RootSchema = serde_json::from_value(root).expect("schemas as JSON Schema");
    let mut settings = typify::TypeSpaceSettings::default();
    for (name, replacement) in HAND_WRITTEN {
        settings.with_replacement(name, replacement, std::iter::empty());
    }
    let mut space = typify::TypeSpace::new(&settings);
    space.add_root_schema(schema).expect("typify: add schemas");
    let file: syn::File = syn::parse2(space.to_stream().expect("typify: generate")).expect("generated code parses");

    let protocol = doc["info"]["version"].as_str().expect("info.version");
    let out = Path::new(&env::var("OUT_DIR").unwrap()).to_path_buf();
    // A newer vibest may answer with fields this app does not know; every union is told apart by its literals.
    let types = prettyplease::unparse(&file).replace("#[serde(deny_unknown_fields)]\n", "");
    assert!(!types.contains("deny_unknown_fields"), "typify writes it another way");
    let needs = "pub needs: ::std::option::Option<SessionNeeds>,";
    assert!(types.contains(needs), "typify writes it another way");
    let types = types.replace(
        needs,
        "pub needs: ::std::option::Option<::std::option::Option<SessionNeeds>>,",
    );
    fs::write(out.join("types.rs"), types).unwrap();
    fs::write(
        out.join("protocol.rs"),
        format!(
            "pub const PROTOCOL: &str = {protocol:?};\n\
             pub const APP_VERSION: &str = {app_version:?};\n\
             pub(crate) const EVENT_KINDS: &[&[(&str, &str)]] = {event_kinds};\n\
             pub(crate) const PART_KINDS: &[&[(&str, &str)]] = {part_kinds};\n"
        ),
    )
    .unwrap();
}
