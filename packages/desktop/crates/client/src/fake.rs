//! From apps/vibest-desktop/crates/app/src/fake.rs.
//!
//! A vibestd played from memory, under the real [`Client`]: view and live tests script it, and fixture mode
//! (`--fixture`) plays a state fixture (packages/state/fixtures/*.json) through it.

use std::collections::{HashMap, VecDeque};
use std::convert::Infallible;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use bytes::Bytes;
use http_body::{Body, Frame};
use http_body_util::channel::{Channel, Sender};
use http_body_util::{BodyExt, Full};
use serde_json::{Map, Value, json};
use vibest_api::types::Event;
use vibest_api::{Client, Error, Request, Response, Sending, Transport};

/// How many times something is sent on an open stream before it is read.
const WAITING: usize = 64;

/// What one subscription to the events answers.
#[derive(Clone, Debug)]
pub enum Stream {
    /// These events, then the stream ends (`open: false`) or stays open.
    Events { events: Vec<Value>, open: bool },
    /// vibestd refuses the call with this error.
    Refused(Value),
}

#[derive(Default)]
pub struct FakeData {
    /// One per subscription to all events; none left means vibest is not running.
    pub streams: VecDeque<Stream>,
    /// By method and path, then the call's environment and project where the answer depends on them: `GET
    /// /api/server/ping`, `GET /api/session <environment>`, `POST /api/issue <environment> <project>`; or by method and
    /// path with its query: `GET /api/fs/read?location%5Bfolder%5D=prj_1&path=notes.md`. An answer with a `_tag`
    /// refuses the call, and a text is answered as it is, for a file. One that begins with `data: ` is a stream that stays
    /// open, for `stream` to go on with.
    pub answers: HashMap<String, Value>,
    /// What a call without an answer of its own gets: fixture mode refuses it. In a test it is None, and such a call
    /// fails the test.
    pub otherwise: Option<Value>,
    /// The events that a call brings on the open stream, by the same keys as `answers`. With `answers` in place of an event
    /// the call changes what is answered from then on: `{ "answers": { "GET /api/issue": … } }`.
    pub after: HashMap<String, Vec<Value>>,
    /// The stream that is open now.
    stream: Option<Sender<Bytes>>,
    /// The other streams that are open, by method and path. That of one session has its query too:
    /// `GET /api/event?sessionId=ses_1`. It is open without an answer of its own.
    others: HashMap<String, Sender<Bytes>>,
    /// Every request, in order.
    pub requests: Vec<Request>,
}

#[derive(Clone, Default)]
pub struct FakeVibestd(Arc<Mutex<FakeData>>);

/// The panic of a call without an answer is lost when a task of its own made the call; it leaves the lock poisoned.
impl Drop for FakeVibestd {
    fn drop(&mut self) {
        let unanswered = self.0.is_poisoned() && !std::thread::panicking();
        assert!(!unanswered, "a call had no answer: its own panic names it");
    }
}

/// The method and path of a request, without its query.
fn route(request: &Request) -> String {
    let path = request.path.split('?').next().unwrap_or_default();
    format!("{} {path}", request.method)
}

/// A listing's answer.
pub fn page(rows: &Value) -> Value {
    json!({ "data": rows, "cursor": {} })
}

fn response(status: u16, body: impl Body<Data = Bytes, Error = Infallible> + Send + 'static) -> Response {
    let body = body.map_err(|never| match never {}).boxed_unsync();
    Response { status, body }
}

/// Events as they stand on the stream.
fn written(events: &[Value]) -> Frame<Bytes> {
    let events: String = events.iter().map(|event| format!("data: {event}\n\n")).collect();
    Frame::data(events.into())
}

fn changes_answers(brings: &Value) -> bool {
    brings.get("answers").is_some()
}

fn delayed_event(brings: &Value) -> Option<(u64, Value)> {
    let ms = brings.get("delayMs")?.as_u64()?;
    let event = brings.get("event")?.clone();
    Some((ms, event))
}

