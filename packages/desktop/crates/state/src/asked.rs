//! What an agent asks and waits for: whether it may do something, or a form with questions or a plan. The answers that are
//! chosen with one press are worked out here, and the words in which the page Attention says what is asked.

use std::collections::HashMap;

use vibest_api::manual::{FormValue, FormWhen, FormWhenOp, FormWhenValue};
use vibest_api::types::{
    FormOption, SessionForm, SessionFormField, SessionFormReply, SessionPermission,
    SessionPermissionDecision as Decision, SessionPermissionReply, SessionStepKind as Kind,
};

use crate::file_meta::heading;
use crate::focus::is_asking;
use crate::model::{Session, failure};

/// The kind of a form whose text is a plan to approve.
const PLAN: &str = "plan";

#[derive(Clone, Debug)]
pub enum Ask {
    Permission(SessionPermission),
    Form(SessionForm),
}

/// The answer to one, for vibestd.
#[derive(Clone, Debug)]
pub enum Reply {
    Permission(SessionPermissionReply),
    Form(SessionFormReply),
}

/// An answer that is given with one press.
#[derive(Clone, Debug, PartialEq)]
pub struct Offer {
    pub id: String,
    pub label: String,
    /// The yes that allows the least.
    pub is_narrowest: bool,
    /// The person's words can go with it.
    pub takes_words: bool,
    gives: Gives,
}

#[derive(Clone, Debug, PartialEq)]
enum Gives {
    Decision(Decision),
    /// The value of a field, and the key of the one that the words go into.
    Value {
        field: String,
        words: Option<String>,
    },
}

impl Offer {
    pub fn reply(&self, words: Option<String>) -> Reply {
        match &self.gives {
            Gives::Decision(decision) => Reply::Permission(SessionPermissionReply {
                decision: *decision,
                message: words,
            }),
            Gives::Value { field, words: into } => {
                let words = into.clone().zip(words);
                let values = [(field.clone(), self.id.clone())].into_iter().chain(words);
                fill(values.map(|(field, value)| (field, FormValue::String(value))))
            }
        }
    }
}

/// The answer to a form: a value for each of its fields, by their keys.
pub fn fill(values: impl IntoIterator<Item = (String, FormValue)>) -> Reply {
    let values: HashMap<String, FormValue> = values.into_iter().collect();
    Reply::Form(SessionFormReply { answer: values.into() })
}

impl Ask {
    pub fn id(&self) -> &str {
        match self {
            Self::Permission(asked) => &asked.id,
            Self::Form(form) => &form.id,
        }
    }

    /// The helper inside the agent's program that asks, by its kind.
    pub fn subagent(&self) -> Option<&str> {
        match self {
            Self::Permission(asked) => asked.subagent.as_deref(),
            Self::Form(form) => form.metadata.subagent.as_deref(),
        }
    }

    /// The plan to approve, as Markdown.
    pub fn plan(&self) -> Option<&str> {
        match self {
            Self::Form(form) if form.metadata.kind == PLAN => Some(form.description.as_deref().unwrap_or_default()),
            _ => None,
        }
    }

    /// What is to be filled in, one question after the other; nothing where one press is the answer.
    pub fn questions(&self) -> Vec<Question<'_>> {
        match self {
            Self::Form(form) if self.plan().is_none() => questions(form),
            _ => vec![],
        }
    }

    /// The answers that are given with one press, in their order; none where fields are to be filled in.
    pub fn offers(&self) -> Vec<Offer> {
        let form = match self {
            Self::Permission(asked) => return decisions(asked),
            Self::Form(form) if self.plan().is_some() => form,
            Self::Form(_) => return vec![],
        };
        let Some(choice) = questions(form).into_iter().next() else {
            return vec![];
        };
        let words = form.fields.iter().map(question).find_map(|field| {
            let when = field
                .when
                .iter()
                .find(|when| when.key == choice.key && when.op == FormWhenOp::Eq)?;
            Some((field.key, &when.value))
        });
        let offers = choice.options.iter().map(|option| {
            let words = words.filter(|(_, when)| **when == FormWhenValue::String(option.value.clone()));
            Offer {
                id: option.value.clone(),
                label: option.label.clone(),
                is_narrowest: choice.default == Some(option.value.as_str()),
                takes_words: words.is_some(),
                gives: Gives::Value {
                    field: choice.key.into(),
                    words: words.map(|(key, _)| key.into()),
                },
            }
        });
        offers.collect()
    }
}

