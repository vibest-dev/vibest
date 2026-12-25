use vibest_api::types::{HarnessModel, SessionHandoffInput, UsagePage, UsagePageDataItemAccountType};

use crate::harness::Harness;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Destination {
    pub harness: String,
    providers: Vec<String>,
}

impl Destination {
    pub fn checked(harness: &Harness, usage: &UsagePage) -> Result<Self, &'static str> {
        if let Some(why) = harness.availability.problem() {
            return Err(why);
        }
        let mut providers = vec![];
        let mut signed_out = false;
        for row in usage
            .data
            .iter()
            .filter(|row| row.harness == harness.id && row.error.is_none())
        {
            if row.account.type_ == UsagePageDataItemAccountType::None {
                signed_out = true;
            } else {
                providers.push(row.provider.clone());
            }
        }
        if signed_out && providers.is_empty() {
            return Err("Not signed in");
        }
        Ok(Self {
            harness: harness.id.clone(),
            providers,
        })
    }

    pub fn choice(&self, model: Option<&HarnessModel>) -> Option<SessionHandoffInput> {
        let provider = model.and_then(|model| model.provider.clone());
        let known = self.providers.is_empty()
            || self
                .providers
                .iter()
                .any(|id| id.is_empty() || Some(id) == provider.as_ref());
        known.then(|| SessionHandoffInput {
            harness: Some(self.harness.clone()),
            provider,
            model: model.map(|model| model.model_id.clone()),
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::harness::Availability;

    #[test]
    fn only_models_of_a_signed_in_provider_can_take_over() {
        let usage = serde_json::from_value(json!({"data": [
            {"harness":"pi","provider":"a","account":{"type":"api_key"},"limits":[],"updatedAt":1},
            {"harness":"pi","provider":"b","account":{"type":"none"},"limits":[],"updatedAt":1},
            {"harness":"other","provider":"","account":{"type":"none"},"limits":[],"updatedAt":1}
        ],"cursor":{}}))
        .unwrap();
        let mut harness = Harness {
            id: "pi".into(),
            availability: Availability::Available,
            fix: None,
        };
        let destination = Destination::checked(&harness, &usage).unwrap();
        let model = |provider| HarnessModel {
            model_id: "small".into(),
            name: "Small".into(),
            default: false,
            provider: Some(String::from(provider)),
        };
        let choice = destination.choice(Some(&model("a"))).unwrap();
        assert_eq!(json!(choice), json!({"harness":"pi","provider":"a","model":"small"}));
        assert!(destination.choice(Some(&model("b"))).is_none());
        assert!(destination.choice(None).is_none());
        harness.availability = Availability::Missing;
        assert_eq!(Destination::checked(&harness, &usage), Err("Not installed"));
        harness.availability = Availability::Available;
        harness.id = "other".into();
        assert_eq!(Destination::checked(&harness, &usage), Err("Not signed in"));
        harness.id = "unknown".into();
        let unreported = Destination::checked(&harness, &usage).unwrap();
        assert_eq!(json!(unreported.choice(None)), json!({"harness":"unknown"}));
    }
}