fn substitute_request_id(event: &mut Value, request_id: Option<&str>) {
    let Some(req_id) = request_id else {
        return;
    };
    if let Some(data) = event.get_mut("data").and_then(Value::as_object_mut)
        && data.get("requestId").and_then(Value::as_str) == Some("$requestId")
    {
        data.insert("requestId".into(), Value::String(req_id.to_owned()));
    }
}

fn answer(value: &Value) -> Response {
    let status = if value["_tag"].is_string() { 409 } else { 200 };
    let text = value.as_str().map_or_else(|| value.to_string(), String::from);
    response(status, Full::new(Bytes::from(text)))
}

impl FakeData {
    fn emit_event(&mut self, event: &Value) {
        if let Some(stream) = self.stream.as_mut() {
            stream.try_send(written(std::slice::from_ref(event))).ok();
        }
        let id = event["data"]["sessionId"].as_str().unwrap_or_default();
        if let Some(stream) = self.others.get_mut(&format!("GET /api/event?sessionId={id}")) {
            stream.try_send(written(std::slice::from_ref(event))).ok();
        }
    }

    fn send(&mut self, request: Request) -> (Result<Response, Error>, Vec<(u64, Value)>) {
        let route = route(&request);
        let environment = format!(
            "{route} {}",
            request.target.environment_id.as_deref().unwrap_or_default()
        );
        let project = format!(
            "{environment} {}",
            request.target.project_id.as_deref().unwrap_or_default()
        );
        let req_id = request
            .body
            .as_ref()
            .and_then(|body| body.get("requestId"))
            .and_then(Value::as_str)
            .map(str::to_owned);
        self.requests.push(request.clone());
        let asked = format!("{} {}", request.method, request.path);
        let asked_environment = format!(
            "{asked} {}",
            request.target.environment_id.as_deref().unwrap_or_default()
        );
        let is_events = route == "GET /api/event";
        if is_events && asked == route {
            let res = match self.streams.pop_front() {
                Some(Stream::Events { events, open }) => {
                    let (mut stream, body) = Channel::new(WAITING);
                    stream.try_send(written(&events)).ok();
                    self.stream = open.then_some(stream);
                    Ok(response(200, body))
                }
                Some(Stream::Refused(error)) => Ok(answer(&error)),
                None => match self.answers.get(&route) {
                    Some(known) => Ok(answer(known)),
                    None => Err(Error::Connect(std::io::ErrorKind::NotFound.into())),
                },
            };
            return (res, vec![]);
        }
        let calls = [&asked_environment, &asked, &project, &environment, &route];
        let known = calls.iter().find_map(|call| self.answers.get(*call)).cloned();
        let raw_events = self.comes_after(&calls);
        let mut immediate = Vec::new();
        let mut delayed = Vec::new();
        for mut item in raw_events {
            if let Some((ms, mut ev)) = delayed_event(&item) {
                substitute_request_id(&mut ev, req_id.as_deref());
                delayed.push((ms, ev));
            } else {
                substitute_request_id(&mut item, req_id.as_deref());
                immediate.push(item);
            }
        }
        if let Some(stream) = self.stream.as_mut().filter(|_| !immediate.is_empty()) {
            stream.try_send(written(&immediate)).ok();
        }
        for event in &immediate {
            // The stream of its session has it too.
            let id = event["data"]["sessionId"].as_str().unwrap_or_default();
            if let Some(stream) = self.others.get_mut(&format!("GET /api/event?sessionId={id}")) {
                stream.try_send(written(std::slice::from_ref(event))).ok();
            }
        }
        let route = if is_events { asked } else { route };
        // A comment, which nobody hears.
        let quiet = Value::from(": keepalive\n\n");
        let res = match known
            .as_ref()
            .or(is_events.then_some(&quiet))
            .or(self.otherwise.as_ref())
        {
            Some(Value::String(text)) if is_events || text.starts_with("data: ") => {
                let (mut stream, body) = Channel::new(WAITING);
                stream.try_send(Frame::data(text.clone().into())).ok();
                self.others.insert(route, stream);
                Ok(response(200, body))
            }
            Some(known) => Ok(answer(known)),
            None => panic!(
                "the played vibestd has no answer to {} {} for {:?}",
                request.method, request.path, request.target
            ),
        };
        (res, delayed)
    }

