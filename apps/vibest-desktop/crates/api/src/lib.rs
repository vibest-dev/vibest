//! The vibestd HTTP API for the desktop client: types generated from packages/protocol/openapi.json at build time,
//! a client for the operations the client calls, and the event stream.

pub mod client;
pub mod manual;
pub mod sse;

pub use client::{Client, Error, Events, Target, TranscriptQuery};

/// Every schema of openapi.json's components.schemas, plus `Event` (an event stream item) and `SessionArchiveAnswer`.
#[allow(clippy::all, clippy::pedantic, dead_code, unused_imports, irrefutable_let_patterns)]
pub mod types {
    include!(concat!(env!("OUT_DIR"), "/types.rs"));
}

include!(concat!(env!("OUT_DIR"), "/protocol.rs"));
