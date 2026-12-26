//! What an agent runs with: its model, its effort and how full its context is, as the field of its chat says it, and what
//! can be chosen in their place. A change shows at once, also while the agent has not made it yet.

use vibest_api::types::{
    HarnessModel, SessionChat, SessionChatAskedStatus as Status, SessionChatChanges, SessionChatControl as Control,
    SessionChatControlEffort, SessionChatControlEffortType, SessionChatControlModel, SessionChatControlModelType,
};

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

#[derive(Clone, Debug, PartialEq)]
pub struct Runs {
    /// None as long as the agent did not say it.
    pub model: Option<String>,
    pub effort: Option<String>,
    /// Not where it can only be changed in the agent's terminal.
    pub can_change: bool,
    /// The harness keeps a change for the sessions that start later, too.
    pub is_kept: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Offers {
    pub models: Vec<Offer>,
    pub efforts: Vec<Offer>,
}

/// The model, with its provider, and the effort: those that were asked for last, else those the agent has.
struct Now<'a> {
    model: Option<(Option<&'a str>, &'a str)>,
    effort: Option<&'a str>,
}

impl Now<'_> {
    fn is(&self, each: &HarnessModel) -> bool {
        self.model.is_some_and(|(provider, id)| {
            each.model_id == id && (each.provider.is_none() || each.provider.as_deref() == provider)
        })
    }

    /// The name of the model, or its id where the harness does not list it.
    fn name(&self, models: &[HarnessModel]) -> Option<String> {
        let (_, id) = self.model?;
        let listed = models.iter().find(|each| self.is(each));
        Some(listed.map_or(id, |each| &each.name).to_string())
    }

    fn offers(&self, models: &[HarnessModel]) -> Vec<Offer> {
        let offer = |each: &HarnessModel| Offer {
            name: each.name.clone(),
            provider: each.provider.clone(),
            is_now: self.is(each),
            control: Control::Model(SessionChatControlModel {
                model: each.model_id.clone(),
                provider: each.provider.clone(),
                type_: SessionChatControlModelType::Model,
            }),
        };
        let mut offers: Vec<_> = models.iter().map(offer).collect();
        // The provider in use comes first; some harnesses list dozens of models of others before it.
        let own = self.model.and_then(|(provider, _)| provider);
        offers.sort_by_key(|offer| offer.provider.as_deref() != own);
        offers
    }
}

fn now(chat: &SessionChat) -> Now<'_> {
    let asked = || {
        let asked = chat.controls.iter().rev();
        let waiting = asked.filter(|asked| asked.status == Status::Waiting);
        waiting.map(|asked| &asked.control)
    };
    let model = asked().find_map(|control| match control {
        Control::Model(asked) => Some((asked.provider.as_deref(), asked.model.as_str())),
        _ => None,
    });
    let has = chat.model.as_ref();
    let has = has.map(|has| (has.provider.as_deref(), has.model.as_str()));
    let effort = asked().find_map(|control| match control {
        Control::Effort(asked) => Some(asked.effort.as_str()),
        _ => None,
    });
    Now {
        model: model.or(has),
        effort: effort.or(chat.effort.as_deref()),
    }
}

/// What an agent runs with. `models` are those its harness has.
pub fn runs(chat: &SessionChat, models: &[HarnessModel]) -> Runs {
    let now = now(chat);
    Runs {
        model: now.name(models),
        effort: now.effort.map(effort_name),
        can_change: chat.changes.is_some() && !(models.is_empty() && chat.efforts.is_empty()),
        is_kept: chat.changes == Some(SessionChatChanges::Default),
    }
}

/// What an agent would run with that is started with this provider and model, and what can be chosen for it. Without a
/// model it takes the one that its harness has for that.
pub fn starts(provider: Option<&str>, model: Option<&str>, models: &[HarnessModel]) -> (Runs, Offers) {
    let own = models.iter().find(|each| each.default);
    let own = own.map(|each| (each.provider.as_deref(), each.model_id.as_str()));
    let now = Now {
        model: model.map(|model| (provider, model)).or(own),
        effort: None,
    };
    let runs = Runs {
        model: now.name(models),
        effort: None,
        can_change: !models.is_empty(),
        is_kept: false,
    };
    let offers = Offers {
        models: now.offers(models),
        efforts: vec![],
    };
    (runs, offers)
}

