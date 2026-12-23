//! The desktop client's way to a herdr-core terminal, with no GPUI: where a session's terminal is ([`place`]) and the
//! connection to its core ([`hc`]).

// herdr-app's formatting and lint choices are kept, so that a later version of the file compares line by line.
#[rustfmt::skip]
#[allow(clippy::all)]
pub mod hc;
pub mod place;
