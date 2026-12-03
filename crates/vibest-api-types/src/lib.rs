pub mod generated;

pub use generated::*;
include!(concat!(env!("OUT_DIR"), "/protocol.rs"));

pub type PingResult = DaemonPingResponse;
pub type StoredEvent = EventSubscribeEvent;
pub type StoredEventDurable = EventSubscribeEventDurable;
pub type WatchEvent = WatchSubscribeEvent;
pub type ProjectCloneStep = ProjectCloneEvent;
pub type RemoteOutboxItem = RemoteOutboxEvent;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stored_event_round_trips_json() {
        let raw = r#"{"id":"evt_1","type":"project.added","created":1700000000,"durable":{"aggregateId":"prj_1","seq":1,"version":1},"data":{"directory":"/tmp/repo"}}"#;
        let event: StoredEvent = serde_json::from_str(raw).expect("deserialize StoredEvent");
        assert_eq!(event.id, "evt_1");
        assert_eq!(event.r#type, "project.added");
        assert_eq!(event.created, 1_700_000_000);
        assert_eq!(event.durable.aggregate_id, "prj_1");
        assert_eq!(event.durable.seq, 1);
        assert_eq!(event.durable.version, 1);
        let reencoded = serde_json::to_string(&event).expect("serialize StoredEvent");
        let reparsed: StoredEvent = serde_json::from_str(&reencoded).expect("reparse StoredEvent");
        assert_eq!(reparsed, event);
    }

    #[test]
    fn ping_result_deserializes_server_ping_payload() {
        let raw = r#"{"protocol":20,"version":"0.0.2-dev","pid":1234,"instance":"inst_1","capabilities":{"events":true,"mcp":true}}"#;
        let ping: PingResult = serde_json::from_str(raw).expect("deserialize PingResult");
        assert_eq!(ping.protocol, Some(20.0));
        assert_eq!(ping.version, "0.0.2-dev");
        assert_eq!(ping.pid, Some(1234.0));
        assert_eq!(ping.instance.as_deref(), Some("inst_1"));
        assert_eq!(
            ping.capabilities
                .as_ref()
                .and_then(|caps| caps.get(capabilities::EVENTS))
                .copied(),
            Some(true)
        );
    }

    #[test]
    fn discriminated_unions_round_trip() {
        let action: AutomationAction = serde_json::from_str(
            r#"{"type":"prompt","prompt":"check","to":{"sessionId":"ses_1"}}"#,
        )
        .expect("deserialize AutomationAction");
        assert_eq!(
            action,
            AutomationAction::Prompt {
                prompt: "check".to_string(),
                to: Some(AutomationTarget::AutomationTargetSession(
                    AutomationTargetSession {
                        session_id: "ses_1".to_string(),
                    },
                )),
            }
        );
        let encoded = serde_json::to_value(&action).expect("serialize AutomationAction");
        assert_eq!(encoded["type"], "prompt");

        let status: McpStatus =
            serde_json::from_str(r#"{"status":"connected"}"#).expect("deserialize McpStatus");
        assert_eq!(status, McpStatus::Connected);
        assert_eq!(
            serde_json::to_string(&status).expect("serialize McpStatus"),
            r#"{"status":"connected"}"#
        );

        let watch: WatchEvent = serde_json::from_str(r#"{"_tag":"MachineRemoved","name":"mini"}"#)
            .expect("deserialize WatchEvent");
        assert_eq!(
            watch,
            WatchEvent::MachineRemoved {
                name: "mini".to_string(),
            }
        );
    }

    #[test]
    fn endpoints_metadata_contains_sse_and_json_routes() {
        let by_id = |id: &str| {
            endpoints::ALL
                .iter()
                .find(|ep| ep.id == id)
                .copied()
                .expect("endpoint exists")
        };

        let ping = by_id("daemon.ping");
        assert_eq!(ping.path, "/api/daemon/ping");
        assert_eq!(ping.method, HttpMethod::Get);
        assert!(!ping.sse);

        let events = by_id("event.subscribe");
        assert_eq!(events.path, "/api/event");
        assert_eq!(events.method, HttpMethod::Get);
        assert!(events.sse);

        let watch = by_id("watch.subscribe");
        assert_eq!(watch.path, "/api/watch");
        assert!(watch.sse);

        let clone = by_id("project.clone");
        assert_eq!(clone.path, "/api/project/clone");
        assert_eq!(clone.method, HttpMethod::Post);
        assert!(clone.sse);

        assert_eq!(endpoints::DAEMON_PING, ping);
        assert_eq!(endpoints::EVENT_SUBSCRIBE, events);
    }
}
