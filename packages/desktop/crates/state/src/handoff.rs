use jiff::{SignedDuration, Timestamp};
use vibest_api::Target;
use vibest_api::types::{
    AutomationActionPrompt, AutomationActionPromptType, AutomationCreateInput, AutomationInfo, AutomationStatus,
    AutomationStoredAction, AutomationTarget, AutomationTargetSend, AutomationTargetSendType, AutomationTrigger,
    AutomationTriggerAt, AutomationTriggerAtType, EntryHarnessSession, EntryLaunchInput, Event,
    EventSessionExecutionFailedDataFailureKind, EventSessionExecutionUnresolvedDataFailureKind, HarnessModel,
    SessionAck, SessionExecutionExecutionId, SessionHandoffInput, UsagePage, UsagePageDataItemAccountType,
    UsagePageDataItemLimitsItemResetAt, UsagePageDataItemLimitsItemStatus,
};

use crate::harness::Harness;
use crate::model::{Session, has_failed, is_busy, local_time, millis, shown_status};

pub enum Handoff {
    Move(Target, EntryLaunchInput),
    Helper(Target, String, SessionHandoffInput),
}

impl Handoff {
    pub fn new(session: &Session, choice: SessionHandoffInput) -> Self {
        let info = &session.session;
        if info.parent_session_id.is_some() || info.remote_parent.is_some() {
            return Self::Helper(
                Target::environment(session.environment_id()),
                session.id().into(),
                choice,
            );
        }
        // A root moves through launch, which also stops the old process under the project lock.
        let to = Target::project(session.environment_id(), &session.session.project_id);
        Self::Move(
            to,
            EntryLaunchInput {
                session_id: Some(session.id().into()),
                harness_session: Some(EntryHarnessSession::Move),
                harness: choice.harness,
                provider: choice.provider,
                model: choice.model,
                runtime: Some("hc".into()),
                focus: Some(false),
                ..EntryLaunchInput::default()
            },
        )
    }
}

pub fn interrupts_turn(session: &Session) -> bool {
    match &session.session.execution {
        Some(turn) => turn.outcome.is_none(),
        None => is_busy(shown_status(session)),
    }
}

pub fn handoff_reply(ack: SessionAck) -> String {
    let notes = ack
        .notes
        .into_iter()
        .flatten()
        .flat_map(|note| std::iter::once(note.message).chain(note.fix));
    ack.message.into_iter().chain(notes).collect::<Vec<_>>().join("\n")
}

/// A message that comes before the service has reset the limit fails again, and nothing sends another one.
const AFTER_RESET: SignedDuration = SignedDuration::from_mins(1);
/// A harness may go on by itself too, as Claude Code does.
const GO_ON: &str = "The usage limit has reset. Go on where you stopped, unless you already did.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct UsageLimit {
    pub execution_id: u64,
    reset_at: Option<Timestamp>,
}

impl UsageLimit {
    pub fn reset_time(self) -> Option<String> {
        self.reset_at.map(local_time)
    }

    fn goes_on_at(self) -> Option<Timestamp> {
        self.reset_at?.checked_add(AFTER_RESET).ok()
    }
}

pub fn usage_limit(session: &Session) -> Option<UsageLimit> {
    let limit = session.limit?;
    let last = session.session.execution.as_ref()?;
    let SessionExecutionExecutionId::Number(id) = last.execution_id else {
        return None;
    };
    (has_failed(session) && limit.execution_id as f64 == id).then_some(limit)
}

/// Whether an agent goes on by itself after its usage limit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AtReset {
    /// When it does; None while that is only offered.
    pub goes_on: Option<String>,
    /// vibestd has not answered what the person chose last.
    pub is_changing: bool,
}

impl AtReset {
    /// None when nothing is planned and the time of the reset is not known, or over.
    pub fn new(session: &Session, planned: Option<&AutomationInfo>, now: i64, is_changing: bool) -> Option<Self> {
        let goes_on = planned.and_then(due).map(local_time);
        if goes_on.is_some() {
            return Some(Self { goes_on, is_changing });
        }
        let until = usage_limit(session)?.goes_on_at()?.as_millisecond();
        if until > now {
            crate::clock::note_change(Some(until));
            Some(Self {
                goes_on: None,
                is_changing,
            })
        } else {
            None
        }
    }
}

fn due(automation: &AutomationInfo) -> Option<Timestamp> {
    let at = millis(automation.next_due_at.as_ref()?);
    Timestamp::from_millisecond(at as i64).ok()
}

