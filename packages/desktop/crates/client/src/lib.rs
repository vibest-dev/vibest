//! The way to vibestd, herdr-core, git and the person's files. Nothing here draws, and the window never waits for it.
//!
//! What the other parts of the app call:
//!
//! - [`start::start`] gives all of what follows as it was when the app was closed. With a fixture it plays that.
//! - [`store::Store`] is what the window shows, in the slot [`store::STORE`]. In each tick `has_news` tells whether something
//!   came; then `poll` takes it, and `take_events` gives what is told once: the terminal takes the keyboard, a form closes,
//!   something failed. What asks a machine for something is a method of the store, which takes the answer in `Store::after`.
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
pub mod bundled;
pub mod changes;
pub mod changes_page;
pub mod checkout;
pub mod content_search;
pub mod cores;
pub mod editors;
pub mod exec;
pub mod fake;
pub mod favicons;
pub mod files_page;
pub mod folder;
pub mod github;
pub mod github_links;
pub mod issue_links;
pub mod library_page;
pub mod live;
pub mod model;
pub mod notes;
pub mod page_files;
pub mod panel_pages;
pub mod preview;
pub mod prose_files;
pub mod pulls_page;
pub mod review_work;
pub mod saved;
pub mod settings;
pub mod sound;
pub mod ssh_hosts;
pub mod start;
pub mod store;
pub mod watch_files;
pub mod work;
pub mod workflows;
