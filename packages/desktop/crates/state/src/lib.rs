//! What the client knows and decides, without drawing or IO. Wire values are the generated `vibest_api::types`.
//!
//! What it says of the same state as herdr-app is a port of `@vibest/state` (packages/state): the event.subscribe
//! reducer with its model, project grouping, agent cards, the Overview focus, project marks and harness lists, and the
//! logic behind a page. packages/state/fixtures/*.json and fixtures/logic/*.json, computed by the TypeScript code, test
//! these (tests/fixtures.rs, tests/logic): both implementations must give the same answers. How the window is arranged is
//! the client's own, with tests of its own: the rows of a project (`project_tabs`), the pinned ones (`pins`) and what
//! stands side by side (`splits`).
//!
//! Not ported, as only herdr-app uses them: the published view strings (`published`, `viewOf`, `placed`, `kindsOf`),
//! mark choices (`chosenMark`), project favicons, the cards of Ctrl+Tab (switcher.ts), and spaces (space-tabs.ts,
//! space-tree.ts).

pub mod agent_tree;
pub mod agents;
pub mod asked;
pub mod attention;
pub mod attention_links;
pub mod automations;
pub mod branch;
pub mod changes;
pub mod chat;
pub mod clock;
pub mod commands;
pub mod comments;
pub mod composer;
pub mod confirm_text;
pub mod content_search;
mod cron_text;
pub mod editors;
pub mod file_links;
pub mod file_meta;
pub mod find;
pub mod finish;
pub mod focus;
pub mod folder_chooser;
pub mod fresh;
pub mod git_refs;
pub mod github_links;
pub mod groups;
pub mod handoff;
pub mod harness;
pub mod identity;
pub mod issue_search;
pub mod issues;
pub mod library;
pub mod live;
pub mod machine_links;
pub mod mark;
pub mod markdown_files;
pub mod menu_bar;
pub mod model;
pub mod news;
pub mod panel_data;
pub mod panel_state;
pub mod panel_tabs;
pub mod pins;
pub mod places;
pub mod project_card;
pub mod project_page;
pub mod project_tabs;
pub mod pulls;
pub mod review;
pub mod right_clicks;
pub mod runs;
pub mod session_archive;
pub mod split_layout;
pub mod splits;
pub mod start;
pub mod terminal_tabs;
pub mod watch;
pub mod workflow;
pub mod worktrees;

pub use model::*;
