//! From apps/vibest-desktop/crates/app/src/store/project_colors.rs.
//!
//! The colours the person chose for projects, in place of the ones their names give them.

use vibest_state::identity::ProjectKey;

use vibest_state::groups::ProjectGroup;

use super::Store;

impl Store {
    /// None gives the project its own colour back.
    pub fn choose_project_color(&mut self, project: &ProjectKey, color: Option<&str>) {
        match color {
            Some(color) => self.colors.insert(project.clone(), color.into()),
            None => self.colors.remove(project),
        };
    }

    /// The colour the person chose, as `#rrggbb`.
    pub fn project_color(&self, group: &ProjectGroup) -> Option<&str> {
        self.colors.get(&group.key).map(String::as_str)
    }
}
