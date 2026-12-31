//! Strict per-send turn tracking for live HTML page comments across all Vibest harnesses (pull and typed),
//! both on-screen and off-screen.
//!
//! A check ("Answered") is shown ONLY when the exact execution that claimed *this* message finishes with
//! `SessionExecutionCompleted` (or is found idle-completed in the session transcript after reconnect/lag).
//! Prior busy turns, failed/interrupted/unresolved turns, dropped inbox items, and unconfirmed sessions never
//! advance to `Answered`.

use std::collections::{HashMap, VecDeque};

use vibest_api::types::{SessionIdleOutcome, SessionInboxItem, VibestUiMessage};

use crate::chat::ended;
use crate::identity::RowId;

/// Maximum recent execution outcomes / delivered pairs remembered per session to cover event ordering differences
/// between pull (`InboxDelivered` -> `ExecutionCompleted`) and typed (`ExecutionCompleted` -> `InboxDelivered`) harnesses.
const RECENT: usize = 32;

/// Lifecycle of one page-comments send tracked by its idempotency `request_id`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TurnStage {
    /// Registered before `POST /api/session/:id/send`; waiting for HTTP response and/or `session.inbox.enqueued`.
    Sending,
    /// HTTP 200 returned without `session.inbox.enqueued` yet; waiting briefly for SSE confirmation.
    Confirming { http_ok_at_ms: i64 },
    /// Enqueued in vibestd's inbox; waiting for an execution turn to claim this message.
    Waiting { message_id: i64 },
    /// Claimed by `execution_id`; waiting for `execution_id` to end.
    Working { message_id: i64, execution_id: i64 },
    /// The exact turn `execution_id` that claimed `message_id` completed normally.
    Answered { message_id: i64, execution_id: i64 },
    /// Could not confirm turn tracking for this session (e.g. older server or unsupported harness): fall back to
    /// `"Sent to <agent>"` without showing a check.
    Unconfirmed,
    /// HTTP failed, inbox message failed/dropped/cancelled, or its turn failed/interrupted/unresolved: never show a check.
    Cancelled,
}

#[derive(Clone, Debug)]
struct TrackedSend {
    pane: RowId,
    stage: TurnStage,
}

/// Tracks outgoing live-page comment messages by `request_id` across SSE events and reconnects.
#[derive(Default)]
pub struct TurnTracker {
    sends: HashMap<String, TrackedSend>,
    /// Recently ended executions per session: `(execution_id, completed)`.
    ended: HashMap<RowId, VecDeque<(i64, bool)>>,
    /// Recently delivered inbox messages per session: `(message_id, execution_id)`.
    delivered: HashMap<RowId, VecDeque<(i64, i64)>>,
    version: u64,
}

impl TurnTracker {
    /// Monotonically bumped whenever any tracked send changes stage.
    pub fn version(&self) -> u64 {
        self.version
    }

    /// Current stage of the tracked send for `request_id`.
    pub fn stage(&self, request_id: &str) -> Option<TurnStage> {
        self.sends.get(request_id).map(|send| send.stage)
    }

    /// Registers a new page-comments send before dispatching `POST /api/session/:id/send`.
    pub fn begin(&mut self, request_id: String, pane: RowId) {
        self.sends.insert(
            request_id,
            TrackedSend {
                pane,
                stage: TurnStage::Sending,
            },
        );
        self.version += 1;
    }

    /// Removes a finished send once the UI no longer needs it.
    pub fn forget(&mut self, request_id: &str) {
        if self.sends.remove(request_id).is_some() {
            self.version += 1;
        }
    }

    /// Records the HTTP result of `POST /api/session/:id/send`.
    pub fn on_http_finished(&mut self, request_id: &str, ok: bool, now_ms: i64) {
        let Some(send) = self.sends.get_mut(request_id) else {
            return;
        };
        if send.stage != TurnStage::Sending {
            return;
        }
        send.stage = if ok {
            TurnStage::Confirming { http_ok_at_ms: now_ms }
        } else {
            TurnStage::Cancelled
        };
        self.version += 1;
    }

    /// Records `session.inbox.enqueued` with `request_id` and `message_id`.
    pub fn on_queued(&mut self, pane: &RowId, request_id: &str, message_id: i64) {
        let Some(send) = self.sends.get_mut(request_id) else {
            return;
        };
        if send.pane != *pane || !matches!(send.stage, TurnStage::Sending | TurnStage::Confirming { .. }) {
            return;
        }
        let next = match find_delivered(&self.delivered, pane, message_id) {
            Some(execution_id) => stage_for_delivered(&self.ended, pane, message_id, execution_id),
            None => TurnStage::Waiting { message_id },
        };
        send.stage = next;
        self.version += 1;
    }

