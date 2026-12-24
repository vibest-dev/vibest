//! From apps/vibest-desktop/crates/app/src/store/project_colors.rs.
//!
//! The colours the person chose for projects, in place of the ones their names give them.

use std::collections::BTreeMap;

use vibest_state::groups::ProjectGroup;

use super::Store;

/// Their name in state.json; by the key of the project.
const NAME: &str = "projectColors";

impl Store {
    /// None gives the project its own colour back.
    pub fn choose_project_color(&mut self, project: &str, color: Option<&str>) {
        let mut colors: BTreeMap<String, String> = self.kept(NAME).unwrap_or_default();
        match color {
            Some(color) => colors.insert(project.into(), color.into()),
            None => colors.remove(project),
        };
        self.keep(NAME, colors);
    }

    /// The colour the person chose, as `#rrggbb`.
    pub fn project_color(&self, group: &ProjectGroup) -> Option<&str> {
        self.kept.get(NAME)?.get(&group.key)?.as_str()
    }
}
