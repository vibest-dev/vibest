//! A terminal without its drawing: the connection to herdr-core, the emulator, and the frames for the window.
#![allow(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "sockets, files and threads of terminals are here, so that the features have none"
)]

pub mod bidi;
mod connection;
pub mod cores;
pub mod drag_paths;
mod files;
pub mod hc;
pub mod keyboard;
pub mod keys;
pub mod links;
pub mod padding;
pub mod place;
pub mod pointer;
mod publish;
pub mod session;
mod slide;
pub mod sprite;
mod title;
pub mod vt;
mod worker;