    /// Records `session.inbox.delivered` (`message_id`, `recipient_execution_id`).
    pub fn on_delivered(&mut self, pane: &RowId, message_id: i64, execution_id: i64) {
        push_recent(&mut self.delivered, pane, (message_id, execution_id));
        let mut changed = false;
        for send in self.sends.values_mut() {
            if send.pane != *pane {
                continue;
            }
            if matches!(send.stage, TurnStage::Waiting { message_id: mid } if mid == message_id) {
                send.stage = stage_for_delivered(&self.ended, pane, message_id, execution_id);
                changed = true;
            }
        }
        if changed {
            self.version += 1;
        }
    }

    /// Records `session.inbox.failed` or `session.inbox.dropped` for `message_id`.
    pub fn on_inbox_ended(&mut self, pane: &RowId, message_id: i64) {
        let mut changed = false;
        for send in self.sends.values_mut() {
            if send.pane == *pane && matches!(send.stage, TurnStage::Waiting { message_id: mid } if mid == message_id) {
                send.stage = TurnStage::Cancelled;
                changed = true;
            }
        }
        if changed {
            self.version += 1;
        }
    }

    /// Records `session.execution.{completed,failed,interrupted,unresolved}`.
    ///
    /// Only sends already delivered to `execution_id` advance here; sends still `Waiting` (e.g. when the agent was
    /// busy with an earlier turn) remain untouched.
    pub fn on_execution_ended(&mut self, pane: &RowId, execution_id: i64, completed: bool) {
        push_recent(&mut self.ended, pane, (execution_id, completed));
        let mut changed = false;
        for send in self.sends.values_mut() {
            if send.pane != *pane {
                continue;
            }
            if let TurnStage::Working {
                message_id,
                execution_id: eid,
            } = send.stage
                && eid == execution_id
            {
                send.stage = if completed {
                    TurnStage::Answered {
                        message_id,
                        execution_id,
                    }
                } else {
                    TurnStage::Cancelled
                };
                changed = true;
            }
        }
        if changed {
            self.version += 1;
        }
    }

    /// Moves `request_id` from `Confirming` to `Unconfirmed` once its confirmation grace timer elapses.
    pub fn expire_confirming_request(&mut self, request_id: &str) -> bool {
        let Some(send) = self.sends.get_mut(request_id) else {
            return false;
        };
        if !matches!(send.stage, TurnStage::Confirming { .. }) {
            return false;
        }
        send.stage = TurnStage::Unconfirmed;
        self.version += 1;
        true
    }

    /// Moves any `Confirming` send whose SSE confirmation grace window elapsed into `Unconfirmed`.
    pub fn expire_confirming(&mut self, now_ms: i64, grace_ms: i64) -> bool {
        let mut changed = false;
        for send in self.sends.values_mut() {
            if let TurnStage::Confirming { http_ok_at_ms } = send.stage
                && now_ms.saturating_sub(http_ok_at_ms) >= grace_ms
            {
                send.stage = TurnStage::Unconfirmed;
                changed = true;
            }
        }
        if changed {
            self.version += 1;
        }
        changed
    }

    /// Earliest epoch millisecond deadline at which a `Confirming` send will expire, if any.
    pub fn next_confirming_deadline(&self, grace_ms: i64) -> Option<i64> {
        self.sends
            .values()
            .filter_map(|send| match send.stage {
                TurnStage::Confirming { http_ok_at_ms } => Some(http_ok_at_ms.saturating_add(grace_ms)),
                _ => None,
            })
            .min()
    }

    /// Active `Waiting` / `Working` sends on `environment_id` (or all environments when `None`) that need one
    /// transcript + inbox check after an SSE reconnect or lag.
    pub fn reconcile_targets(&self, environment_id: Option<&str>) -> Vec<(String, RowId, i64)> {
        self.sends
            .iter()
            .filter_map(|(request_id, send)| {
                if environment_id.is_some_and(|env| send.pane.environment_id() != env) {
                    return None;
                }
                let message_id = match send.stage {
                    TurnStage::Waiting { message_id } | TurnStage::Working { message_id, .. } => message_id,
                    _ => return None,
                };
                Some((request_id.clone(), send.pane.clone(), message_id))
            })
            .collect()
    }

