pub mod client;
pub mod error;
pub mod headers;
mod paths;
pub mod server;
pub mod sse;

pub use client::{Client, DEFAULT_CONNECT_TIMEOUT, DEFAULT_TIMEOUT, PING_TIMEOUT};
pub use error::{ApiError, TaggedError, format_tagged_error_message};
pub use headers::CallerHeaders;
pub use paths::{
    append_server_log, encode_uri_component, log_path_in, socket_path_in, vibest_home,
};
pub use reqwest::Method;
pub use server::{
    SERVER_POLL_INTERVAL, SERVER_START_TIMEOUT, SHUTDOWN_DEADLINE, SHUTDOWN_FLUSH, ServerOptions,
    canonical_current_exe, ensure_server, resolve_vibestd_exec_from, start_server,
    vibestd_exec_override,
};
pub use sse::{EFFECT_STREAM_FAILURE_EVENT, SseStream};
pub use vibest_api_types as types;
