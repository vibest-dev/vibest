//! What an agent runs with: its model, its effort and how full its context is, as the field of its chat says it, and what
//! can be chosen in their place.

use vibest_api::types::{HarnessModel, SessionContextUsage, SessionModel, SessionModelSwitch, SessionModelSwitchable};

/// A model or an effort to choose.
#[derive(Clone, Debug, PartialEq)]
pub struct Offer {
    pub name: String,
    /// Whose model it is, where the harness has them of several.
    pub provider: Option<String>,
    pub is_now: bool,
    /// What the agent runs with then.
    pub to: SessionModelSwitch,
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

/// What an agent runs with. `models` are those its harness has.
pub fn runs(has: &SessionModel, models: &[HarnessModel]) -> Runs {
    let listed = models.iter().find(|each| is_now(has, each));
    Runs {
        // One that the harness does not list goes by its id.
        model: listed.map(|each| each.name.clone()).or_else(|| has.model.clone()),
        effort: has.effort.as_deref().map(effort_name),
        can_change: has.switchable.is_some() && !(models.is_empty() && has.efforts.is_empty()),
        is_kept: has.switchable == Some(SessionModelSwitchable::Default),
    }
}

/// What can be chosen for an agent whose model and effort can be changed from outside.
pub fn offers(has: &SessionModel, models: &[HarnessModel]) -> Offers {
    let offer = |each: &HarnessModel| Offer {
        name: each.name.clone(),
        provider: each.provider.clone(),
        is_now: is_now(has, each),
        to: SessionModelSwitch {
            provider: each.provider.clone(),
            model: each.model_id.clone(),
            effort: None,
        },
    };
    let mut models: Vec<_> = models.iter().map(offer).collect();
    // The provider in use comes first; some harnesses list dozens of models of others before it.
    models.sort_by_key(|offer| offer.provider != has.provider);
    let efforts = has.efforts.iter().filter_map(|each| {
        Some(Offer {
            name: effort_name(each),
            provider: None,
            is_now: has.effort.as_ref() == Some(each),
            to: SessionModelSwitch {
                provider: has.provider.clone(),
                model: has.model.clone()?,
                effort: Some(each.clone()),
            },
        })
    });
    Offers {
        efforts: efforts.collect(),
        models,
    }
}

fn is_now(has: &SessionModel, each: &HarnessModel) -> bool {
    has.model.as_ref() == Some(&each.model_id) && (each.provider.is_none() || each.provider == has.provider)
}

/// What an agent will run with that is started with this provider and model. Without a model it takes the one that its
/// harness has for that.
pub fn starts(provider: Option<&str>, model: Option<&str>, models: &[HarnessModel]) -> SessionModel {
    let own = models.iter().find(|each| each.default);
    let own = own.map(|each| (each.provider.as_deref(), each.model_id.as_str()));
    let (provider, model) = model.map(|model| (provider, model)).or(own).unzip();
    SessionModel {
        provider: provider.flatten().map(String::from),
        model: model.map(String::from),
        effort: None,
        efforts: vec![],
        switchable: Some(SessionModelSwitchable::Session),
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
pub fn used(context: &SessionContextUsage) -> Option<Used> {
    let context = Some(context).filter(|context| context.window > 0)?;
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

    fn has(more: &Value) -> SessionModel {
        let mut has = json!({
            "provider": null, "model": "opus", "effort": "high", "efforts": ["low", "high", "xhigh"],
            "switchable": "session",
        });
        let more = more.as_object().unwrap().clone();
        has.as_object_mut().unwrap().extend(more);
        serde_json::from_value(has).unwrap()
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
        let has = has(&json!({}));
        let runs = runs(&has, &models());
        assert_eq!(
            (runs.model.as_deref(), runs.effort.as_deref()),
            (Some("Opus 5.6"), Some("High"))
        );
        assert_eq!((runs.can_change, runs.is_kept), (true, false));
        let Offers { models, efforts } = offers(&has, &models());
        assert_eq!((chosen(&models), chosen(&efforts)), (vec!["Opus 5.6"], vec!["High"]));
        let to = |offer: &Offer| serde_json::to_value(&offer.to).unwrap();
        assert_eq!(
            to(&models[1]),
            json!({ "provider": null, "model": "haiku", "effort": null })
        );
        assert_eq!(efforts[2].name, "Extra high");
        assert_eq!(
            to(&efforts[2]),
            json!({ "provider": null, "model": "opus", "effort": "xhigh" })
        );
    }

    #[test]
    fn an_agent_starts_with_the_model_of_its_harness_until_another_is_chosen() {
        let says = |model: Option<&str>, models: &[HarnessModel]| {
            let runs = runs(&starts(None, model, models), models);
            (runs.model, runs.can_change)
        };
        assert_eq!(says(None, &models()), (Some("Opus 5.6".into()), true));
        assert_eq!(says(Some("haiku"), &models()), (Some("Haiku 5.5".into()), true));
        assert_eq!(says(Some("own"), &[]), (Some("own".into()), false));
    }

    #[test]
    fn what_can_only_be_changed_in_the_terminal_is_said_and_not_offered() {
        let fixed = runs(&has(&json!({ "switchable": null })), &models());
        assert_eq!((fixed.model.as_deref(), fixed.can_change), (Some("Opus 5.6"), false));
        assert!(runs(&has(&json!({ "switchable": "default" })), &models()).is_kept);
        let own = has(&json!({ "model": "own" }));
        assert_eq!(runs(&own, &models()).model.as_deref(), Some("own"));
        assert!(chosen(&offers(&own, &models()).models).is_empty());
    }

    #[test]
    fn a_model_is_told_from_one_of_another_provider_and_the_one_in_use_comes_first() {
        let models = json!([
            { "modelId": "glm", "name": "GLM", "default": false, "provider": "one" },
            { "modelId": "glm", "name": "GLM", "default": false, "provider": "two" },
        ]);
        let models: Vec<HarnessModel> = serde_json::from_value(models).unwrap();
        let two = has(&json!({ "provider": "two", "model": "glm" }));
        let offers = offers(&two, &models).models;
        let offers = offers.iter().map(|each| (each.provider.as_deref(), each.is_now));
        assert_eq!(offers.collect::<Vec<_>>(), [(Some("two"), true), (Some("one"), false)]);
    }

    #[test]
    fn the_context_says_how_much_of_it_is_used() {
        let used = |context: Value| used(&serde_json::from_value(context).unwrap()).map(|used| used.words);
        assert_eq!(
            used(json!({ "tokens": 84_300, "window": 200_000 })).as_deref(),
            Some("42% of the context used · 84k of 200k")
        );
        assert_eq!(
            used(json!({ "tokens": 900, "window": 1_000_000 })).as_deref(),
            Some("0% of the context used · 900 of 1M")
        );
        assert_eq!(used(json!({ "tokens": null, "window": 200_000 })), None);
        assert_eq!(thousands(1_250_000), "1.2M");
    }
}