    /// Reconciles one active send against a freshly read newest message page and inbox list after SSE reconnect/lag.
    pub fn reconcile_from_chat(&mut self, request_id: &str, messages: &[VibestUiMessage], inbox: &[SessionInboxItem]) {
        let Some(send) = self.sends.get_mut(request_id) else {
            return;
        };
        let message_id = match send.stage {
            TurnStage::Waiting { message_id } | TurnStage::Working { message_id, .. } => message_id,
            _ => return,
        };
        let delivered_exec = messages.iter().find_map(|msg| {
            msg.metadata
                .delivered
                .iter()
                .any(|item| item.message_id == message_id)
                .then_some(msg.metadata.execution_id)
                .flatten()
        });
        let next = if let Some(execution_id) = delivered_exec {
            let idle = messages.iter().find_map(|msg| {
                (msg.metadata.execution_id == Some(execution_id))
                    .then(|| ended(msg))
                    .flatten()
            });
            match idle {
                Some(idle) if idle.outcome == SessionIdleOutcome::Completed => TurnStage::Answered {
                    message_id,
                    execution_id,
                },
                Some(_) => TurnStage::Cancelled,
                None => TurnStage::Working {
                    message_id,
                    execution_id,
                },
            }
        } else if let Some(item) = inbox.iter().find(|item| item.id == message_id) {
            if item.failed.is_some() {
                TurnStage::Cancelled
            } else {
                TurnStage::Waiting { message_id }
            }
        } else {
            // Neither in the latest transcript page nor waiting in inbox: cannot prove our turn completed cleanly.
            TurnStage::Unconfirmed
        };
        if next != send.stage {
            send.stage = next;
            self.version += 1;
        }
    }
}

fn push_recent<T: Copy>(map: &mut HashMap<RowId, VecDeque<T>>, pane: &RowId, value: T) {
    let entries = map.entry(pane.clone()).or_default();
    entries.push_back(value);
    while entries.len() > RECENT {
        entries.pop_front();
    }
}

fn find_delivered(map: &HashMap<RowId, VecDeque<(i64, i64)>>, pane: &RowId, message_id: i64) -> Option<i64> {
    map.get(pane)?
        .iter()
        .rev()
        .find_map(|&(mid, eid)| (mid == message_id).then_some(eid))
}

