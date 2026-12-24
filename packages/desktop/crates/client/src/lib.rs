//! The way to vibestd, herdr-core, git and the person's files. Nothing here draws, and the window never waits for it.
//!
//! What the other parts of the app call:
//!
//! - [`start::start`] gives the [`store::Store`], the person's folder and what starts vibest. With a fixture it plays that.
//! - [`store::Store`] is what the window shows, one plain value for a slot. In each tick `has_news` tells whether something
//!   came; then `poll` takes it, and `take_events` gives what is told once: the terminal takes the keyboard, a form closes,
//!   something failed.
//!   - The page: `page`, `open`, `groups`, `group`, `project`, `favicon`, `snapshot`, `open_asks`.
//!   - Tabs and panes: `tabs`, `tab`, `select_tab`, `step_tab`, `move_tab`, `put_away`, `splits`, `shown_layout`,
//!     `arrange_panes`, `change_splits`, `pane_title`, `session`, `session_at`, `status_of`, `tab_status`, `place_of`,
//!     `step_agent`, `keep_beside`, `send_back`.
//!   - Terminals: `new_terminal`, `split`, `new_terminal_beside`, `run_line`, `pin`, `folder_of`. `close_shown`,
//!     `close_tabs` and `close_pane` answer a [`store::Closing`] when there is something to ask first, for `close`.
//!     `renaming_shown`, `renaming_tab` and `renaming_pane` answer a [`store::Renaming`] for `rename`.
//!   - Sessions: `open_start`, `start`, `launch` for the start page, `launch_from_menu`, `open_session`.
//!   - The panel: `panel`, `update_panel`, `open_item`, `open_file`, `show_tab`, `show_issue`, `shows`, `work_place`,
//!     `changes_target`, `set_panel_mode`, `set_main_share`, `set_sidebar_width`.
//!   - What a view keeps over a restart: `keep` and `kept`, under a name of its own.
//! - [`work::Work`], from `Store::work`, runs a call and gives a [`work::Job`]: keep it in the feature's state and `take`
//!   its answer in a later tick. `Store::client` calls vibestd, `Store::exec` runs git and programs where a project is,
//!   `Store::cores` reaches herdr-core, all in such work.
//! - [`changes::read`], [`github::GitHub`] and [`watch_files`] read for the pages of the panel.
//! - [`saved`]: state.json, with the window's place. [`theme`]: the palettes. [`a2ui`]: the forms of Attention.
#![allow(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "files, programs, threads and the environment are here, so that the features have none"
)]

pub mod a2ui;
pub mod changes;
pub mod cores;
pub mod exec;
pub mod fake;
pub mod github;
pub mod live;
pub mod model;
pub mod saved;
pub mod ssh_hosts;
pub mod start;
pub mod store;
pub mod theme;
pub mod watch_files;
pub mod work;
