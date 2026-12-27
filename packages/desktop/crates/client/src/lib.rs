//! The way to vibestd, herdr-core, git and the person's files. Nothing here draws, and the window never waits for it.
//!
//! What the other parts of the app call:
//!
//! - [`start::start`] gives all of what follows as it was when the app was closed. With a fixture it plays that.
//! - [`store::Store`] is what the window shows, in the slot [`store::STORE`]. In each tick `has_news` tells whether something
//!   came; then `poll` takes it, and `take_events` gives what is told once: the terminal takes the keyboard, a form closes,
//!   something failed.
//!   - The page: `page`, `open`, `groups`, `group`, `project`, `favicon`, `snapshot`, `open_asks`.
//!   - Projects beside each other: `group` is the one in use, which the panel, the commands and the menus are about.
//!     `shown_projects` is what is on screen; `use_project`, `put_project`, `take_out_project` and
//!     `arrange_projects` change it. `tab_in` and `start_in` tell what each of them shows.
//!   - The rows of a project: `group_rows`, `step_group_row`, `move_group_row`, `place_group_row`, `put_away`.
//!   - Panels: `terminal_layout`, `tab` in the one in use, `select_tab`, `drop_terminal`, `close_terminal_panel`,
//!     `shown_layout`, `arrange_panes`, `session`, `session_at`, `status_of`, `place_of`, `step_agent`, `keep_beside`,
//!     `send_back`.
//!   - Terminals: `new_terminal`, `split`, `new_terminal_beside`, `run_line`, `pin`, `folder_of`. `close_shown`
//!     and `close_tabs` answer a [`store::Closing`] when there is something to ask first, for `close`.
//!     `close_awaited` closes what was asked for and is not there yet.
//!     `renaming_shown` and `renaming_tab` answer a [`store::Renaming`] for `rename`.
//!   - Sessions: `open_start`, `open_start_with` for an issue, a pull request or a branch, `start`, `start_agent`
//!     for the start page, `launch_from_menu`, `open_session`.
//!   - Conversations: `show_chat` reads the one of a session, `shown_chats`, `chat` is what was read, `read_older_chat`,
//!     `read_chat_part` for `chat_part` and `chat_file`, `drop_chat_files`, `open_chat_file`, `stop_turn`, and `reply` to
//!     what the agent asks.
//!     `runs`, `used` and `switch_model` are for the model, the effort and the context; `take_back` and `send_now` for a message that waits.
//!   - The panel: `panel`, `update_panel`, `change_panel`, `open_item`, `open_file`, `open_link`, `show_tab`, `show_issue`,
//!     `shows`, `work_place`, `changes_target`, `set_panel_mode`, `set_main_share`, `set_sidebar_width`.
//!   - Issues, each on its own machine: `issue`, `issue_problem`, `create_issue`, `set_issue_status`, `set_issue_title`,
//!     `open_artifact`.
//!   - What needs the person: `waiting`, with `asked` for what `read_asked` read, and `go_to_next_needed`.
//!   - What a view keeps over a restart: `keep` and `kept`, under a name of its own.
//! - [`work::Work`], from `Store::work`, runs a call and gives a [`work::Job`]: keep it in the feature's state and `take`
//!   its answer in a later tick. `Store::client` calls vibestd, `Store::exec` runs git and programs where a project is,
//!   `Store::cores` reaches herdr-core, all in such work.
//! - [`settings::files::Files`], in the slot [`settings::files::FILES`]: the settings and the palettes in use, with `has_news` and `poll` as the store has
//!   them. `change`, `zoom_by` and `use_theme` write the person's files.
//! - [`checkout::Checkout`] for the Overview, [`issue_links::Links`] for Issues, [`notes::Notes`], [`workflows::Workflows`],
//!   [`library_page::LibraryPage`] for the Library, [`files_page::FilesPage`] for Files, [`changes_page::ChangesPage`] for Changes, [`pulls_page::PullsPage`] for PRs, and
//!   [`watch_files`] tells when to read again.
//! - [`alerts::Alerts`] tells what needs the person or has finished, and plays its sound.
//! - [`attached::Adding`] reads the files that go with a message, and keeps the order in which they were added.
//! - [`saved::Keeper`] keeps state.json. [`a2ui`]: the forms of Attention.
#![allow(
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "files, programs, threads and the environment are here, so that the features have none"
)]

pub mod a2ui;
pub mod alerts;
pub mod attached;
pub mod changes;
pub mod changes_page;
pub mod checkout;
pub mod content_search;
pub mod cores;
pub mod editors;
pub mod exec;
pub mod fake;
pub mod files_page;
pub mod folder;
pub mod github;
pub mod issue_links;
pub mod library_page;
pub mod live;
pub mod model;
pub mod notes;
pub mod panel_pages;
pub mod preview;
pub mod pulls_page;
pub mod saved;
pub mod settings;
pub mod sound;
pub mod ssh_hosts;
pub mod start;
pub mod store;
pub mod watch_files;
pub mod work;
pub mod workflows;