fn decisions(asked: &SessionPermission) -> Vec<Offer> {
    let offer = |id: &str, label: &str, decision| Offer {
        id: id.into(),
        label: label.into(),
        is_narrowest: decision == Decision::Once,
        takes_words: decision == Decision::Reject,
        gives: Gives::Decision(decision),
    };
    let always = asked.always.as_deref();
    let always = always.map(|label| offer("always", label, Decision::Always));
    let (once, reject) = (
        offer("once", "Yes", Decision::Once),
        offer("reject", "No", Decision::Reject),
    );
    [Some(once), always, Some(reject)].into_iter().flatten().collect()
}

/// All that an agent asks, the oldest first: their ids go up.
pub fn asks(permissions: Vec<SessionPermission>, forms: Vec<SessionForm>) -> Vec<Ask> {
    let forms = forms.into_iter().map(Ask::Form);
    let mut asks: Vec<Ask> = permissions.into_iter().map(Ask::Permission).chain(forms).collect();
    asks.sort_by(|a, b| a.id().cmp(b.id()));
    asks
}

/// A field of a form, as one question to the person.
#[derive(Clone, Copy, Debug)]
pub struct Question<'a> {
    pub key: &'a str,
    pub header: Option<&'a str>,
    pub words: &'a str,
    pub options: &'a [FormOption],
    /// Several of the options can be chosen.
    pub is_multiple: bool,
    /// The person's own words are an answer too.
    pub takes_words: bool,
    default: Option<&'a str>,
    when: &'a [FormWhen],
}

/// The fields that are always to be filled in, in their order.
fn questions(form: &SessionForm) -> Vec<Question<'_>> {
    let fields = form.fields.iter().map(question);
    fields.filter(|field| field.when.is_empty()).collect()
}

fn question(field: &SessionFormField) -> Question<'_> {
    let (key, title, description, custom) = match field {
        SessionFormField::StringField(field) => (&field.key, &field.title, &field.description, field.custom),
        SessionFormField::MultiselectField(field) => (&field.key, &field.title, &field.description, field.custom),
    };
    let (options, when, default, is_multiple) = match field {
        SessionFormField::StringField(field) => (&field.options, &field.when, field.default.as_deref(), false),
        SessionFormField::MultiselectField(field) => (&field.options, &field.when, None, true),
    };
    let (title, description) = (title.as_deref(), description.as_deref());
    Question {
        key,
        header: title.filter(|_| description.is_some()),
        words: description.or(title).unwrap_or(key),
        options,
        is_multiple,
        takes_words: custom.unwrap_or(options.is_empty()),
        default,
        when,
    }
}