    /// Changes the answers as `after` has it for the first of these calls that it knows, and gives its events.
    pub(crate) fn comes_after(&mut self, calls: &[impl AsRef<str>]) -> Vec<Value> {
        let brings = calls.iter().find_map(|call| self.after.get(call.as_ref()));
        let (changes, events) = brings
            .into_iter()
            .flatten()
            .cloned()
            .partition::<Vec<_>, _>(changes_answers);
        for (call, answer) in changes
            .iter()
            .filter_map(|change| change["answers"].as_object())
            .flatten()
        {
            self.answers.insert(call.clone(), answer.clone());
        }
        events
    }
}

impl Transport for FakeVibestd {
    fn send(&self, request: Request) -> Sending<'_> {
        let (sent, delayed) = self.data().send(request);
        if !delayed.is_empty()
            && let Ok(handle) = tokio::runtime::Handle::try_current()
        {
            for (ms, event) in delayed {
                let vibestd = self.clone();
                handle.spawn(async move {
                    tokio::time::sleep(Duration::from_millis(ms)).await;
                    vibestd.data().emit_event(&event);
                });
            }
        }
        Box::pin(std::future::ready(sent))
    }
}

impl FakeVibestd {
    pub fn client(&self) -> Client {
        Client::new(self.clone())
    }

