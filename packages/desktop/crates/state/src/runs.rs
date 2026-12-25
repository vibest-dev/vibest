//! What an agent runs with: its model, its effort and how full its context is, as the field of its chat says it, and what
//! can be chosen in their place. A change shows at once, also while the agent has not made it yet.

use vibest_api::types::{
    HarnessModel, SessionChat, SessionChatAskedStatus as Status, SessionChatChanges, SessionChatControl as Control,
    SessionChatControlEffort, SessionChatControlEffortType, SessionChatControlModel, SessionChatControlModelType,
};

use crate::model::millis;

/// A model or an effort to choose.
#[derive(Clone, Debug, PartialEq)]
pub struct Offer {
    pub name: String,
    /// Whose model it is, where the harness has them of several.
    pub provider: Option<String>,
    pub is_now: bool,
    /// What asks for it.
    pub control: Control,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Runs {
    /// None as long as the agent did not say it.
    pub model: Option<String>,
    pub effort: Option<String>,
    /// Nothing where it can only be changed in the agent's terminal.
    pub models: Vec<Offer>,
    pub efforts: Vec<Offer>,
    /// The harness keeps a change for the sessions that start later, too.
    pub is_kept: bool,
}

impl Runs {
    pub fn can_change(&self) -> bool {
        !self.models.is_empty() || !self.efforts.is_empty()
    }
}

/// What an agent runs with. `models` are those its harness has.
pub fn runs(chat: &SessionChat, models: &[HarnessModel]) -> Runs {
    let asked = || {
        let waiting = chat
            .controls
            .iter()
            .rev()
            .filter(|asked| asked.status == Status::Waiting);
        waiting.map(|asked| &asked.control)
    };
    let model = asked().find_map(|control| match control {
        Control::Model(asked) => Some((asked.provider.as_deref(), asked.model.as_str())),
        _ => None,
    });
    let is = chat
        .model
        .as_ref()
        .map(|is| (is.provider.as_deref(), is.model.as_str()));
    let model = model.or(is);
    let effort = asked().find_map(|control| match control {
        Control::Effort(asked) => Some(asked.effort.as_str()),
        _ => None,
    });
    let effort = effort.or(chat.effort.as_deref());
    let is_now = |each: &HarnessModel| {
        model.is_some_and(|(provider, id)| {
            each.model_id == id && (each.provider.is_none() || each.provider.as_deref() == provider)
        })
    };
    let name = model.map(|(_, id)| {
        let listed = models.iter().find(|each| is_now(each));
        listed.map_or(id, |each| &each.name).to_string()
    });
    let mut runs = Runs {
        model: name,
        effort: effort.map(effort_name),
        ..Runs::default()
    };
    let Some(changes) = &chat.changes else { return runs };
    runs.is_kept = *changes == SessionChatChanges::Default;
    let models = models.iter().map(|each| Offer {
        name: each.name.clone(),
        provider: each.provider.clone(),
        is_now: is_now(each),
        control: Control::Model(SessionChatControlModel {
            model: each.model_id.clone(),
            provider: each.provider.clone(),
            type_: SessionChatControlModelType::Model,
        }),
    });
    runs.models = models.collect();
    let efforts = chat.efforts.iter().map(|each| Offer {
        name: effort_name(each),
        provider: None,
        is_now: effort == Some(each),
        control: Control::Effort(SessionChatControlEffort {
            effort: each.clone(),
            type_: SessionChatControlEffortType::Effort,
        }),
    });
    runs.efforts = efforts.collect();
    runs
}

fn effort_name(effort: &str) -> String {
    if effort == "xhigh" {
        return "Extra high".into();
    }
    let mut letters = effort.chars();
    let first = letters.next().map(|first| first.to_uppercase().to_string());
    first.unwrap_or_default() + letters.as_str()
}

/// How much of the context is used.
#[derive(Clone, Debug, PartialEq)]
pub struct Used {
    /// From 0 to 1.
    pub share: f32,
    pub words: String,
}

/// None as long as the agent did not say it.
pub fn used(chat: &SessionChat) -> Option<Used> {
    let context = chat.context.as_ref()?;
    let window = Some(millis(&context.window) as i64).filter(|window| *window > 0)?;
    let tokens = (millis(context.tokens.as_ref()?) as i64).clamp(0, window);
    let share = tokens as f32 / window as f32;
    let (percent, of) = ((share * 100.0).round(), thousands(window));
    Some(Used {
        share,
        words: format!("{percent}% of the context used · {} of {of}", thousands(tokens)),
    })
}

/// "840", "84k", "1M", "1.2M".
fn thousands(count: i64) -> String {
    match count {
        ..1000 => count.to_string(),
        ..1_000_000 => format!("{}k", count / 1000),
        _ if count % 1_000_000 < 100_000 => format!("{}M", count / 1_000_000),
        _ => format!("{}.{}M", count / 1_000_000, count % 1_000_000 / 100_000),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn chat(more: &Value) -> SessionChat {
        let mut chat = json!({
            "model": { "provider": null, "model": "opus" }, "effort": "high", "efforts": ["low", "high", "xhigh"],
            "context": { "tokens": 84_300, "window": 200_000 }, "commands": [], "terminalCommands": [],
            "changes": "session", "controls": [],
        });
        let more = more.as_object().unwrap().clone();
        chat.as_object_mut().unwrap().extend(more);
        serde_json::from_value(chat).unwrap()
    }

    fn models() -> Vec<HarnessModel> {
        let models = json!([
            { "modelId": "opus", "name": "Opus 5.6", "default": true },
            { "modelId": "haiku", "name": "Haiku 5.5", "default": false },
        ]);
        serde_json::from_value(models).unwrap()
    }

    fn now(offers: &[Offer]) -> Vec<&str> {
        let now = offers.iter().filter(|offer| offer.is_now);
        now.map(|offer| offer.name.as_str()).collect()
    }

    #[test]
    fn the_model_has_its_name_and_what_can_be_chosen_is_offered() {
        let runs = runs(&chat(&json!({})), &models());
        assert_eq!(
            (runs.model.as_deref(), runs.effort.as_deref()),
            (Some("Opus 5.6"), Some("High"))
        );
        assert_eq!(
            (now(&runs.models), now(&runs.efforts)),
            (vec!["Opus 5.6"], vec!["High"])
        );
        assert_eq!(
            (runs.models.len(), runs.efforts[2].name.as_str(), runs.is_kept),
            (2, "Extra high", false)
        );
    }

    #[test]
    fn what_can_only_be_changed_in_the_terminal_is_said_and_not_offered() {
        let fixed = runs(&chat(&json!({ "changes": null })), &models());
        assert_eq!((fixed.model.as_deref(), fixed.can_change()), (Some("Opus 5.6"), false));
        assert!(runs(&chat(&json!({ "changes": "default" })), &models()).is_kept);
        let unlisted = runs(
            &chat(&json!({ "model": { "provider": null, "model": "own" } })),
            &models(),
        );
        assert_eq!(
            (unlisted.model.as_deref(), now(&unlisted.models)),
            (Some("own"), vec![])
        );
    }

    #[test]
    fn a_change_shows_while_the_agent_has_not_made_it_yet_and_no_longer_once_it_failed() {
        let asked = |status: &str| {
            let model = json!({ "type": "model", "provider": null, "model": "haiku" });
            let effort = json!({ "type": "effort", "effort": "low" });
            let controls = [("a", model), ("b", effort)]
                .map(|(id, control)| json!({ "controlId": id, "control": control, "status": status, "text": null }));
            runs(&chat(&json!({ "controls": controls })), &models())
        };
        let waiting = asked("waiting");
        assert_eq!(
            (waiting.model.as_deref(), waiting.effort.as_deref()),
            (Some("Haiku 5.5"), Some("Low"))
        );
        assert_eq!(now(&waiting.models), ["Haiku 5.5"]);
        assert_eq!(asked("failed").model.as_deref(), Some("Opus 5.6"));
    }

    #[test]
    fn a_model_is_told_from_one_of_another_provider() {
        let models = json!([
            { "modelId": "glm", "name": "GLM", "default": false, "provider": "one" },
            { "modelId": "glm", "name": "GLM", "default": false, "provider": "two" },
        ]);
        let models: Vec<HarnessModel> = serde_json::from_value(models).unwrap();
        let runs = runs(
            &chat(&json!({ "model": { "provider": "two", "model": "glm" } })),
            &models,
        );
        assert_eq!(
            runs.models.iter().map(|each| each.is_now).collect::<Vec<_>>(),
            [false, true]
        );
    }

    #[test]
    fn the_context_says_how_much_of_it_is_used() {
        let used = |context: Value| used(&chat(&json!({ "context": context }))).map(|used| used.words);
        assert_eq!(
            used(json!({ "tokens": 84_300, "window": 200_000 })).as_deref(),
            Some("42% of the context used · 84k of 200k")
        );
        assert_eq!(
            used(json!({ "tokens": 900, "window": 1_000_000 })).as_deref(),
            Some("0% of the context used · 900 of 1M")
        );
        assert_eq!(used(json!({ "tokens": null, "window": 200_000 })), None);
        assert_eq!(used(Value::Null), None);
        assert_eq!(thousands(1_250_000), "1.2M");
    }
}
