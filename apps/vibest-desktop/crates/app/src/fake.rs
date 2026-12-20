//! An [`Api`] answered from memory: view and live tests script it, and fixture mode (`--fixture`) plays a state fixture
//! (packages/state/fixtures/*.json) through it with no vibestd.

use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::rc::Rc;

use serde_json::Value;
use vibest_api::types::{AttentionInfo, AutomationInfo, Event, IssueInfo};
use vibest_state::watch::Lists;

use crate::api::{Api, Error, EventSource, Inventory};
use crate::live::ProjectKey;

/// What one `subscribe` answers.
#[derive(Clone, Debug)]
pub enum Stream {
    /// These events, then the stream ends (`open: false`) or stays open.
    Events { events: Vec<Event>, open: bool },
    /// vibestd refuses the call with this tag.
    Refused {
        tag: String,
        message: String,
        action: Option<String>,
    },
}

#[derive(Default)]
pub struct FakeData {
    /// One per `subscribe`; none left means vibest is not running.
    pub streams: VecDeque<Stream>,
    pub inventory: Option<Inventory>,
    pub lists: HashMap<String, Lists>,
    pub issues: HashMap<ProjectKey, Vec<IssueInfo>>,
    pub attention: HashMap<ProjectKey, Vec<AttentionInfo>>,
    /// By environment id.
    pub automations: HashMap<String, Vec<AutomationInfo>>,
    /// Screen text by session id.
    pub screens: HashMap<String, String>,
    /// The last reply's text by session id.
    pub replies: HashMap<String, String>,
    /// A2UI messages by attention id.
    pub uis: HashMap<String, Vec<Value>>,
    /// Every call, as `"lists <environment>"`, `"attention <environment> <project>"` and so on.
    pub calls: Vec<String>,
}

#[derive(Clone, Default)]
pub struct FakeApi(pub Rc<RefCell<FakeData>>);

pub struct FakeEvents {
    events: VecDeque<Event>,
    open: bool,
}

impl EventSource for FakeEvents {
    async fn next(&mut self) -> Option<Result<Event, Error>> {
        match self.events.pop_front() {
            Some(event) => Some(Ok(event)),
            None if self.open => std::future::pending().await,
            None => None,
        }
    }
}

fn not_running() -> Error {
    Error::Connect(std::io::ErrorKind::NotFound.into())
}

impl FakeApi {
    fn call(&self, call: String) {
        self.0.borrow_mut().calls.push(call);
    }

    /// The inventory, lists, issues, attention, automations and screens of a state fixture, and its events on one stream that stays open; a
    /// fixture with no events is a vibestd that is not running.
    pub fn from_state_fixture(fixture: &Value) -> Result<Self, serde_json::Error> {
        let mut data = FakeData::default();
        let mut events = vec![];
        for step in fixture["steps"].as_array().into_iter().flatten() {
            if let Some(inventory) = step.get("inventory") {
                data.inventory = Some(Inventory {
                    local: serde_json::from_value(inventory["environmentId"].clone())?,
                    environments: serde_json::from_value(inventory["data"].clone())?,
                });
            } else if let Some(event) = step.get("event") {
                events.push(serde_json::from_value(event.clone())?);
            } else if let Some(lists) = step.get("lists") {
                let environment_id: String = serde_json::from_value(lists["environmentId"].clone())?;
                data.lists
                    .insert(environment_id, serde_json::from_value(lists.clone())?);
            }
        }
        for (key, into) in [("issues", true), ("attention", false)] {
            for (environment_id, list) in fixture[key].as_object().into_iter().flatten() {
                for item in list.as_array().into_iter().flatten() {
                    let project_id: String = serde_json::from_value(item["projectId"].clone())?;
                    let at = (environment_id.clone(), project_id);
                    if into {
                        data.issues
                            .entry(at)
                            .or_default()
                            .push(serde_json::from_value(item.clone())?);
                    } else {
                        data.attention
                            .entry(at)
                            .or_default()
                            .push(serde_json::from_value(item.clone())?);
                    }
                }
            }
        }
        for (environment_id, list) in fixture["automations"].as_object().into_iter().flatten() {
            data.automations
                .insert(environment_id.clone(), serde_json::from_value(list.clone())?);
        }
        for (session_id, text) in fixture["screens"].as_object().into_iter().flatten() {
            data.screens
                .insert(session_id.clone(), text.as_str().unwrap_or_default().into());
        }
        if !events.is_empty() {
            data.streams.push_back(Stream::Events { events, open: true });
        }
        Ok(Self(Rc::new(RefCell::new(data))))
    }
}

/// The instant the state fixtures are written against: their `expect` reads ages from it.
const FIXTURE_NOW: i64 = 1_800_000_000_000;
const MINUTE: i64 = 60_000;

