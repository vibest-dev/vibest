//! file-meta.ts, file-tree.ts and markdown.ts: the names, badges and marks of files, and the lists the Files page reads.

use std::collections::HashMap;

use serde::Serialize;
use serde_json::json;

use crate::changes::FileStatus;
use crate::model::{ThemeColor, locale_compare};
use crate::panel_tabs::{FileProject, PanelFile, file_name};
use crate::worktrees::trimmed;

/// What a person reads in the folder of a project.
pub const PROJECT_FILES: [&str; 4] = ["notes.md", "preferences.md", "artifacts", "memory"];

/// The folder the file tree shows.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct TreeRoot {
    pub key: String,
    pub cwd: Option<String>,
    pub on: Option<String>,
    pub project: Option<FileProject>,
}

impl TreeRoot {
    /// A file or folder of the tree, by its path from the root.
    pub fn file(&self, path: &str) -> PanelFile {
        let cwd = self.cwd.as_deref().unwrap_or_default();
        PanelFile {
            path: format!("{}/{path}", cwd.trim_end_matches('/')),
            on: self.on.clone(),
            project: self.project.clone(),
            ..PanelFile::default()
        }
    }
}

/// A document of a project is shown in the folder of the project, another file in the repository.
pub fn tree_root(file: Option<&PanelFile>, repository: impl FnOnce() -> TreeRoot) -> TreeRoot {
    let document = file.and_then(|file| Some((file, file.project.as_ref()?)));
    match document {
        Some((file, project)) => TreeRoot {
            key: json!(["project", project.directory, file.on]).to_string(),
            cwd: Some(project.directory.clone()),
            on: file.on.clone(),
            project: Some(project.clone()),
        },
        None => repository(),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum FileVisualKind {
    Badge,
    Image,
    File,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct FileVisual {
    pub kind: FileVisualKind,
    pub badge: Option<&'static str>,
    pub color: ThemeColor,
}

/// The badge and colour of a file follow from its name.
pub fn file_visual(path: &str) -> FileVisual {
    let name = file_name(path).to_lowercase();
    let extension = name.rsplit_once('.').filter(|(stem, _)| !stem.is_empty());
    let (badge, color) = match (name.as_str(), extension.map_or("", |(_, extension)| extension)) {
        (".zshrc" | ".zprofile" | ".zshenv" | ".bashrc" | ".bash_profile" | ".profile", _) => ("$_", ThemeColor::Ansi2),
        ("dockerfile" | "makefile" | ".env", _) => ("CFG", ThemeColor::Ansi6),
        (name, _) if name.starts_with(".env.") => ("CFG", ThemeColor::Ansi6),
        (_, "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg") => {
            return FileVisual {
                kind: FileVisualKind::Image,
                badge: None,
                color: ThemeColor::Ansi5,
            };
        }
        (_, "ts" | "tsx" | "mts" | "cts") => ("TS", ThemeColor::Ansi4),
        (_, "js" | "jsx" | "mjs" | "cjs") => ("JS", ThemeColor::Ansi3),
        (_, "py" | "pyi") => ("PY", ThemeColor::Ansi4),
        (_, "rs") => ("RS", ThemeColor::Ansi1),
        (_, "go") => ("GO", ThemeColor::Ansi6),
        (_, "json" | "jsonc" | "json5") => ("{}", ThemeColor::Ansi3),
        (_, "md" | "markdown" | "mdx") => ("MD", ThemeColor::Ansi5),
        (_, "sh" | "zsh" | "bash" | "fish") => ("$_", ThemeColor::Ansi2),
        (_, "toml" | "yaml" | "yml" | "ini" | "conf" | "env") => ("CFG", ThemeColor::Ansi6),
        (_, "css" | "scss" | "sass" | "less" | "html" | "htm" | "vue" | "svelte") => ("UI", ThemeColor::Ansi5),
        _ => {
            return FileVisual {
                kind: FileVisualKind::File,
                badge: None,
                color: ThemeColor::Muted,
            };
        }
    };
    FileVisual {
        kind: FileVisualKind::Badge,
        badge: Some(badge),
        color,
    }
}

/// The folders tools fill.
pub fn is_muted_tree_entry(name: &str) -> bool {
    [
        "node_modules",
        "dist",
        "build",
        "target",
        ".turbo",
        ".next",
        ".cache",
        ".DS_Store",
    ]
    .contains(&name)
}

/// The path from the folder of the file's project, else from `cwd`; None for a file elsewhere.
pub fn relative_file_path<'a>(file: &'a PanelFile, cwd: Option<&str>) -> Option<&'a str> {
    let root = file
        .project
        .as_ref()
        .map(|project| project.directory.as_str())
        .or(cwd)?;
    file.path.strip_prefix(root.trim_end_matches('/'))?.strip_prefix('/')
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Breadcrumb {
    pub label: String,
    pub path: String,
    pub is_file: bool,
    /// The folder a click lists.
    pub directory: String,
}

/// The parts of the path from the folder the file is shown in; the last three for a file elsewhere. A file of a
/// message has only its name: nobody chose its folder.
pub fn breadcrumb_menus(file: &PanelFile, cwd: Option<&str>) -> Vec<Breadcrumb> {
    let parts: Vec<&str> = file.path.split('/').filter(|part| !part.is_empty()).collect();
    let shown = match relative_file_path(file, cwd) {
        _ if file.is_attachment => 1,
        Some(path) => path.split('/').count() + 1,
        None => 3,
    };
    let first = parts.len().saturating_sub(shown);
    (first..parts.len())
        .map(|at| {
            let folder = format!("/{}", parts[..at].join("/"));
            let path = format!("/{}", parts[..=at].join("/"));
            let is_file = at + 1 == parts.len();
            Breadcrumb {
                label: match &file.project {
                    Some(project) if at == first => project.label.clone(),
                    _ => parts[at].into(),
                },
                directory: if is_file { folder } else { path.clone() },
                path,
                is_file,
            }
        })
        .collect()
}

/// The most urgent mark in each folder below `root`, by the path from there. `marks` is by the whole path.
pub fn dirty_folder_marks(marks: &HashMap<String, FileStatus>, root: &str) -> HashMap<String, FileStatus> {
    let root = trimmed(root);
    let mut folders: HashMap<String, FileStatus> = HashMap::new();
    for (path, mark) in marks {
        let Some(path) = path.strip_prefix(root).and_then(|path| path.strip_prefix('/')) else {
            continue;
        };
        for (end, _) in path.match_indices('/') {
            let folder = folders.entry(path[..end].into()).or_insert(*mark);
            *folder = (*folder).max(*mark);
        }
    }
    folders
}

/// How many bytes the letters of `letters` span in `text`, in their order but not next to each other.
fn subsequence_span(text: &str, letters: &str) -> Option<usize> {
    let mut first = None;
    let mut end = 0;
    for letter in letters.chars() {
        let at = end + text[end..].find(letter)?;
        first.get_or_insert(at);
        end = at + letter.len_utf8();
    }
    first.map(|first| end - first)
}

/// The files a search finds: a name that starts with the words first, then one that has them, then a path that has
/// them, then one that has their letters.
pub fn filter_repo_files<'a>(paths: &'a [String], query: &str, limit: usize) -> Vec<&'a str> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return paths.iter().take(limit).map(String::as_str).collect();
    }
    let rank = |path: &str| {
        let lower = path.to_lowercase();
        let name = file_name(&lower);
        Some(if name.starts_with(&query) {
            (0, name.len(), path.len())
        } else if let Some(at) = name.find(&query) {
            (1, at, name.len())
        } else if let Some(at) = lower.find(&query) {
            (2, at, path.len())
        } else {
            (3, subsequence_span(&lower, &query)?, path.len())
        })
    };
    let mut ranked: Vec<_> = paths
        .iter()
        .filter_map(|path| Some((rank(path)?, path.as_str())))
        .collect();
    ranked.sort_by(|(a, x), (b, y)| {
        a.cmp(b)
            .then_with(|| x.len().cmp(&y.len()))
            .then_with(|| locale_compare(x, y))
    });
    ranked.into_iter().take(limit).map(|(_, path)| path).collect()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct FolderEntry {
    pub name: String,
    pub dir: bool,
}

