//! A pure port of `@vibest/state` (packages/state): the event.subscribe reducer, its model, project grouping, agent
//! cards, the Overview focus, project marks and harness lists, with no GPUI and no IO. Wire values are the generated
//! `vibest_api::types`. packages/state/fixtures, computed by the TypeScript code, are its tests (tests/fixtures.rs): both
//! implementations must compute the same projections, and the functions of logic/*.json ported here the same answers.
//!
//! Not ported, as only herdr-app uses them: the published view strings (`published`, `viewOf`, `placed`, `kindsOf`),
//! mark choices (`chosenMark`) and project favicons.

pub mod focus;
pub mod groups;
pub mod harness;
pub mod issues;
pub mod machine_links;
pub mod mark;
pub mod model;
pub mod panel_data;
pub mod panel_tabs;
pub mod project_card;
pub mod watch;

pub use model::*;
