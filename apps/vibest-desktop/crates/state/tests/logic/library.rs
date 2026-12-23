use serde_json::{Value, json};
use vibest_state::library::{
    LibraryEntry, LibrarySort, file_size, folder_key, library_entries, library_rows, modified_date, recent_files,
};

use crate::input::{arg, text};

fn paths(entries: Vec<&LibraryEntry>) -> Value {
    entries.into_iter().map(|entry| entry.path.as_str()).collect()
}

pub fn answer(call: &str, input: &Value) -> Value {
    let entries = || arg::<Vec<LibraryEntry>>(input, "entries");
    match call {
        "libraryEntries" => json!(library_entries(text(input, "output"))),
        "recentFiles" => paths(recent_files(&entries())),
        "sortBy" => json!(arg::<LibrarySort>(input, "sort").clicked(arg(input, "column"))),
        "libraryRows" => {
            let open: Vec<String> = arg(input, "open");
            let expanded = open.iter().map(|path| folder_key(path)).collect();
            paths(library_rows(&entries(), &expanded, arg(input, "sort")))
        }
        "modifiedDate" => json!(modified_date(arg(input, "time"))),
        "fileSize" => json!(file_size(arg(input, "bytes"))),
        _ => panic!("unknown call {call}"),
    }
}
