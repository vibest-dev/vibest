//! Comments on a live HTML page on their way to an agent.

use vibest_api::Target;
use vibest_api::types::{SessionSendInput, SessionSendInputFilesItem};
use vibest_state::composer::Letter;
use vibest_state::identity::RowId;
use vibest_state::model::Session;

use super::Store;
use super::chat::files;
use crate::work::Job;

impl Store {
    /// Sends a session one ordinary message with files. The job says why it did not go.
    pub fn send_with_files(&self, to: &Session, letter: Letter) -> Job<Result<(), String>> {
        let (client, target) = (self.client.clone(), Target::environment(to.environment_id()));
        let session = to.id().to_string();
        let input = SessionSendInput {
            text: letter.text.clone(),
            actor: None,
            delivery: None,
            files: files(letter, |name, content| SessionSendInputFilesItem { name, content }),
            request_id: None,
        };
        self.work.start(async move {
            let sent = client.session_send(&target, &session, &input).await;
            sent.map(drop).map_err(|error| error.message())
        })
    }

    /// The last turn of the session in a row, by its id.
    pub fn last_turn(&self, row: &RowId) -> Option<String> {
        let mut sessions = self.groups.iter().flat_map(|group| &group.sessions);
        let session = sessions.find(|session| session.key() == *row)?;
        let turn = session.session.execution.as_ref()?;
        Some(turn.execution_id.to_string())
    }
}
