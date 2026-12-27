//! The files that a message can name: those of the folder that its agent works in.

use vibest_state::file_meta::{RepoFiles, TreeRoot};

use super::Store;
use crate::folder;

impl Store {
    /// The paths of the files, for the field of a conversation or of the start page; none until they were read for it.
    pub fn files_beside(&self, pane: &str) -> &[String] {
        let (of, files) = &self.files_beside;
        if of == pane { files } else { &[] }
    }

    /// Reads them. Those that were read before stay until then.
    pub fn read_files_beside(&mut self, pane: &str) {
        let Some((folder, on)) = self.folder_beside(pane) else {
            return;
        };
        if self.files_beside.0 != pane {
            self.files_beside = (pane.into(), vec![]);
        }
        let root = TreeRoot {
            cwd: Some(folder),
            on,
            ..TreeRoot::default()
        };
        let (exec, of) = (self.exec.clone(), pane.to_string());
        let found = async move { folder::find(&exec, &root).await };
        let take = move |store: &mut Self, found: RepoFiles| {
            if store.files_beside.0 == of {
                store.files_beside.1 = found.files;
            }
        };
        self.after(found, take).detach();
    }

    /// The folder of the agent in a pane, or of the one to start, and its machine as herdr-core knows it.
    fn folder_beside(&self, pane: &str) -> Option<(String, Option<String>)> {
        let Some(project) = self.started_in(pane) else {
            return self.folder_of(pane);
        };
        let on = &self.start_page(project)?.place.environment_id;
        let mut members = self.group_of(project)?.members.iter();
        let member = members.find(|member| member.place.environment_id == *on)?;
        let folder = member.project.project.directory.as_str().to_string();
        Some((folder, member.place.machine.clone()))
    }
}
