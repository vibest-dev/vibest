//! A message that was sent from here, until vibestd shows it.

use vibest_api::types::{
    SessionInboxItem, SessionInboxItemDelivery, SessionInboxItemPayload, SessionInboxItemPayloadFilesItem,
    SessionInboxItemSender, SessionInboxItemSenderUser, SessionInboxItemSenderUserType, SessionInboxItemTime,
    SessionInboxItemType, SessionMessagePart as Part, SessionMessagePartFile, SessionMessagePartFileProviderMetadata,
    SessionMessagePartFileProviderMetadataVibest, SessionMessagePartFileType, SessionMessagePartText,
    SessionMessagePartTextType, VibestUiMessage, VibestUiMessageMetadata, VibestUiMessageRole as Role,
};

use super::SENT;
use crate::composer::{Attached, Letter};

/// A message that was sent from here, until a page has it.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Sent {
    /// Below zero, unlike the numbers that vibestd gives.
    pub(super) id: i64,
    /// What vibestd knows it by when it comes a second time.
    pub(super) request: String,
    /// The number vibestd gave it, once that is known.
    pub(super) number: Option<i64>,
    pub(super) letter: Letter,
    pub(super) at: i64,
    /// The agent rested: it shows in the conversation, for nothing is before it.
    pub(super) is_said: bool,
    /// It goes with the request of one whose answer got lost.
    pub(super) is_again: bool,
    pub(super) way: Way,
}

/// Names a file of a message that was sent from here, for who draws it.
pub(super) fn file_ref(message_id: i64, at: usize) -> String {
    format!("{SENT}{}:{at}", -message_id)
}

fn media_type(file: &Attached) -> String {
    file.picture().unwrap_or("application/octet-stream").into()
}

/// How far a message is.
#[derive(Clone, Debug, PartialEq)]
pub(super) enum Way {
    /// On its way to vibestd.
    Sending,
    /// vibestd has it.
    There,
    /// vibestd had it when the page was asked for that comes next.
    Asked,
    /// vibestd did not take it, and says why.
    Failed(String),
}

impl Sent {
    pub(super) fn message(&self) -> VibestUiMessage {
        let words = Some(&self.letter.text).filter(|text| !text.is_empty()).map(|text| {
            Part::Text(SessionMessagePartText {
                text: text.clone(),
                type_: SessionMessagePartTextType::Text,
            })
        });
        let files = self.letter.files.iter().enumerate().map(|(at, file)| {
            let vibest = SessionMessagePartFileProviderMetadataVibest {
                ref_: file_ref(self.id, at),
                size: file.bytes.len() as i64,
            };
            Part::File(SessionMessagePartFile {
                filename: Some(file.name.clone()),
                media_type: media_type(file),
                provider_metadata: SessionMessagePartFileProviderMetadata { vibest },
                type_: SessionMessagePartFileType::File,
                url: String::new(),
            })
        });
        VibestUiMessage {
            id: format!("{SENT}{}", -self.id),
            role: Role::User,
            metadata: VibestUiMessageMetadata {
                harness: String::new(),
                time: Some((self.at as f64).into()),
                execution_id: None,
                delivered: vec![],
                editable: None,
            },
            parts: words.into_iter().chain(files).collect(),
        }
    }

    pub(super) fn waiting(&self) -> SessionInboxItem {
        let files = self.letter.files.iter().map(|file| SessionInboxItemPayloadFilesItem {
            name: file.name.clone(),
            media_type: media_type(file),
            size: file.bytes.len() as i64,
        });
        SessionInboxItem {
            id: self.number.unwrap_or(self.id),
            type_: SessionInboxItemType::User,
            payload: SessionInboxItemPayload {
                text: self.letter.text.clone(),
                files: files.collect(),
            },
            delivery: SessionInboxItemDelivery::Queue,
            sender: SessionInboxItemSender::User(SessionInboxItemSenderUser {
                app: None,
                app_session_id: None,
                harness: None,
                harness_session_id: None,
                type_: SessionInboxItemSenderUserType::User,
            }),
            failed: match &self.way {
                Way::Failed(why) => Some(why.clone()),
                _ => None,
            },
            time: SessionInboxItemTime { created: self.at },
        }
    }
}
