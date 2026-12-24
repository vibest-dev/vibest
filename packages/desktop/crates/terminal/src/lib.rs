//! A terminal without its drawing: the connection to herdr-core, the emulator, and the frames for the window.
#![allow(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "sockets, files and threads of terminals are here, so that the features have none"
)]

pub mod cores;
pub mod drag_paths;
pub mod hc;
pub mod links;
pub mod place;
pub mod sprite;
pub mod vt;