/// Moves a fixture's times (every `…At` field) so that it reads as written just now: the fixtures' now becomes `now`,
/// and the small ordinals some fixtures use for old times (1, 2, …) become minutes within the last three hours.
pub fn as_of(fixture: &mut Value, now: i64) {
    match fixture {
        Value::Array(items) => items.iter_mut().for_each(|item| as_of(item, now)),
        Value::Object(fields) => {
            for (key, value) in fields {
                match value.as_f64() {
                    Some(at) if key.ends_with("At") => {
                        let at = at as i64;
                        let at = if at < FIXTURE_NOW / 2 {
                            FIXTURE_NOW - 180 * MINUTE + at * MINUTE
                        } else {
                            at
                        };
                        *value = (at - FIXTURE_NOW + now).into();
                    }
                    _ => as_of(value, now),
                }
            }
        }
        _ => {}
    }
}

impl Api for FakeApi {
    type Events = FakeEvents;

    async fn subscribe(&self) -> Result<FakeEvents, Error> {
        self.call("subscribe".into());
        match self.0.borrow_mut().streams.pop_front() {
            Some(Stream::Events { events, open }) => Ok(FakeEvents {
                events: events.into(),
                open,
            }),
            Some(Stream::Refused { tag, message, action }) => Err(Error::Api {
                status: 409,
                tag,
                message,
                action,
            }),
            None => Err(not_running()),
        }
    }

    async fn inventory(&self) -> Result<Inventory, Error> {
        self.call("inventory".into());
        self.0.borrow().inventory.clone().ok_or_else(not_running)
    }

    async fn lists(&self, environment_id: &str, _local: bool) -> Result<Lists, Error> {
        self.call(format!("lists {environment_id}"));
        Ok(self.0.borrow().lists.get(environment_id).cloned().unwrap_or_default())
    }

    async fn issues(&self, environment_id: &str, project_id: &str) -> Result<Vec<IssueInfo>, Error> {
        self.call(format!("issues {environment_id} {project_id}"));
        let key = (environment_id.to_string(), project_id.to_string());
        Ok(self.0.borrow().issues.get(&key).cloned().unwrap_or_default())
    }

    async fn attention(&self, environment_id: &str, project_id: &str) -> Result<Vec<AttentionInfo>, Error> {
        self.call(format!("attention {environment_id} {project_id}"));
        let key = (environment_id.to_string(), project_id.to_string());
        Ok(self.0.borrow().attention.get(&key).cloned().unwrap_or_default())
    }

    async fn automations(&self, environment_id: &str) -> Result<Vec<AutomationInfo>, Error> {
        self.call(format!("automations {environment_id}"));
        Ok(self
            .0
            .borrow()
            .automations
            .get(environment_id)
            .cloned()
            .unwrap_or_default())
    }

    async fn screen(&self, environment_id: &str, session_id: &str) -> Result<String, Error> {
        self.call(format!("screen {environment_id} {session_id}"));
        self.0.borrow().screens.get(session_id).cloned().ok_or_else(not_running)
    }

    async fn last_reply(&self, environment_id: &str, session_id: &str) -> Result<Option<String>, Error> {
        self.call(format!("reply {environment_id} {session_id}"));
        Ok(self.0.borrow().replies.get(session_id).cloned())
    }

    async fn attention_ui(
        &self,
        environment_id: &str,
        _project_id: &str,
        attention_id: &str,
    ) -> Result<Vec<Value>, Error> {
        self.call(format!("ui {environment_id} {attention_id}"));
        self.0.borrow().uis.get(attention_id).cloned().ok_or_else(not_running)
    }

    async fn resolve(
        &self,
        environment_id: &str,
        project_id: &str,
        attention_id: &str,
        message: Option<String>,
    ) -> Result<(), Error> {
        let answer = message.map(|m| format!(" {m}")).unwrap_or_default();
        self.call(format!("resolve {environment_id} {attention_id}{answer}"));
        let key = (environment_id.to_string(), project_id.to_string());
        if let Some(list) = self.0.borrow_mut().attention.get_mut(&key) {
            list.retain(|a| a.attention_id.as_str() != attention_id);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_fixture_reads_as_written_just_now() {
        let now = 1_900_000_000_000;
        let mut fixture = json!({"steps": [{"createdAt": FIXTURE_NOW - 5 * MINUTE, "updatedAt": 2, "resolvedAt": null, "number": 7}]});
        as_of(&mut fixture, now);
        let step = &fixture["steps"][0];
        assert_eq!(step["createdAt"], json!(now - 5 * MINUTE));
        assert_eq!(step["updatedAt"], json!(now - 178 * MINUTE));
        assert_eq!(step["resolvedAt"], json!(null));
        assert_eq!(step["number"], json!(7));
    }
}