/// What can be chosen for an agent whose model and effort can be changed from outside.
pub fn offers(chat: &SessionChat, models: &[HarnessModel]) -> Offers {
    let now = now(chat);
    let efforts = chat.efforts.iter().map(|each| Offer {
        name: effort_name(each),
        provider: None,
        is_now: now.effort == Some(each),
        control: Control::Effort(SessionChatControlEffort {
            effort: each.clone(),
            type_: SessionChatControlEffortType::Effort,
        }),
    });
    Offers {
        models: now.offers(models),
        efforts: efforts.collect(),
    }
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
    let context = chat.context.as_ref().filter(|context| context.window > 0)?;
    let tokens = context.tokens?.clamp(0, context.window);
    let share = tokens as f32 / context.window as f32;
    let (percent, of) = ((share * 100.0).round(), thousands(context.window));
    Some(Used {
        share,
        words: format!("{percent}% of the context used · {} of {of}", thousands(tokens)),
    })
}

/// "840", "84k", "1M", "1.2M".
fn thousands(count: i64) -> String {
    match count {
        ..1000 => count.to_string(),
        1000..1_000_000 => format!("{}k", count / 1000),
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

    fn chosen(offers: &[Offer]) -> Vec<&str> {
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
        assert_eq!((runs.can_change, runs.is_kept), (true, false));
        let offers = offers(&chat(&json!({})), &models());
        assert_eq!(
            (chosen(&offers.models), chosen(&offers.efforts)),
            (vec!["Opus 5.6"], vec!["High"])
        );
        assert_eq!(
            (offers.models.len(), offers.efforts[2].name.as_str()),
            (2, "Extra high")
        );
    }

    #[test]
    fn an_agent_starts_with_the_model_of_its_harness_until_another_is_chosen() {
        let (runs, offers) = starts(None, None, &models());
        assert_eq!((runs.model.as_deref(), runs.can_change), (Some("Opus 5.6"), true));
        assert_eq!(chosen(&offers.models), ["Opus 5.6"]);
        let (runs, offers) = starts(None, Some("haiku"), &models());
        assert_eq!(runs.model.as_deref(), Some("Haiku 5.5"));
        assert_eq!(chosen(&offers.models), ["Haiku 5.5"]);
        let (runs, _) = starts(None, Some("own"), &[]);
        assert_eq!((runs.model.as_deref(), runs.can_change), (Some("own"), false));
    }

    #[test]
    fn what_can_only_be_changed_in_the_terminal_is_said_and_not_offered() {
        let fixed = runs(&chat(&json!({ "changes": null })), &models());
        assert_eq!((fixed.model.as_deref(), fixed.can_change), (Some("Opus 5.6"), false));
        assert!(runs(&chat(&json!({ "changes": "default" })), &models()).is_kept);
        let own = chat(&json!({ "model": { "provider": null, "model": "own" } }));
        assert_eq!(runs(&own, &models()).model.as_deref(), Some("own"));
        assert!(chosen(&offers(&own, &models()).models).is_empty());
    }

    #[test]
    fn a_change_shows_while_the_agent_has_not_made_it_yet_and_no_longer_once_it_failed() {
        let asked = |status: &str| {
            let model = json!({ "type": "model", "provider": null, "model": "haiku" });
            let effort = json!({ "type": "effort", "effort": "low" });
            let controls = [("a", model), ("b", effort)]
                .map(|(id, control)| json!({ "controlId": id, "control": control, "status": status, "text": null }));
            chat(&json!({ "controls": controls }))
        };
        let model = |chat: &SessionChat| runs(chat, &models()).model;
        let waiting = asked("waiting");
        assert_eq!(model(&waiting).as_deref(), Some("Haiku 5.5"));
        assert_eq!(runs(&waiting, &models()).effort.as_deref(), Some("Low"));
        assert_eq!(chosen(&offers(&waiting, &models()).models), ["Haiku 5.5"]);
        assert_eq!(model(&asked("failed")).as_deref(), Some("Opus 5.6"));
    }

    #[test]
    fn a_model_is_told_from_one_of_another_provider_and_the_one_in_use_comes_first() {
        let models = json!([
            { "modelId": "glm", "name": "GLM", "default": false, "provider": "one" },
            { "modelId": "glm", "name": "GLM", "default": false, "provider": "two" },
        ]);
        let models: Vec<HarnessModel> = serde_json::from_value(models).unwrap();
        let two = chat(&json!({ "model": { "provider": "two", "model": "glm" } }));
        let offers = offers(&two, &models).models;
        let offers = offers.iter().map(|each| (each.provider.as_deref(), each.is_now));
        assert_eq!(offers.collect::<Vec<_>>(), [(Some("two"), true), (Some("one"), false)]);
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