/// The entries of one folder as the shell lists them: `d` or `f` and the name, each ended by a NUL.
pub fn folder_entries(listing: &str) -> Vec<FolderEntry> {
    let fields: Vec<&str> = listing.split('\0').collect();
    let (entries, _) = fields.as_chunks::<2>();
    entries
        .iter()
        .map(|[kind, name]| FolderEntry {
            name: name.to_string(),
            dir: *kind == "d",
        })
        .collect()
}

/// The first `max` items and how many were left out.
fn cap<T>(mut items: Vec<T>, max: usize) -> (Vec<T>, usize) {
    let more = items.len().saturating_sub(max);
    items.truncate(max);
    (items, more)
}

const MARKS_LIMIT: usize = 5000;
const FILES_LIMIT: usize = 4000;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Marks {
    /// By the whole path.
    pub marks: HashMap<String, FileStatus>,
    pub more: usize,
}

/// The marks of `git status --porcelain -z` in the repository `top`.
pub fn file_marks(top: &str, status: &str) -> Marks {
    let (entries, more) = cap(
        status
            .split('\0')
            .filter_map(|entry| entry.split_at_checked(3))
            .collect(),
        MARKS_LIMIT,
    );
    let mark = |letters: &str| match letters {
        "?? " => FileStatus::Added,
        _ if letters.contains('A') => FileStatus::Added,
        _ if letters.contains('U') => FileStatus::Conflicted,
        _ if letters.contains('D') => FileStatus::Deleted,
        _ => FileStatus::Modified,
    };
    let marks = entries
        .into_iter()
        .map(|(letters, path)| (format!("{}/{path}", top.trim()), mark(letters)));
    Marks {
        marks: marks.collect(),
        more,
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct RepoFiles {
    pub files: Vec<String>,
    pub more: usize,
}

fn listed<'a>(files: impl Iterator<Item = &'a str>) -> RepoFiles {
    let (files, more) = cap(files.filter(|file| !file.is_empty()).collect(), FILES_LIMIT);
    RepoFiles {
        files: files.into_iter().map(String::from).collect(),
        more,
    }
}

/// The files of `git ls-files -z`.
pub fn tracked_files(listing: &str) -> RepoFiles {
    listed(listing.split('\0'))
}

/// The files of a folder without git, as `find` lists them.
pub fn found_files(listing: &str) -> RepoFiles {
    listed(listing.lines().map(str::trim))
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct MarkdownDocument<'a> {
    pub body: &'a str,
    pub title: Option<&'a str>,
}

/// The properties between two `---` lines at the start, and what is after them.
fn front_matter(text: &str) -> Option<(&str, &str)> {
    let (first, rest) = text.split_once('\n')?;
    if first.trim_end() != "---" {
        return None;
    }
    let mut end = 0;
    for line in rest.split_inclusive('\n') {
        if line.trim_end() == "---" {
            return Some((&rest[..end], &rest[end + line.len()..]));
        }
        end += line.len();
    }
    None
}

fn unquoted(value: &str) -> &str {
    ['"', '\'']
        .into_iter()
        .find_map(|quote| value.strip_prefix(quote)?.strip_suffix(quote))
        .unwrap_or(value)
}

/// The text of the first heading.
pub fn heading(text: &str) -> Option<&str> {
    text.lines().find_map(|line| {
        let marked = line.trim_start_matches(' ');
        let title = marked.trim_start_matches('#');
        let (indent, level) = (line.len() - marked.len(), marked.len() - title.len());
        let title = title.strip_prefix([' ', '\t'])?.trim();
        let without_marks = title.trim_end_matches('#');
        let title = if without_marks.ends_with([' ', '\t']) {
            without_marks.trim_end()
        } else {
            title
        };
        (indent <= 3 && (1..=6).contains(&level) && !title.is_empty()).then_some(title)
    })
}

/// A document without the properties at its start, named by their title, else by its first heading.
pub fn markdown_document(text: &str) -> MarkdownDocument<'_> {
    let (properties, body) = front_matter(text).unwrap_or(("", text));
    let title = properties
        .lines()
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("title"))
        .map(|(_, title)| unquoted(title.trim()))
        .filter(|title| !title.is_empty());
    MarkdownDocument {
        body,
        title: title.or_else(|| heading(body)),
    }
}