/// What a permission is for; a tool of the program that is of no kind we know has none.
pub fn kind_of(asked: &SessionPermission) -> Kind {
    asked.action.parse().unwrap_or(Kind::Other)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Asked {
    /// It in a line: what is wanted, or the question itself.
    pub line: String,
    /// `line` says who asks, so the agent is not named under it again.
    pub names_agent: bool,
    /// What a yes allows beyond what is shown, in the server's words.
    pub facts: Vec<String>,
    /// The headline over `more` where that says `line` itself.
    pub head: Option<&'static str>,
    /// The reason the program gives for what it wants to do, when what would run does not say it already.
    pub why: Option<String>,
    /// What there is to read about it, as Markdown.
    pub more: Option<String>,
}

/// What a session waits for. `ask` is what vibestd says that it asks: not every harness tells it.
pub fn asked(session: &Session, ask: Option<&Ask>) -> Asked {
    let (mut why, mut head, mut facts, mut names_agent) = (None, None, vec![], false);
    let helper = ask.and_then(Ask::subagent);
    let (line, more) = match ask {
        _ if !is_asking(session) => (
            failure(session).unwrap_or("Stopped with an error").into(),
            String::new(),
        ),
        None => ("Waits for your answer".into(), String::new()),
        Some(Ask::Permission(asked)) => {
            why = reason(asked, &session.session.directory);
            facts.clone_from(&asked.facts);
            names_agent = true;
            let title = &session.session.title;
            let who = helper.map_or_else(
                || title.to_string(),
                |helper| format!("A subagent of {title} ({helper})"),
            );
            (wants(&who, asked), detail(asked))
        }
        Some(ask @ Ask::Form(form)) => {
            why = helper.map(|helper| format!("Asked by its {helper} subagent"));
            facts.clone_from(&form.facts);
            match ask.plan() {
                Some(plan) => {
                    let title = heading(plan);
                    head = title.map(|_| "Plan");
                    let line = title.map_or_else(|| "Plan".into(), |title| format!("Plan: {title}"));
                    (line, plan.into())
                }
                None => asked_in(form),
            }
        }
    };
    let more = Some(more).filter(|more| !more.trim().is_empty());
    Asked {
        line,
        names_agent,
        facts,
        head,
        why,
        more,
    }
}

/// What the agent wants to do, in words. A tool of no kind we know says its name.
fn wants(agent: &str, asked: &SessionPermission) -> String {
    match kind_of(asked) {
        Kind::Command => format!("{agent} wants to run a command"),
        Kind::Edit => format!("{agent} wants to change a file"),
        Kind::Read => format!("{agent} wants to read a file"),
        Kind::Search => format!("{agent} wants to search the files"),
        Kind::Web => format!("{agent} wants to use the web"),
        Kind::Agent => format!("{agent} wants to start a subagent"),
        Kind::Other => format!("{agent} wants to use {}", tool_name(&asked.action)),
    }
}

/// The name of a tool, as the server writes it in the title of a step.
fn tool_name(action: &str) -> String {
    let tool = action.strip_prefix("mcp__").and_then(|tool| tool.split_once("__"));
    tool.map_or_else(
        || action.into(),
        |(server, tool)| format!("{server}: {}", tool.replace('_', " ")),
    )
}

/// The title of the step, unless it only repeats a part of what would run. A path is said from the session's folder on.
fn reason(asked: &SessionPermission, directory: &str) -> Option<String> {
    // That of a tool of no kind we know begins with the tool's name, which `wants` says.
    let name = tool_name(&asked.action);
    let title = match asked.title.split_once(" · ") {
        Some((first, rest)) if first == name => rest,
        None if asked.title == name => return None,
        _ => asked.title.as_str(),
    };
    // A title that was cut short ends in an ellipsis.
    if title.is_empty() || asked.detail.contains(title.trim_end_matches('…')) {
        return None;
    }
    let local = title.strip_prefix(directory).and_then(|path| path.strip_prefix('/'));
    Some(local.unwrap_or(title).into())
}

/// What would run, as a block of code whose fence is longer than any in it.
fn detail(asked: &SessionPermission) -> String {
    let detail = asked.detail.trim_end();
    if detail.is_empty() {
        return String::new();
    }
    let mut fence = String::from("```");
    while detail.contains(&fence) {
        fence.push('`');
    }
    // The content of a new file comes as it is.
    let mut lines = detail.lines();
    let is_patch = ["--- ", "+++ "]
        .iter()
        .all(|mark| lines.next().is_some_and(|line| line.starts_with(mark)));
    let language = if is_patch && kind_of(asked) == Kind::Edit {
        "diff"
    } else {
        ""
    };
    format!("{fence}{language}\n{detail}\n{fence}")
}

/// The first question, and under it its choices and the other questions with theirs.
fn asked_in(form: &SessionForm) -> (String, String) {
    let questions = questions(form);
    let parts = questions.iter().enumerate().flat_map(|(at, question)| {
        let words = (at > 0).then(|| question.words.to_owned());
        let choices = question.options.iter().map(|option| format!("- {}", option.label));
        let choices = choices.collect::<Vec<_>>().join("\n");
        words
            .into_iter()
            .chain(Some(choices).filter(|choices| !choices.is_empty()))
    });
    let more = parts.collect::<Vec<_>>().join("\n\n");
    let first = questions.first().map_or(form.title.as_str(), |question| question.words);
    (first.into(), more)
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn permission(id: &str, always: Value) -> SessionPermission {
        let asked = json!({ "id": id, "action": "command", "title": "Run the tests", "detail": "pnpm test",
            "facts": [], "always": always });
        serde_json::from_value(asked).unwrap()
    }

    fn form(kind: &str, fields: Value) -> SessionForm {
        let form = json!({ "id": "req_2", "title": "Plan", "description": "# Wait", "metadata": { "kind": kind },
            "facts": [], "fields": fields });
        serde_json::from_value(form).unwrap()
    }

    fn sent(offer: &Offer, words: Option<&str>) -> Value {
        match offer.reply(words.map(String::from)) {
            Reply::Permission(reply) => json!(reply),
            Reply::Form(reply) => json!(reply),
        }
    }

    #[test]
    fn a_permission_offers_a_yes_an_always_that_the_program_has_and_a_no_with_words() {
        let labels = |always| {
            let offers = Ask::Permission(permission("req_1", always)).offers();
            offers.iter().map(|offer| offer.label.clone()).collect::<Vec<_>>()
        };
        assert_eq!(labels(json!(null)), ["Yes", "No"]);
        assert_eq!(
            labels(json!("Yes, and allow all tests")),
            ["Yes", "Yes, and allow all tests", "No"]
        );
        let offers = Ask::Permission(permission("req_1", json!(null))).offers();
        assert_eq!((offers[0].is_narrowest, offers[0].takes_words), (true, false));
        assert_eq!((offers[1].is_narrowest, offers[1].takes_words), (false, true));
        assert_eq!(sent(&offers[0], None)["decision"], "once");
        let no = sent(&offers[1], Some("Run one test"));
        assert_eq!(
            (&no["decision"], &no["message"]),
            (&json!("reject"), &json!("Run one test"))
        );
    }

    #[test]
    fn a_plan_offers_its_choices_and_words_go_with_the_one_that_has_a_field_for_them() {
        let choice = json!({ "key": "choice", "type": "string", "required": true, "default": "yes", "options": [
            { "value": "all", "label": "Yes, and accept edits" }, { "value": "yes", "label": "Yes" },
            { "value": "no", "label": "No" },
        ] });
        let message = json!({ "key": "message", "type": "string",
            "when": [{ "key": "choice", "op": "eq", "value": "no" }] });
        let fields = json!([choice, message]);
        let plan = Ask::Form(form("plan", fields.clone()));
        assert_eq!(plan.plan(), Some("# Wait"));
        let offers = plan.offers();
        let kinds = offers
            .iter()
            .map(|offer| (offer.id.as_str(), offer.is_narrowest, offer.takes_words));
        let kinds: Vec<_> = kinds.collect();
        assert_eq!(
            kinds,
            [("all", false, false), ("yes", true, false), ("no", false, true)]
        );
        assert_eq!(sent(&offers[0], None), json!({ "answer": { "choice": "all" } }));
        assert_eq!(
            sent(&offers[2], Some("Less")),
            json!({ "answer": { "choice": "no", "message": "Less" } })
        );
        assert!(
            Ask::Form(form("question", fields)).offers().is_empty(),
            "its fields are filled in"
        );
    }

    #[test]
    fn a_form_asks_field_by_field() {
        let fields = json!([
            { "key": "q0", "type": "string", "title": "Wait", "description": "How long?", "custom": true,
                "options": [{ "value": "Two seconds", "label": "Two seconds" }] },
            { "key": "q1", "type": "multiselect", "title": "Which calls?", "options": [] , "custom": false },
            { "key": "q2", "type": "string", "when": [{ "key": "q0", "op": "eq", "value": "Two seconds" }] },
        ]);
        let form = form("question", fields);
        let asked = questions(&form);
        let asked: Vec<_> = asked
            .iter()
            .map(|each| (each.header, each.words, each.is_multiple, each.takes_words))
            .collect();
        assert_eq!(
            asked,
            [
                (Some("Wait"), "How long?", false, true),
                (None, "Which calls?", true, false)
            ]
        );
    }

    #[test]
    fn permissions_and_forms_stand_in_the_order_they_were_asked() {
        let permissions = ["req_3", "req_1"].map(|id| permission(id, json!(null)));
        let all = asks(permissions.into(), vec![form("plan", json!([]))]);
        assert_eq!(all.iter().map(Ask::id).collect::<Vec<_>>(), ["req_1", "req_2", "req_3"]);
    }
}
