//! The vibestd HTTP API for the desktop client: types generated from packages/protocol/openapi.json at build time.

pub mod manual;

/// Every schema of openapi.json's components.schemas, plus `Event` (an event stream item) and `SessionArchiveAnswer`.
#[allow(clippy::all, clippy::pedantic, dead_code, unused_imports, irrefutable_let_patterns)]
pub mod types {
    include!(concat!(env!("OUT_DIR"), "/types.rs"));
}

include!(concat!(env!("OUT_DIR"), "/protocol.rs"));