/// The automation that has an agent go on after its usage limit.
pub fn planned<'a>(session: &Session, automations: &'a [AutomationInfo]) -> Option<&'a AutomationInfo> {
    automations.iter().find(|automation| {
        let is_to_it = matches!(&automation.target, Some(AutomationTarget::Send(to)) if *to.session_id == session.id());
        let says_so = matches!(&automation.action, AutomationStoredAction::ActionPrompt(say) if *say.prompt == GO_ON);
        automation.status == AutomationStatus::Active && is_to_it && says_so
    })
}

/// What makes it; None when the time of the reset is not known.
pub fn go_on_at_reset(session: &Session) -> Option<AutomationCreateInput> {
    let at = usage_limit(session)?.goes_on_at()?;
    let name = match session.session.title.as_str() {
        "" => session.id(),
        title => title,
    };
    Some(AutomationCreateInput {
        name: format!("Go on at the reset: {name}").try_into().ok()?,
        trigger: AutomationTrigger::At(AutomationTriggerAt {
            at: at.to_string(),
            time_zone: None,
            type_: AutomationTriggerAtType::At,
        }),
        action: AutomationActionPrompt {
            prompt: GO_ON.try_into().ok()?,
            type_: AutomationActionPromptType::Prompt,
        }
        .into(),
        target: Some(AutomationTarget::Send(AutomationTargetSend {
            session_id: session.id().try_into().ok()?,
            type_: AutomationTargetSendType::Send,
        })),
        expires_at: None,
    })
}