    pub fn data(&self) -> MutexGuard<'_, FakeData> {
        #[expect(
            clippy::unwrap_used,
            reason = "a call without an answer left it poisoned: that is the fault to show"
        )]
        self.0.lock().unwrap()
    }

    /// Sends one more thing on the open stream of a method and path.
    pub fn stream(&self, of: &str, value: &Value) {
        if let Some(stream) = self.data().others.get_mut(of) {
            stream.try_send(written(std::slice::from_ref(value))).ok();
        }
    }

    /// These events come now, on the stream that is open.
    pub fn say(&self, events: &[Value]) {
        if let Some(stream) = &mut self.data().stream {
            stream.try_send(written(events)).ok();
        }
    }

    /// The stream that is open ends.
    pub fn hang_up(&self) {
        self.data().stream = None;
    }

    /// The requests of one method and path, such as `GET /api/issue`.
    pub fn asked(&self, of: &str) -> Vec<Request> {
        self.data()
            .requests
            .iter()
            .filter(|r| route(r) == of)
            .cloned()
            .collect()
    }

    /// A state fixture's inventory, lists, issues and attention, any `answers` it adds, and its events on one stream that
    /// stays open; a fixture with no events is a vibestd that is not running. An event of its `after` that the client
    /// cannot read is a panic: it would end the stream without a word.
    pub fn from_state_fixture(fixture: &Value) -> Self {
        let none = page(&json!([]));
        let mut answers: HashMap<String, Value> = HashMap::from([
            ("GET /api/server/ping".into(), json!({ "version": "fixture" })),
            ("GET /api/device".into(), none.clone()),
            ("GET /api/issue".into(), none.clone()),
            ("GET /api/attention".into(), none.clone()),
            ("GET /api/automation".into(), none.clone()),
            ("POST /api/attention/resolve".into(), none.clone()),
        ]);
        let mut events = vec![];
        for step in fixture["steps"].as_array().into_iter().flatten() {
            if let Some(event) = step.get("event") {
                events.push(event.clone());
            } else if let Some(inventory) = step.get("inventory") {
                let mut environments = page(&inventory["data"]);
                environments["environmentId"] = inventory["environmentId"].clone();
                environments["guests"] = json!([]);
                answers.insert("GET /api/environment".into(), environments);
            } else if let Some(lists) = step.get("lists") {
                let environment_id = text(&lists["environmentId"]);
                for (path, rows) in [
                    ("project", "projects"),
                    ("session", "sessions"),
                    ("harness", "harnesses"),
                ] {
                    answers.insert(format!("GET /api/{path} {environment_id}"), page(&lists[rows]));
                }
                let statuses: Map<String, Value> = lists["statuses"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|status| (text(&status["sessionId"]).to_string(), status.clone()))
                    .collect();
                answers.insert(format!("GET /api/session/status {environment_id}"), statuses.into());
                if lists["localKind"].is_string() {
                    let ping = json!({ "version": "fixture", "kind": lists["localKind"] });
                    answers.insert("GET /api/server/ping".into(), ping);
                }
            }
        }
        for (path, rows) in [("issue", "issues"), ("attention", "attention")] {
            for (environment_id, rows) in fixture[rows].as_object().into_iter().flatten() {
                answers.insert(format!("GET /api/{path} {environment_id}"), page(rows));
            }
        }
        for (key, value) in fixture["answers"].as_object().into_iter().flatten() {
            answers.insert(key.clone(), value.clone());
        }
        let after = fixture["after"].as_object().into_iter().flatten();
        let after = after.map(|(call, events)| {
            let events = events.as_array().cloned().unwrap_or_default();
            for item in events.iter().filter(|event| !changes_answers(event)) {
                let event = match delayed_event(item) {
                    Some((_, ev)) => ev,
                    None => item.clone(),
                };
                if let Err(why) = serde_json::from_value::<Event>(event.clone()) {
                    panic!("what comes after {call} is no event: {why}: {event}");
                }
            }
            (call.clone(), events)
        });
        let streams = match events.is_empty() {
            true => VecDeque::new(),
            false => VecDeque::from([Stream::Events { events, open: true }]),
        };
        Self(Arc::new(Mutex::new(FakeData {
            streams,
            answers,
            after: after.collect(),
            ..FakeData::default()
        })))
    }
}

fn text(id: &Value) -> &str {
    id.as_str().unwrap_or_default()
}

/// The instant the state fixtures are written against: their `expect` reads ages from it.
const FIXTURE_NOW: i64 = 1_800_000_000_000;
const MINUTE: i64 = 60_000;

