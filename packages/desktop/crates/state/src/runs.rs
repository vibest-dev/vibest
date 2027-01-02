//! What an agent runs with: its model, its effort and how full its context is, as the field of its chat says it, and what
//! can be chosen in their place.

use vibest_api::types::{
    HarnessModel, HarnessSwitchModel, SessionContextUsage, SessionInfo, SessionModel, SessionModelChoice,
};

/// A model or an effort to choose.
#[derive(Clone, Debug, PartialEq)]
pub struct Offer {
    /// With its provider where another one has a model of the same name.
    pub name: String,
    /// Whose model it is, where the harness has them of several.
    pub provider: Option<String>,
    pub is_now: bool,
    /// What the agent runs with then.
    pub to: SessionModelChoice,
}

impl Offer {
    /// What tells it from the others.
    pub fn id(&self) -> String {
        let SessionModelChoice {
            provider_id,
            id,
            variant,
        } = &self.to;
        let parts = [provider_id.as_ref(), Some(id), variant.as_ref()];
        parts.into_iter().flatten().cloned().collect::<Vec<_>>().join("/")
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Runs {
    /// None as long as the agent did not say it.
    pub model: Option<String>,
    pub effort: Option<String>,
    /// Whether an effort choice is offered or shown for this model.
    pub has_efforts: bool,
    /// Not where it can only be changed in the agent's terminal, or when there is only one choice.
    pub can_change: bool,
    /// The harness keeps a change for the sessions that start later, too.
    pub is_kept: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Offers {
    pub models: Vec<Offer>,
    pub efforts: Vec<Offer>,
}

/// The model that a session says its agent runs with; None as long as the agent did not say it.
pub fn in_use(session: &SessionInfo) -> Option<SessionModel> {
    Some(SessionModel {
        id: session.model.clone()?,
        provider_id: session.provider.clone(),
        variant: session.variant.clone(),
    })
}

/// What an agent runs with. `models` are those its harness has, `switches` is what a change from outside changes
/// there, and `allow_efforts` is false on the start page where effort is not picked.
pub fn runs(
    has: Option<&SessionModel>,
    models: &[HarnessModel],
    switches: Option<HarnessSwitchModel>,
    allow_efforts: bool,
) -> Runs {
    let listed = has.and_then(|has| models.iter().find(|each| is_now(has, each)));
    let sole = (has.is_none() && models.len() == 1).then(|| &models[0]);
    let effort = has.and_then(|has| has.variant.as_deref());
    let efforts = if allow_efforts {
        listed.map_or(0, |each| each.variants.len())
    } else {
        0
    };
    let has_efforts = efforts > 0 || (allow_efforts && effort.is_some());
    let has_model_choice = models.len() > 1 || (models.len() == 1 && has.is_some() && listed.is_none());
    let has_effort_choice = efforts > 1
        || (efforts == 1
            && listed
                .and_then(|each| each.variants.first())
                .map(|variant| variant.id.as_str())
                != effort);
    Runs {
        // One that the harness does not list goes by its id; when no model is reported and only one is listed,
        // show that sole model's name as plain text.
        model: listed
            .map(|each| &each.name)
            .or(has.map(|has| &has.id))
            .or(sole.map(|each| &each.name))
            .cloned(),
        effort: effort.map(effort_name),
        has_efforts,
        can_change: switches.is_some() && (has_model_choice || has_effort_choice),
        is_kept: switches == Some(HarnessSwitchModel::Default),
    }
}

/// What can be chosen for an agent whose model and effort can be changed from outside.
pub fn offers(has: Option<&SessionModel>, models: &[HarnessModel]) -> Offers {
    let is_now = |each: &HarnessModel| has.is_some_and(|has| is_now(has, each));
    let to = |each: &HarnessModel, variant| SessionModelChoice {
        provider_id: each.provider.clone(),
        id: each.model_id.clone(),
        variant,
    };
    let now = models.iter().find(|each| is_now(each));
    let efforts = now.into_iter().flat_map(|now| {
        now.variants.iter().map(move |each| Offer {
            name: effort_name(&each.id),
            provider: None,
            is_now: has.and_then(|has| has.variant.as_ref()) == Some(&each.id),
            to: to(now, Some(each.id.clone())),
        })
    });
    let efforts = efforts.collect();
    let is_twice = |name: &str| models.iter().filter(|each| each.name == name).count() > 1;
    let models = models.iter().map(|each| Offer {
        name: match &each.provider {
            Some(provider) if is_twice(&each.name) => format!("{} · {provider}", each.name),
            _ => each.name.clone(),
        },
        provider: each.provider.clone(),
        is_now: is_now(each),
        to: to(each, None),
    });
    let mut models: Vec<_> = models.collect();
    // The provider in use comes first; some harnesses list dozens of models of others before it.
    let provider = has.and_then(|has| has.provider_id.as_ref());
    models.sort_by_key(|offer| offer.provider.as_ref() != provider);
    Offers { models, efforts }
}

fn is_now(has: &SessionModel, each: &HarnessModel) -> bool {
    has.id == each.model_id && (each.provider.is_none() || each.provider == has.provider_id)
}

/// What an agent will run with that is started with this provider and model. Without a model it takes the one that its
/// harness has for that.
pub fn starts(provider: Option<&str>, model: Option<&str>, models: &[HarnessModel]) -> Option<SessionModel> {
    let own = models.iter().find(|each| each.default);
    let own = own.map(|each| (each.provider.as_deref(), each.model_id.as_str()));
    let (provider, model) = model.map(|model| (provider, model)).or(own)?;
    Some(SessionModel {
        id: model.into(),
        provider_id: provider.map(String::from),
        variant: None,
    })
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

/// None for a program that does not say how much there is, or while the shown percentage rounds to zero.
pub fn used(context: &SessionContextUsage) -> Option<Used> {
    let window = Some(&context.window).filter(|window| window.limit > 0 && window.measured > 0)?;
    let tokens = window.measured.clamp(0, window.limit);
    let share = tokens as f32 / window.limit as f32;
    let percent = (share * 100.0).round() as u32;
    if percent == 0 {
        return None;
    }
    let of = thousands(window.limit);
    let mut words = format!("{percent}% of the context used · {} of {of}", thousands(tokens));
    if let Some(turn) = &context.turn {
        let (written, cached) = (finely(turn.written), finely(turn.cached));
        words += &format!("\nLast turn: {written} written, {cached} from cache");
        if let Some(cost) = turn.cost {
            words += &match cost < 0.01 {
                true => "\nCost: <$0.01".to_owned(),
                false => format!("\nCost: ${cost:.2}"),
            };
        }
    }
    Some(Used { share, words })
}

/// As `thousands`, with the tenths of a few thousand: "3.1k".
fn finely(count: i64) -> String {
    match count {
        1000..10_000 if count % 1000 >= 100 => format!("{}.{}k", count / 1000, count % 1000 / 100),
        _ => thousands(count),
    }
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
    use serde_json::json;

    use super::*;

    fn has(provider: Option<&str>, id: &str) -> SessionModel {
        serde_json::from_value(json!({ "providerId": provider, "id": id, "variant": "high" })).unwrap()
    }

    fn models() -> Vec<HarnessModel> {
        let efforts = ["low", "high", "xhigh"].map(|id| json!({ "id": id }));
        let models = json!([
            { "modelId": "opus", "name": "Opus 5.6", "default": true, "variants": efforts },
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
        let has = has(None, "opus");
        let runs = runs(Some(&has), &models(), Some(HarnessSwitchModel::Session), true);
        assert_eq!(
            (runs.model.as_deref(), runs.effort.as_deref()),
            (Some("Opus 5.6"), Some("High"))
        );
        assert_eq!((runs.has_efforts, runs.can_change, runs.is_kept), (true, true, false));
        let Offers { models, efforts } = offers(Some(&has), &models());
        assert_eq!((chosen(&models), chosen(&efforts)), (vec!["Opus 5.6"], vec!["High"]));
        let to = |offer: &Offer| (offer.to.id.clone(), offer.to.variant.clone());
        assert_eq!(to(&models[1]), ("haiku".into(), None));
        assert_eq!(efforts[2].name, "Extra high");
        assert_eq!(to(&efforts[2]), ("opus".into(), Some("xhigh".into())));
    }

    #[test]
    fn an_agent_starts_with_the_model_of_its_harness_until_another_is_chosen() {
        let says = |model: Option<&str>, models: &[HarnessModel]| {
            let has = starts(None, model, models);
            let runs = runs(has.as_ref(), models, Some(HarnessSwitchModel::Session), false);
            (runs.model, runs.has_efforts, runs.can_change)
        };
        assert_eq!(says(None, &models()), (Some("Opus 5.6".into()), false, true));
        assert_eq!(says(Some("haiku"), &models()), (Some("Haiku 5.5".into()), false, true));
        let without_default = &models()[1..];
        assert_eq!(says(None, without_default), (Some("Haiku 5.5".into()), false, false));
        assert_eq!(
            says(Some("haiku"), without_default),
            (Some("Haiku 5.5".into()), false, false)
        );
        assert_eq!(says(Some("own"), &[]), (Some("own".into()), false, false));
        let sole_with_efforts = &models()[..1];
        let start = runs(
            starts(None, None, sole_with_efforts).as_ref(),
            sole_with_efforts,
            Some(HarnessSwitchModel::Session),
            false,
        );
        assert_eq!((start.has_efforts, start.can_change), (false, false));
        let live = runs(
            Some(&has(None, "opus")),
            sole_with_efforts,
            Some(HarnessSwitchModel::Session),
            true,
        );
        assert_eq!((live.has_efforts, live.can_change), (true, true));
    }

    #[test]
    fn sole_listed_model_without_reported_model_is_plain_text_while_unlisted_model_stays_changeable() {
        let sole_plain = &models()[1..];
        let stopped = runs(None, sole_plain, Some(HarnessSwitchModel::Session), true);
        assert_eq!(
            (stopped.model.as_deref(), stopped.has_efforts, stopped.can_change),
            (Some("Haiku 5.5"), false, false)
        );
        let sole_with_efforts = &models()[..1];
        let stopped_with_efforts = runs(None, sole_with_efforts, Some(HarnessSwitchModel::Session), true);
        assert_eq!(
            (
                stopped_with_efforts.model.as_deref(),
                stopped_with_efforts.has_efforts,
                stopped_with_efforts.can_change
            ),
            (Some("Opus 5.6"), false, false)
        );
        // When a model is reported that is not in the single-item list, the choice stays available.
        let unlisted = has(None, "own");
        let changeable = runs(Some(&unlisted), sole_plain, Some(HarnessSwitchModel::Session), true);
        assert_eq!(
            (changeable.model.as_deref(), changeable.can_change),
            (Some("own"), true)
        );
    }

    #[test]
    fn what_can_only_be_changed_in_the_terminal_is_said_and_not_offered() {
        let fixed = runs(Some(&has(None, "opus")), &models(), None, true);
        assert_eq!((fixed.model.as_deref(), fixed.can_change), (Some("Opus 5.6"), false));
        let own = has(None, "own");
        let kept = runs(Some(&own), &models(), Some(HarnessSwitchModel::Default), true);
        assert_eq!((kept.model.as_deref(), kept.is_kept), (Some("own"), true));
        let Offers { models, efforts } = offers(Some(&own), &models());
        assert!(chosen(&models).is_empty() && efforts.is_empty());
    }

    #[test]
    fn a_model_is_told_from_one_of_another_provider_and_the_one_in_use_comes_first() {
        let models = json!([
            { "modelId": "glm", "name": "GLM", "default": false, "provider": "one" },
            { "modelId": "glm", "name": "GLM", "default": false, "provider": "two" },
        ]);
        let models: Vec<HarnessModel> = serde_json::from_value(models).unwrap();
        let offers = offers(Some(&has(Some("two"), "glm")), &models).models;
        let offers = offers.iter().map(|each| (each.id(), each.name.as_str(), each.is_now));
        let two = ("two/glm".to_string(), "GLM · two", true);
        let one = ("one/glm".to_string(), "GLM · one", false);
        assert_eq!(offers.collect::<Vec<_>>(), [two, one]);
    }

    #[test]
    fn the_context_says_how_much_of_it_is_used() {
        let used = |measured: i64, limit: i64| {
            let context = json!({ "window": { "measured": measured, "limit": limit } });
            used(&serde_json::from_value(context).unwrap()).map(|used| used.words)
        };
        let words = used(84_300, 200_000);
        assert_eq!(words.as_deref(), Some("42% of the context used · 84k of 200k"));
        let words = used(5_000, 1_000_000);
        assert_eq!(words.as_deref(), Some("1% of the context used · 5k of 1M"));
        assert_eq!(used(900, 1_000_000), None);
        assert_eq!(used(0, 100_000), None);
        assert_eq!(used(900, 0), None);
        assert_eq!(thousands(1_250_000), "1.2M");
    }

    #[test]
    fn the_last_turn_says_only_what_the_program_says() {
        let words = |turn: serde_json::Value| {
            let context = json!({ "window": { "measured": 84_300, "limit": 200_000 }, "turn": turn });
            used(&serde_json::from_value(context).unwrap()).unwrap().words
        };
        let turn = json!({ "written": 3150, "cached": 88_000 });
        assert_eq!(
            words(turn),
            "42% of the context used · 84k of 200k\nLast turn: 3.1k written, 88k from cache"
        );
        let turn = json!({ "written": 12, "cached": 0, "cost": 0.123 });
        assert_eq!(
            words(turn),
            "42% of the context used · 84k of 200k\nLast turn: 12 written, 0 from cache\nCost: $0.12"
        );
    }
}
