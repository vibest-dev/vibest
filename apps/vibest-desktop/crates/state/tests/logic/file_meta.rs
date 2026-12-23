use serde_json::{Value, json};
use vibest_state::file_meta::{
    TreeRoot, breadcrumb_menus, dirty_folder_marks, file_marks, file_visual, filter_repo_files, folder_entries,
    found_files, is_muted_tree_entry, markdown_document, relative_file_path, tracked_files, tree_root,
};
use vibest_state::panel_tabs::PanelFile;

use crate::input::{arg, maybe, text};

pub fn answer(call: &str, input: &Value) -> Value {
    let file = || arg::<PanelFile>(input, "file");
    let cwd = maybe(input, "cwd");
    match call {
        "fileVisual" => arg::<Vec<String>>(input, "names")
            .into_iter()
            .map(|name| {
                let visual = json!(file_visual(&name));
                (name, visual)
            })
            .collect(),
        "isMutedTreeEntry" => {
            let mut names: Vec<String> = arg(input, "names");
            names.retain(|name| is_muted_tree_entry(name));
            json!(names)
        }
        "treeRoot" => {
            let repository = &input["repository"];
            let file: Option<PanelFile> = arg(input, "file");
            json!(tree_root(file.as_ref(), || TreeRoot {
                key: arg(repository, "key"),
                cwd: arg(repository, "cwd"),
                on: arg(repository, "on"),
                project: None,
            }))
        }
        "relativeFilePath" => json!(relative_file_path(&file(), cwd)),
        "breadcrumbMenus" => json!(breadcrumb_menus(&file(), cwd)),
        "dirtyFolderMarks" => json!(dirty_folder_marks(&arg(input, "marks"), text(input, "root"))),
        "filterRepoFiles" => json!(filter_repo_files(
            &arg::<Vec<String>>(input, "paths"),
            text(input, "query"),
            arg(input, "limit")
        )),
        "folderEntries" => json!(folder_entries(text(input, "listing"))),
        "fileMarks" => json!(file_marks(text(input, "top"), text(input, "status"))),
        "trackedFiles" => json!(tracked_files(text(input, "listing"))),
        "foundFiles" => json!(found_files(text(input, "listing"))),
        "markdownDocument" => json!(markdown_document(text(input, "text"))),
        _ => panic!("unknown call {call}"),
    }
}