pub(crate) fn reported_limit(event: &Event) -> Option<(&str, UsageLimit)> {
    let (id, execution_id, reset) = match event {
        Event::SessionExecutionFailed(e) => {
            let failure = &e.data.failure;
            let EventSessionExecutionFailedDataFailureKind::Limit = failure.kind?;
            (
                e.durable.aggregate_id.as_str(),
                e.data.execution_id,
                failure.reset_at.as_ref().map(millis),
            )
        }
        Event::SessionExecutionUnresolved(e) => {
            let failure = e.data.failure.as_ref()?;
            let EventSessionExecutionUnresolvedDataFailureKind::Limit = failure.kind?;
            (
                e.durable.aggregate_id.as_str(),
                e.data.execution_id,
                failure.reset_at.as_ref().map(millis),
            )
        }
        _ => return None,
    };
    let reset_at = reset
        .filter(|at| at.is_finite())
        .and_then(|at| Timestamp::from_millisecond(at as i64).ok());
    Some((
        id,
        UsageLimit {
            execution_id: execution_id.get(),
            reset_at,
        },
    ))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Destination {
    pub harness: String,
    providers: Vec<String>,
}

impl Destination {
    pub fn checked(harness: &Harness, usage: &UsagePage, now: i64) -> Result<Self, &'static str> {
        if let Some(why) = harness.availability.problem() {
            return Err(why);
        }
        if let Some(retry) = harness.model_retry_at.filter(|retry| *retry > now) {
            crate::clock::note_change(Some(retry));
            return Err("Couldn't load models");
        }
        let mut providers = vec![];
        let mut problem = None;
        let mut earliest_reset: Option<i64> = None;
        for row in usage.data.iter().filter(|row| row.harness == harness.id) {
            if row.error.is_some() {
                problem = Some("Couldn't check account");
            } else if row.account.type_ == UsagePageDataItemAccountType::None {
                problem.get_or_insert("Not signed in");
            } else {
                let mut limited = false;
                let mut row_unblocks: Option<i64> = None;
                let mut unblocks_known = true;
                for limit in &row.limits {
                    // Like packages/plugin/src/limits.ts, a single exhausted monthly bucket doesn't block the account.
                    if limit.status != UsagePageDataItemLimitsItemStatus::Limited
                        || matches!(limit.window.as_str(), "monthly-auto" | "monthly-api")
                    {
                        continue;
                    }
                    match limit.reset_at {
                        UsagePageDataItemLimitsItemResetAt::Number(at) if at <= now as f64 => continue,
                        UsagePageDataItemLimitsItemResetAt::Number(at) if at.is_finite() => {
                            limited = true;
                            let at = at.ceil() as i64;
                            row_unblocks = Some(row_unblocks.map_or(at, |cur| cur.max(at)));
                        }
                        _ => {
                            limited = true;
                            unblocks_known = false;
                        }
                    }
                }
                if limited {
                    problem = Some("Usage limit reached");
                    if unblocks_known && let Some(at) = row_unblocks {
                        earliest_reset = Some(earliest_reset.map_or(at, |cur| cur.min(at)));
                    }
                } else {
                    providers.push(row.provider.clone());
                }
            }
        }
        crate::clock::note_change(earliest_reset);
        if providers.is_empty()
            && let Some(why) = problem
        {
            return Err(why);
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
            model_retry_at: None,
            switch_model: None,
        };
        let destination = Destination::checked(&harness, &usage, 1).unwrap();
        let model = |provider| HarnessModel {
            model_id: "small".into(),
            name: "Small".into(),
            default: false,
            provider: Some(String::from(provider)),
            variants: vec![],
        };
        let choice = destination.choice(Some(&model("a"))).unwrap();
        assert_eq!(json!(choice), json!({"harness":"pi","provider":"a","model":"small"}));
        assert!(destination.choice(Some(&model("b"))).is_none());
        assert!(destination.choice(None).is_none());
        harness.availability = Availability::Missing;
        assert_eq!(Destination::checked(&harness, &usage, 1), Err("Not installed"));
        harness.availability = Availability::Available;
        harness.id = "other".into();
        assert_eq!(Destination::checked(&harness, &usage, 1), Err("Not signed in"));
        harness.id = "unknown".into();
        let unreported = Destination::checked(&harness, &usage, 1).unwrap();
        assert_eq!(json!(unreported.choice(None)), json!({"harness":"unknown"}));
    }

    #[test]
    fn a_bad_account_or_listing_cannot_be_picked_until_it_recovers() {
        let mut usage: UsagePage = serde_json::from_value(json!({"data": [
            {"harness":"pi","provider":"a","account":{"type":"api_key"},"limits":[],"updatedAt":1,"error":"offline"},
            {"harness":"pi","provider":"b","account":{"type":"subscription"},"limits":[
                {"window":"weekly","percent":100,"status":"limited","resetAt":4},
                {"window":"monthly-api","percent":100,"status":"limited","resetAt":null}
            ],"updatedAt":1}
        ],"cursor":{}}))
        .unwrap();
        let harness = Harness {
            id: "pi".into(),
            availability: Availability::Available,
            fix: None,
            model_retry_at: Some(2),
            switch_model: None,
        };
        let checked = |usage: &UsagePage, now| Destination::checked(&harness, usage, now);
        assert_eq!(
            crate::clock::measure(1, || checked(&usage, 1)),
            (Err("Couldn't load models"), Some(2))
        );
        assert_eq!(
            crate::clock::measure(2, || checked(&usage, 2)),
            (Err("Usage limit reached"), Some(4))
        );
        let (recovered, next) = crate::clock::measure(4, || checked(&usage, 4));
        assert_eq!(recovered.unwrap().providers, ["b"]);
        assert_eq!(next, None);
        usage.data.pop();
        assert_eq!(checked(&usage, 4), Err("Couldn't check account"));
    }

    #[test]
    fn reset_offer_notes_its_cutoff_and_disappears_there() {
        let reset_at = Timestamp::from_millisecond(120_000).unwrap();
        let cutoff = reset_at.checked_add(AFTER_RESET).unwrap().as_millisecond();
        let session = Session {
            session: serde_json::from_value(json!({
                "sessionId": "ses_000000000001FixtureFixture",
                "environmentId": "00000000-0000-4000-8000-000000000001",
                "projectId": "prj_000000000001FixtureFixture",
                "parentSessionId": null,
                "title": "Work",
                "agent": "general",
                "harness": "claude",
                "provider": null,
                "model": null,
                "runtime": "hc",
                "directory": "/work",
                "to": [],
                "task": null,
                "execution": { "executionId": 3, "outcome": "failed", "summary": "limit", "endedAt": 1 },
                "terminal": null,
                "state": "open",
                "needs": null,
                "createdAt": 1,
                "activeAt": 1,
            }))
            .unwrap(),
            limit: Some(UsageLimit {
                execution_id: 3,
                reset_at: Some(reset_at),
            }),
            local: true,
            parent: None,
            address: None,
            status: crate::model::AgentStatus::Error,
            branch: String::new(),
            away: false,
            is_starting: false,
        };
        let (offered, next) = crate::clock::measure(cutoff - 1, || AtReset::new(&session, None, cutoff - 1, false));
        assert_eq!(
            offered,
            Some(AtReset {
                goes_on: None,
                is_changing: false
            })
        );
        assert_eq!(next, Some(cutoff));
        assert_eq!(
            crate::clock::measure(cutoff, || AtReset::new(&session, None, cutoff, false)),
            (None, None)
        );
    }
}