fn stage_for_delivered(
    ended: &HashMap<RowId, VecDeque<(i64, bool)>>,
    pane: &RowId,
    message_id: i64,
    execution_id: i64,
) -> TurnStage {
    let outcome = ended
        .get(pane)
        .and_then(|entries| entries.iter().rev().find(|&&(eid, _)| eid == execution_id))
        .map(|&(_, completed)| completed);
    match outcome {
        Some(true) => TurnStage::Answered {
            message_id,
            execution_id,
        },
        Some(false) => TurnStage::Cancelled,
        None => TurnStage::Working {
            message_id,
            execution_id,
        },
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn pane(session: &str) -> RowId {
        RowId::session("00000000-0000-4000-8000-000000000001", session)
    }

    #[test]
    fn busy_agent_finishing_prior_turn_does_not_answer_waiting_message() {
        let mut tracker = TurnTracker::default();
        let p = pane("ses_busy");
        tracker.begin("req-1".into(), p.clone());
        tracker.on_queued(&p, "req-1", 42);
        tracker.on_http_finished("req-1", true, 1000);
        assert_eq!(tracker.stage("req-1"), Some(TurnStage::Waiting { message_id: 42 }));

        // Turn 7 (the turn the agent was already busy with) finishes: our message was NOT delivered to turn 7.
        tracker.on_execution_ended(&p, 7, true);
        assert_eq!(tracker.stage("req-1"), Some(TurnStage::Waiting { message_id: 42 }));

        // Turn 8 claims our message and then completes.
        tracker.on_delivered(&p, 42, 8);
        assert_eq!(
            tracker.stage("req-1"),
            Some(TurnStage::Working {
                message_id: 42,
                execution_id: 8
            })
        );
        tracker.on_execution_ended(&p, 8, true);
        assert_eq!(
            tracker.stage("req-1"),
            Some(TurnStage::Answered {
                message_id: 42,
                execution_id: 8
            })
        );
    }

    #[test]
    fn typed_harness_order_execution_completed_before_inbox_delivered_answers_cleanly() {
        let mut tracker = TurnTracker::default();
        let p = pane("ses_agy");
        tracker.begin("req-agy".into(), p.clone());
        tracker.on_queued(&p, "req-agy", 10);
        tracker.on_http_finished("req-agy", true, 1000);

        // Typed harnesses (agy, grok) emit ExecutionCompleted first, then InboxDelivered for the same execution.
        tracker.on_execution_ended(&p, 5, true);
        assert_eq!(tracker.stage("req-agy"), Some(TurnStage::Waiting { message_id: 10 }));

        tracker.on_delivered(&p, 10, 5);
        assert_eq!(
            tracker.stage("req-agy"),
            Some(TurnStage::Answered {
                message_id: 10,
                execution_id: 5
            })
        );
    }

    #[test]
    fn typed_harness_failed_execution_before_delivered_cancels_instead_of_answering() {
        let mut tracker = TurnTracker::default();
        let p = pane("ses_grok");
        tracker.begin("req-grok".into(), p.clone());
        tracker.on_queued(&p, "req-grok", 11);
        tracker.on_execution_ended(&p, 6, false);
        tracker.on_delivered(&p, 11, 6);
        assert_eq!(tracker.stage("req-grok"), Some(TurnStage::Cancelled));
    }

    #[test]
    fn two_messages_one_after_another_track_their_own_turns_independently() {
        let mut tracker = TurnTracker::default();
        let p = pane("ses_two");

        // First message starts in execution 10.
        tracker.begin("req-1".into(), p.clone());
        tracker.on_queued(&p, "req-1", 101);
        tracker.on_delivered(&p, 101, 10);

        // Second message is sent while execution 10 is still working.
        tracker.begin("req-2".into(), p.clone());
        tracker.on_queued(&p, "req-2", 102);

        // Execution 10 completes: first is Answered, second MUST stay Waiting.
        tracker.on_execution_ended(&p, 10, true);
        assert_eq!(
            tracker.stage("req-1"),
            Some(TurnStage::Answered {
                message_id: 101,
                execution_id: 10
            })
        );
        assert_eq!(tracker.stage("req-2"), Some(TurnStage::Waiting { message_id: 102 }));

        // Execution 11 takes the second message and completes.
        tracker.on_delivered(&p, 102, 11);
        assert_eq!(
            tracker.stage("req-2"),
            Some(TurnStage::Working {
                message_id: 102,
                execution_id: 11
            })
        );
        tracker.on_execution_ended(&p, 11, true);
        assert_eq!(
            tracker.stage("req-2"),
            Some(TurnStage::Answered {
                message_id: 102,
                execution_id: 11
            })
        );
    }

    #[test]
    fn two_waiting_messages_batched_into_one_turn_both_answer_when_that_turn_ends() {
        let mut tracker = TurnTracker::default();
        let p = pane("ses_batch");
        tracker.begin("req-1".into(), p.clone());
        tracker.on_queued(&p, "req-1", 201);
        tracker.begin("req-2".into(), p.clone());
        tracker.on_queued(&p, "req-2", 202);

        tracker.on_delivered(&p, 201, 15);
        tracker.on_delivered(&p, 202, 15);
        assert_eq!(
            tracker.stage("req-1"),
            Some(TurnStage::Working {
                message_id: 201,
                execution_id: 15
            })
        );
        assert_eq!(
            tracker.stage("req-2"),
            Some(TurnStage::Working {
                message_id: 202,
                execution_id: 15
            })
        );

        tracker.on_execution_ended(&p, 15, true);
        assert_eq!(
            tracker.stage("req-1"),
            Some(TurnStage::Answered {
                message_id: 201,
                execution_id: 15
            })
        );
        assert_eq!(
            tracker.stage("req-2"),
            Some(TurnStage::Answered {
                message_id: 202,
                execution_id: 15
            })
        );
    }

    #[test]
    fn failed_interrupted_dropped_and_unconfirmed_never_answer() {
        let mut tracker = TurnTracker::default();
        let p = pane("ses_edge");

        // Interrupted turn.
        tracker.begin("req-int".into(), p.clone());
        tracker.on_queued(&p, "req-int", 1);
        tracker.on_delivered(&p, 1, 20);
        tracker.on_execution_ended(&p, 20, false);
        assert_eq!(tracker.stage("req-int"), Some(TurnStage::Cancelled));

        // Dropped inbox message (cancelled/taken back).
        tracker.begin("req-drop".into(), p.clone());
        tracker.on_queued(&p, "req-drop", 2);
        tracker.on_inbox_ended(&p, 2);
        assert_eq!(tracker.stage("req-drop"), Some(TurnStage::Cancelled));

        // HTTP error without enqueue.
        tracker.begin("req-err".into(), p.clone());
        tracker.on_http_finished("req-err", false, 1000);
        assert_eq!(tracker.stage("req-err"), Some(TurnStage::Cancelled));

        // HTTP 200 without SSE enqueue -> expires to Unconfirmed (fallback to "Sent to ...").
        tracker.begin("req-old".into(), p.clone());
        tracker.on_http_finished("req-old", true, 1000);
        assert!(!tracker.expire_confirming(1200, 350));
        assert_eq!(tracker.next_confirming_deadline(350), Some(1350));
        assert!(tracker.expire_confirming(1350, 350));
        assert_eq!(tracker.stage("req-old"), Some(TurnStage::Unconfirmed));
    }

    #[test]
    fn reconcile_from_chat_handles_completed_working_waiting_failed_and_missing() {
        let mut tracker = TurnTracker::default();
        let p = pane("ses_rec");
        tracker.begin("r-done".into(), p.clone());
        tracker.on_queued(&p, "r-done", 30);
        tracker.begin("r-work".into(), p.clone());
        tracker.on_queued(&p, "r-work", 31);
        tracker.begin("r-fail".into(), p.clone());
        tracker.on_queued(&p, "r-fail", 32);
        tracker.begin("r-wait".into(), p.clone());
        tracker.on_queued(&p, "r-wait", 33);
        tracker.begin("r-gone".into(), p.clone());
        tracker.on_queued(&p, "r-gone", 34);

        let messages: Vec<VibestUiMessage> = serde_json::from_value(json!([
            {
                "id": "m1", "role": "user",
                "metadata": { "harness": "claude", "executionId": 9, "delivered": [{ "messageId": 30, "text": "a", "files": [] }] },
                "parts": [{ "type": "text", "text": "a" }]
            },
            {
                "id": "m2", "role": "system",
                "metadata": { "harness": "claude", "executionId": 9, "delivered": [] },
                "parts": [{
                    "type": "data-vibest-idle",
                    "data": { "allocatedAt": 1, "endedAt": 10, "outcome": "completed", "files": [], "commands": { "total": 0, "failed": 0 } }
                }]
            },
            {
                "id": "m3", "role": "user",
                "metadata": { "harness": "claude", "executionId": 10, "delivered": [{ "messageId": 31, "text": "b", "files": [] }] },
                "parts": [{ "type": "text", "text": "b" }]
            },
            {
                "id": "m4", "role": "user",
                "metadata": { "harness": "claude", "executionId": 11, "delivered": [{ "messageId": 32, "text": "c", "files": [] }] },
                "parts": [{ "type": "text", "text": "c" }]
            },
            {
                "id": "m5", "role": "system",
                "metadata": { "harness": "claude", "executionId": 11, "delivered": [] },
                "parts": [{
                    "type": "data-vibest-idle",
                    "data": { "allocatedAt": 2, "endedAt": 12, "outcome": "interrupted", "files": [], "commands": { "total": 0, "failed": 0 } }
                }]
            }
        ]))
        .expect("messages");
        let inbox: Vec<SessionInboxItem> = serde_json::from_value(json!([
            {
                "id": 33, "type": "user", "payload": { "text": "d", "files": [] },
                "delivery": "queue", "sender": { "type": "user" }, "time": { "created": 1 }
            }
        ]))
        .expect("inbox");

        tracker.reconcile_from_chat("r-done", &messages, &inbox);
        tracker.reconcile_from_chat("r-work", &messages, &inbox);
        tracker.reconcile_from_chat("r-fail", &messages, &inbox);
        tracker.reconcile_from_chat("r-wait", &messages, &inbox);
        tracker.reconcile_from_chat("r-gone", &messages, &inbox);

        assert_eq!(
            tracker.stage("r-done"),
            Some(TurnStage::Answered {
                message_id: 30,
                execution_id: 9
            })
        );
        assert_eq!(
            tracker.stage("r-work"),
            Some(TurnStage::Working {
                message_id: 31,
                execution_id: 10
            })
        );
        assert_eq!(tracker.stage("r-fail"), Some(TurnStage::Cancelled));
        assert_eq!(tracker.stage("r-wait"), Some(TurnStage::Waiting { message_id: 33 }));
        assert_eq!(tracker.stage("r-gone"), Some(TurnStage::Unconfirmed));
    }
}
