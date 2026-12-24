//! The Files page, on a machine whose folder is played from memory.

use std::sync::atomic::Ordering;
use std::time::Duration;

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, Entity, TestAppContext, WindowHandle};
use vibest_desktop::exec::{Command, Exec, Output};
use vibest_desktop::store::Store;
use vibest_desktop::ui::panel::files::link;
use vibest_state::panel_tabs::PanelTab;

use crate::{click, counted, frame, no_start, open_with, press, snapshot_of, until, with_screens};

const OTHER: &str = "project-h/quiet";

const FILES: [(&str, &str); 5] = [
    ("README.md", "# Cards\n\nA *deck* of cards.\n"),
    ("data.bin", "a\0b"),
    (
        "logo.svg",
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"8\" height=\"8\"/>",
    ),
    ("notes.txt", "To do\n"),
    ("src/main.rs", "fn main() {}\n"),
];

/// A repository at `/work`: `src/main.rs` is changed and `notes.txt` is new.
fn answer(command: &Command) -> Output {
    let argv: Vec<&str> = command.argv.iter().map(String::as_str).collect();
    let said = |text: String| Output {
        code: Some(0),
        stdout: text.into_bytes(),
        ..Output::default()
    };
    match argv.as_slice() {
        ["sh", "-c", _, "files", "/work" | "/work/"] => {
            let files = FILES.iter().filter(|(path, _)| !path.contains('/'));
            let files: String = files.map(|(path, _)| format!("f\0{path}\0")).collect();
            said(format!("d\0src\0{files}"))
        }
        ["sh", "-c", _, "files", "/work/src"] => said("f\0main.rs\0".into()),
        ["sh", "-c", _, "files", path] => match FILES.iter().find(|(name, _)| *path == format!("/work/{name}")) {
            Some((_, text)) => said(text.to_string()),
            None => Output {
                code: Some(3),
                ..Output::default()
            },
        },
        ["git", .., "rev-parse", "--show-toplevel"] => said("/work\n".into()),
        argv if argv.contains(&"status") => said(" M src/main.rs\0?? notes.txt\0".into()),
        argv if argv.contains(&"ls-files") => said(FILES.map(|(path, _)| format!("{path}\0")).concat()),
        _ => Output::default(),
    }
}

fn open_files(cx: &mut TestAppContext) -> (WindowHandle<Root>, Entity<Store>) {
    open_files_on(cx, Exec::fake(answer))
}

fn open_files_on(cx: &mut TestAppContext, exec: Exec) -> (WindowHandle<Root>, Entity<Store>) {
    let snapshot = snapshot_of("focus");
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_with(cx, &vibestd, snapshot, no_start(), exec);
    store.update(cx, |store, cx| store.show_tab(PanelTab::Files, cx));
    shows(cx, window, "file-src");
    (window, store)
}

fn shows(cx: &mut TestAppContext, window: WindowHandle<Root>, id: &'static str) {
    until(cx, window, |window| window.try_find(id).is_some());
}

#[gpui_kit::test]
fn without_an_open_file_it_lists_what_is_changed(cx: &mut TestAppContext) {
    let (window, store) = open_files(cx);
    shows(cx, window, "changed-src/main.rs");
    shows(cx, window, "changed-notes.txt");
    click(cx, window, "changed-src/main.rs");
    shows(cx, window, "file-code");
    // The folder it is in opened with it.
    shows(cx, window, "file-src/main.rs");
    let path = store.read_with(cx, |store, _| {
        store.panel().visible_file().map(|file| file.path.clone())
    });
    assert_eq!(path.as_deref(), Some("/work/src/main.rs"));
}

#[gpui_kit::test]
fn the_tree_opens_folders_and_shows_each_kind_of_file(cx: &mut TestAppContext) {
    let (window, _) = open_files(cx);
    click(cx, window, "file-src");
    for (row, kind) in [
        ("file-src/main.rs", "file-code"),
        ("file-README.md", "file-document"),
        ("file-logo.svg", "file-image"),
        ("file-data.bin", "file-message"),
    ] {
        shows(cx, window, row);
        click(cx, window, row);
        shows(cx, window, kind);
    }
    click(cx, window, "files-collapse-all");
    until(cx, window, |window| window.try_find("file-src/main.rs").is_none());
}

#[gpui_kit::test]
fn a_link_in_a_terminal_opens_its_file_at_the_line(cx: &mut TestAppContext) {
    let (window, store) = open_files_on(
        cx,
        Exec::fake(|command| match command.argv.iter().any(|arg| arg == "README.md") {
            true => {
                assert_eq!(command.cwd.as_deref(), Some("/work"));
                Output {
                    code: Some(0),
                    stdout: b"2\0text\0/work/README.md".into(),
                    ..Output::default()
                }
            }
            false => answer(command),
        }),
    );
    cx.update_window(window.into(), |_, window, cx| {
        link::open(&store, None, Some("/work"), "README.md:3", window, cx);
    })
    .unwrap();
    // The source has the line, the document does not.
    shows(cx, window, "file-code");
    let path = store.read_with(cx, |store, _| {
        store.panel().visible_file().map(|file| file.path.clone())
    });
    assert_eq!(path.as_deref(), Some("/work/README.md"));
}

