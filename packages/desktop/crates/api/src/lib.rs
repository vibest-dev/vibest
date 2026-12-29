//! The vibestd HTTP API for the desktop client: types generated from packages/protocol/openapi.json at build time,
//! a client for the operations the desktop calls, the event stream, and the transport under them.

#![allow(
    clippy::disallowed_methods,
    reason = "the socket's folder is named by the environment"
)]

pub mod client;
pub mod manual;
pub mod sse;
pub mod transport;

pub use client::{
    Client, CloneStep, DirectoryEntry, DirectoryPage, Error, Events, Location, Older, ProjectClones, ProjectSuggestion,
    ProtocolOlder, Target, stream_failure_message,
};
pub use transport::{Body, Request, Response, Sending, Socket, Transport, home};

/// Every schema of openapi.json's components.schemas, plus `Event` (an event stream item) and `SessionArchiveAnswer`.
#[allow(clippy::all, clippy::pedantic, dead_code, unused_imports, irrefutable_let_patterns)]
pub mod types {
    include!(concat!(env!("OUT_DIR"), "/types.rs"));
}

include!(concat!(env!("OUT_DIR"), "/protocol.rs"));