/// Moves a fixture's times (every `…At` field, and the `time` of a message) so that it reads as written just now: the
/// fixtures' now becomes `now`, and the small ordinals some fixtures use for old times (1, 2, …) become minutes within
/// the last three hours.
pub fn as_of(fixture: &mut Value, now: i64) {
    match fixture {
        Value::Array(items) => items.iter_mut().for_each(|item| as_of(item, now)),
        Value::Object(fields) => {
            for (key, value) in fields {
                match value.as_f64() {
                    Some(at) if key.ends_with("At") || key == "time" => {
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

#[cfg(test)]
mod tests {
    use vibest_api::Target;

    use super::*;

    #[tokio::test]
    #[should_panic(expected = "no answer to GET /api/harness for Target { environment_id: Some(\"mini\")")]
    async fn a_call_without_an_answer_fails_the_test_and_names_itself() {
        let mini = Target::environment("mini");
        drop(FakeVibestd::default().client().harness_list(&mini).await);
    }

    #[tokio::test]
    #[should_panic(expected = "a call had no answer")]
    async fn a_call_without_an_answer_fails_the_test_from_a_task_of_its_own_too() {
        let vibestd = FakeVibestd::default();
        let client = vibestd.client();
        drop(tokio::spawn(async move { client.harness_list(&Target::default()).await }).await);
    }

    fn connected(stream: &str) -> Value {
        json!({
            "type": "server.connected", "data": { "stream": stream }, "createdAt": 1,
            "eventId": "evt_000000000001FixtureFixture",
            "environmentId": "00000000-0000-4000-8000-000000000001",
        })
    }

    #[test]
    #[should_panic(expected = "what comes after GET /api/harness is no event")]
    fn an_event_that_the_client_cannot_read_is_refused() {
        let mut event = connected("second");
        event["eventId"] = "evt_0000000000001FixtureFixture".into();
        FakeVibestd::from_state_fixture(&json!({ "after": { "GET /api/harness": [event] } }));
    }

    #[tokio::test]
    async fn what_a_call_changes_comes_on_the_open_stream() {
        let vibestd = FakeVibestd::from_state_fixture(&json!({
            "steps": [{ "event": connected("first") }],
            "answers": { "GET /api/harness": page(&json!([])) },
            "after": { "GET /api/harness": [connected("second")] },
        }));
        let client = vibestd.client();
        let mut events = client.event_subscribe().await.unwrap();
        assert_eq!(json!(events.next().await.unwrap().unwrap())["data"]["stream"], "first");
        client.harness_list(&Target::default()).await.unwrap();
        assert_eq!(json!(events.next().await.unwrap().unwrap())["data"]["stream"], "second");
    }

    #[tokio::test]
    async fn a_handoff_checks_accounts_and_models_and_sends_the_choice_on_the_sessions_machine() {
        let target = Target::environment("00000000-0000-4000-8000-000000000001");
        let session = "ses_000000000001FixtureFixture";
        let path = format!("POST /api/session/{session}/handoff");
        let vibestd = FakeVibestd::from_state_fixture(&json!({ "answers": {
            "GET /api/experimental/usage": page(&json!([])),
            "GET /api/harness/pi/model": page(&json!([])),
            &path: { "_tag": "HandoffRefused", "message": "a handoff is in progress" }
        }}));
        let client = vibestd.client();
        client.usage_list(&target).await.unwrap();
        client.harness_models(&target, "pi", None).await.unwrap();
        let choice = json!({ "harness": "pi", "provider": "demo", "model": "test" });
        let input = serde_json::from_value(choice.clone()).unwrap();
        let error = client.session_handoff(&target, session, &input).await.unwrap_err();
        assert_eq!(error.message(), "a handoff is in progress");
        assert!(vibestd.data().requests.iter().all(|request| request.target == target));
        assert_eq!(vibestd.asked(&path)[0].body, Some(choice));
    }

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

    #[tokio::test]
    async fn an_event_stream_answer_refuses_when_no_stream_is_queued() {
        let vibestd = FakeVibestd::from_state_fixture(&json!({
            "answers": {
                "GET /api/event": {
                    "_tag": "ProtocolRejected",
                    "protocol": 76,
                    "callerProtocol": "75",
                    "message": "too old",
                }
            }
        }));
        let error = vibestd.client().event_subscribe().await.err().expect("refused");
        assert!(matches!(
            &error,
            Error::Api {
                tag,
                protocol_older: Some(vibest_api::ProtocolOlder::Client),
                ..
            } if tag == "ProtocolRejected"
        ));
    }

    #[tokio::test]
    async fn after_answers_takes_effect_on_the_next_call_to_the_same_route() {
        let vibestd = FakeVibestd::from_state_fixture(&json!({
            "answers": {
                "GET /api/harness": { "_tag": "Busy", "message": "try again" }
            },
            "after": {
                "GET /api/harness": [{
                    "answers": { "GET /api/harness": page(&json!([])) }
                }]
            }
        }));
        let client = vibestd.client();
        let first = client.harness_list(&Target::default()).await.unwrap_err();
        assert_eq!(first.message(), "try again");
        let second = client.harness_list(&Target::default()).await.unwrap();
        assert!(second.data.is_empty());
    }
}
