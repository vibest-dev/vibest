//! Projects.

use std::collections::VecDeque;

use http_body_util::BodyExt;
use hyper::Method;
use serde::Deserialize;
use serde_json::Value;

use super::{Client, Error, Target, encode, json_body};
use crate::sse::{Frame, SseReader};
use crate::transport::Body;
pub use crate::types::ProjectSuggestion;
use crate::types::{
    ProjectAddInput, ProjectArchiveInput, ProjectArchived, ProjectCloneInput, ProjectFolder, ProjectInfo,
    ProjectSuggestionPage,
};

const FAILURE_EVENT: &str = "effect/http-api/stream/failure";

/// One frame of `POST /api/project/clone`: progress lines, then the project that was cloned.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(untagged)]
pub enum CloneStep {
    Progress {
        progress: String,
    },
    #[serde(rename_all = "camelCase")]
    Cloned {
        project_id: String,
        directory: String,
    },
}

/// The SSE stream of [`Client::project_clone`].
pub struct ProjectClones {
    body: Body,
    reader: SseReader,
    ready: VecDeque<Frame>,
}

impl ProjectClones {
    /// The next progress line or final cloned project; `None` once the stream ends.
    pub async fn next(&mut self) -> Option<Result<CloneStep, Error>> {
        loop {
            if let Some(frame) = self.ready.pop_front() {
                if frame.event.as_deref() == Some(FAILURE_EVENT) {
                    return Some(Err(Error::Stream(stream_failure_message(&frame.data))));
                }
                return Some(serde_json::from_str(&frame.data).map_err(Error::Decode));
            }
            match self.body.frame().await? {
                Ok(frame) => {
                    if let Ok(data) = frame.into_data() {
                        self.ready.extend(self.reader.push(&data));
                    }
                }
                Err(error) => return Some(Err(error)),
            }
        }
    }
}

/// Extracts the human-readable failure message from Effect's JSON-encoded SSE failure cause.
pub fn stream_failure_message(raw: &str) -> String {
    fn from_value(value: &Value) -> Option<&str> {
        match value {
            Value::Array(items) => items.iter().find_map(from_value),
            Value::Object(map) => map
                .get("error")
                .and_then(from_value)
                .or_else(|| map.get("defect").and_then(from_value))
                .or_else(|| map.get("message").and_then(Value::as_str))
                .filter(|message| !message.trim().is_empty()),
            Value::String(text) if !text.trim().is_empty() => Some(text.as_str()),
            _ => None,
        }
    }
    serde_json::from_str::<Value>(raw)
        .ok()
        .and_then(|value| from_value(&value).map(String::from))
        .unwrap_or_else(|| raw.trim().to_owned())
}

impl Client {
    pub async fn project_list(&self, target: &Target) -> Result<Vec<ProjectInfo>, Error> {
        self.list("/api/project", &[], target).await
    }

    /// Repositories beside this computer's projects that are not projects yet, last used first.
    pub async fn project_suggestion(&self, target: &Target) -> Result<Vec<ProjectSuggestion>, Error> {
        let page: ProjectSuggestionPage = self.get("/api/project/suggestion".into(), target).await?;
        Ok(page.data)
    }

    /// Where the vibest folder of the target's project is, and what is in it.
    pub async fn project_current(&self, target: &Target) -> Result<ProjectFolder, Error> {
        self.get("/api/project/current".into(), target).await
    }

    /// Makes a folder of the target's machine a project, or answers the project it already is.
    pub async fn project_add(&self, target: &Target, input: &ProjectAddInput) -> Result<ProjectInfo, Error> {
        self.post("/api/project/location".into(), target, Some(input)).await
    }

    /// Clones a Git repository onto the target's machine, streaming progress lines and then the added project.
    pub async fn project_clone(&self, target: &Target, input: &ProjectCloneInput) -> Result<ProjectClones, Error> {
        let body = Some(json_body(input)?);
        let body = self
            .send(Method::POST, "/api/project/clone".into(), target, body)
            .await?;
        Ok(ProjectClones {
            body,
            reader: SseReader::default(),
            ready: VecDeque::new(),
        })
    }

    /// Refused with `ProjectArchiveRefused` while sessions run, unless the input forces it.
    pub async fn project_archive(
        &self,
        target: &Target,
        project_id: &str,
        input: &ProjectArchiveInput,
    ) -> Result<ProjectArchived, Error> {
        self.post(
            format!("/api/project/{}/archive", encode(project_id)),
            target,
            Some(input),
        )
        .await
    }
}