#[gpui_kit::test]
fn markdown_shows_its_source_and_the_tree_hides(cx: &mut TestAppContext) {
    let (window, _) = open_files(cx);
    click(cx, window, "file-README.md");
    shows(cx, window, "files-md-Source");
    click(cx, window, "files-md-Source");
    shows(cx, window, "file-code");
    click(cx, window, "files-more-actions");
    frame(cx, window);
    press(cx, window, "down");
    press(cx, window, "enter");
    shows(cx, window, "file-document");
    click(cx, window, "files-toggle-tree");
    until(cx, window, |window| window.try_find("file-src").is_none());
}

/// Searches for `main`.
fn search(cx: &mut TestAppContext, window: WindowHandle<Root>) {
    click(cx, window, "files-search");
    frame(cx, window);
    cx.update_window(window.into(), |_, window, cx| window.input("main", cx))
        .unwrap();
    shows(cx, window, "filter-src/main.rs");
}

#[gpui_kit::test]
fn an_open_search_goes_on_in_the_next_project(cx: &mut TestAppContext) {
    let (exec, listed) = counted(answer, |command| command.argv.iter().any(|arg| arg == "ls-files"));
    let (window, store) = open_files_on(cx, exec);
    search(cx, window);
    let before = listed.load(Ordering::Relaxed);
    click(cx, window, OTHER);
    store.update(cx, |store, cx| store.show_tab(PanelTab::Files, cx));
    until(cx, window, |_| listed.load(Ordering::Relaxed) > before);
    shows(cx, window, "filter-src/main.rs");
}

#[gpui_kit::test]
fn the_names_are_not_read_any_more_after_the_search(cx: &mut TestAppContext) {
    let (exec, listed) = counted(answer, |command| command.argv.iter().any(|arg| arg == "ls-files"));
    let (window, _) = open_files_on(cx, exec);
    search(cx, window);
    let before = listed.load(Ordering::Relaxed);
    click(cx, window, "files-refresh");
    until(cx, window, |_| listed.load(Ordering::Relaxed) > before);
    click(cx, window, "files-filter-clear");
    shows(cx, window, "file-src");
    let before = listed.load(Ordering::Relaxed);
    click(cx, window, "files-refresh");
    cx.executor().advance_clock(Duration::from_secs(120));
    frame(cx, window);
    assert_eq!(listed.load(Ordering::Relaxed), before);
}

#[gpui_kit::test]
fn a_found_file_has_the_menu_of_the_tree(cx: &mut TestAppContext) {
    let (window, _) = open_files(cx);
    search(cx, window);
    cx.update_window(window.into(), |_, window, cx| {
        window.right_click("filter-src/main.rs", cx)
    })
    .unwrap();
    shows(cx, window, "popup-menu");
    // Open, then Copy relative path.
    press(cx, window, "down");
    press(cx, window, "down");
    press(cx, window, "enter");
    let copied = cx.read_from_clipboard().and_then(|item| item.text());
    assert_eq!(copied.as_deref(), Some("src/main.rs"));
}

#[gpui_kit::test]
fn a_search_finds_a_file_by_its_name(cx: &mut TestAppContext) {
    let (window, _) = open_files(cx);
    search(cx, window);
    until(cx, window, |window| window.try_find("filter-README.md").is_none());
    press(cx, window, "enter");
    shows(cx, window, "file-code");
}

#[gpui_kit::test]
fn the_arrows_go_through_what_a_search_found(cx: &mut TestAppContext) {
    let (window, store) = open_files(cx);
    click(cx, window, "files-search");
    frame(cx, window);
    cx.update_window(window.into(), |_, window, cx| window.input("m", cx))
        .unwrap();
    // Under src/main.rs, whose name begins with it.
    shows(cx, window, "filter-README.md");
    press(cx, window, "down");
    press(cx, window, "enter");
    let open = store.read_with(cx, |store, _| {
        store.panel().visible_file().map(|file| file.path.clone())
    });
    assert_eq!(open.as_deref(), Some("/work/README.md"));
}

#[gpui_kit::test]
fn the_keyboard_walks_the_folders_of_the_path(cx: &mut TestAppContext) {
    let (window, _) = open_files(cx);
    search(cx, window);
    press(cx, window, "enter");
    shows(cx, window, "file-code");
    click(cx, window, ("file-path-part", 2_usize));
    shows(cx, window, "file-path-/work/src/main.rs");
    let keys = |cx: &mut TestAppContext, keys: &[&str]| {
        for key in keys {
            press(cx, window, key);
        }
    };
    // The way up comes first, and the folders before the files.
    keys(cx, &["down", "enter"]);
    shows(cx, window, "file-path-/work/README.md");
    keys(cx, &["down", "enter"]);
    shows(cx, window, "file-path-/work/src/main.rs");
    keys(cx, &["down", "down", "enter"]);
    until(cx, window, |window| window.try_find("file-path-up").is_none());
}

#[gpui_kit::test]
fn an_image_opens_over_the_window_and_zooms(cx: &mut TestAppContext) {
    let (window, _) = open_files(cx);
    click(cx, window, "file-logo.svg");
    shows(cx, window, "file-image");
    click(cx, window, "file-image");
    shows(cx, window, "image-fit");
    click(cx, window, "image-zoom-in");
    until(cx, window, |window| window.find("image-fit").label() == Some("150%"));
    click(cx, window, "image-close");
    until(cx, window, |window| window.try_find("image-fit").is_none());
}
