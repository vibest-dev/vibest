use serde_json::json;

use super::*;

/// A card with one choice first, and then a question that takes several.
fn asks_two() -> Card {
    let options = json!([{ "value": "yes", "label": "Yes" }, { "value": "no", "label": "No" }]);
    let fields = ["string", "multiselect"].iter().enumerate().map(|(at, kind)| {
        json!({ "key": format!("q{at}"), "type": kind, "title": "Go on?", "options": options, "custom": true })
    });
    let form = json!({ "id": "r", "title": "Questions", "metadata": { "kind": "question" }, "facts": [],
        "fields": fields.collect::<Vec<_>>() });
    Card::new(Ask::Form(serde_json::from_value(form).unwrap()))
}

#[test]
fn each_question_is_answered_with_its_own_choice_or_words() {
    let mut card = asks_two();
    assert_eq!(card.answers(), None);
    card.choose(0);
    // Writing gives the one choice back.
    card.wrote();
    assert_eq!(card.answers(), None);
    card.keep(Some("Later".into()));
    card.at = 1;
    assert_eq!(card.answers(), None, "the one on the page has no answer");
    card.choose(1);
    card.wrote();
    card.keep(Some("Ask Kim".into()));
    let first = |words: &str| ("q0".to_string(), FormValue::String(words.into()));
    let both = FormValue::Strings(vec!["no".into(), "Ask Kim".into()]);
    let second = ("q1".to_string(), both);
    assert_eq!(card.answers(), Some(vec![first("Later"), second.clone()]));
    // A choice that is taken after the words counts, and they stay with their question.
    card.at = 0;
    card.choose(0);
    assert_eq!(card.answers(), Some(vec![first("yes"), second]));
    assert_eq!(card.taken[0].1, "Later");
}

/// agy closes its plan only with words.
#[test]
fn a_question_without_choices_waits_for_words() {
    let field = json!({ "key": "q0", "type": "string", "title": "Plan", "required": true, "custom": true });
    let form = json!({ "id": "r", "title": "Plan", "metadata": { "kind": "question" }, "facts": [],
        "fields": [field] });
    let mut card = Card::new(Ask::Form(serde_json::from_value(form).unwrap()));
    assert!(card.offers.is_empty(), "no press closes it without words");
    assert_eq!(card.filled(0, &card.ask.questions()[0]), None);
    card.taken[0].1 = "Add a test".into();
    let words = FormValue::String("Add a test".into());
    assert_eq!(card.filled(0, &card.ask.questions()[0]), Some(("q0".into(), words)));
}

#[test]
fn an_edit_shows_its_lines_without_a_place() {
    let edit = edited("--- /work/a.md\n+++ /work/a.md\n@@ -1,3 +1,3 @@\n ```\n-a\n+b\n ```");
    assert_eq!(edit.as_deref(), Some("````diff\n ```\n-a\n+b\n ```\n````"));
    assert_eq!(edited("the whole new file"), None);
}

#[test]
fn a_plan_reads_without_the_marks_of_markdown() {
    let plan = "# Wait\n\n1. Change `wait()`.\n2. Change **2**\n   to **2000**.\n\n- Done\n\n```ts\nwait(2)\n```";
    let mut lines = vec![];
    read(&parse(plan), &mut lines);
    assert_eq!(
        lines,
        ["Wait", "1. Change wait().", "2. Change 2 to 2000.", "• Done", "wait(2)"]
    );
}

#[test]
fn the_words_of_every_question_are_kept_in_their_order() {
    let mut card = asks_two();
    assert_eq!(card.unsent(" "), None);
    card.keep(Some("Later".into()));
    card.at = 1;
    assert_eq!(card.unsent("Ask Kim").as_deref(), Some("Later\n\nAsk Kim"));
}
