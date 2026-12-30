use super::*;
use vibest_api::types::PageCursor;

fn dir(name: &str) -> DirectoryEntry {
    DirectoryEntry {
        name: name.into(),
        repository: false,
    }
}

fn repo(name: &str) -> DirectoryEntry {
    DirectoryEntry {
        name: name.into(),
        repository: true,
    }
}

fn home_page(data: Vec<DirectoryEntry>) -> DirectoryPage {
    DirectoryPage {
        cursor: PageCursor { next: None },
        directory: "/Users/mira".into(),
        user_home: "/Users/mira".into(),
        data,
    }
}

fn local_host() -> HostOption {
    HostOption {
        environment_id: "env-local".into(),
        label: HERE.into(),
        is_local: true,
        kind: EnvironmentInfoKind::Laptop,
        offline: None,
    }
}

#[test]
fn recognizes_git_urls_and_extracts_repo_name() {
    assert!(is_git_url("https://github.com/vibest-dev/vibest.git"));
    assert!(is_git_url("git@git.example.com:mira/tern.git"));
    assert!(is_git_url("ssh://git@github.com/org/repo"));
    assert!(!is_git_url("har"));
    assert!(!is_git_url("~/code/kiln"));
    assert!(!is_git_url("https://github.com/"));

    assert_eq!(
        repo_name_from_url("git@git.example.com:mira/tern.git").as_deref(),
        Some("tern")
    );
    assert_eq!(
        repo_name_from_url("https://github.com/vibest-dev/vibest/").as_deref(),
        Some("vibest")
    );
}

#[test]
fn extracts_last_git_error_line() {
    let msg = "git clone git@example.com:a/b.git: Cloning into '/tmp/b'...\nfatal: repository not found\n";
    assert_eq!(
        clone_error_line(msg, "git@example.com:a/b.git"),
        "fatal: repository not found"
    );
    assert_eq!(
        clone_error_line("destination already exists", "https://example.com/a/b.git"),
        "destination already exists"
    );
}

#[test]
fn single_child_chain_opens_until_choice_or_repository() {
    let mut chooser = ChooserState::default();
    let projects = HashSet::new();
    chooser.begin_host(&local_host(), None, "");
    chooser.on_home_loaded("env-local", home_page(vec![dir("code")]), None, &projects, "");
    let fetch = chooser.toggle_tree_row("h:/Users/mira/code", &projects);
    assert_eq!(fetch, vec!["/Users/mira/code"]);
    let fetch = chooser.on_dir_loaded(
        "env-local",
        "/Users/mira/code",
        DirState::Loaded(vec![dir("harbour-and-sons")]),
        &projects,
        "",
    );
    assert_eq!(fetch, vec!["/Users/mira/code/harbour-and-sons"]);
    let fetch = chooser.on_dir_loaded(
        "env-local",
        "/Users/mira/code/harbour-and-sons",
        DirState::Loaded(vec![dir("websites")]),
        &projects,
        "",
    );
    assert_eq!(fetch, vec!["/Users/mira/code/harbour-and-sons/websites"]);
    let fetch = chooser.on_dir_loaded(
        "env-local",
        "/Users/mira/code/harbour-and-sons/websites",
        DirState::Loaded(vec![repo("marketing-site")]),
        &projects,
        "",
    );
    assert!(fetch.is_empty(), "stops at a repository");
    let lines = chooser.tree_lines(&projects);
    assert!(lines.iter().any(|l| matches!(
            l,
            TreeLine::Row(r) if r.path == "/Users/mira/code/harbour-and-sons/websites/marketing-site" && r.mark == RowMark::Repository
        )));
}

#[test]
fn typing_tilde_stays_in_home_and_never_opens_whole_disk() {
    let mut chooser = ChooserState::default();
    let projects = HashSet::new();
    chooser.begin_host(&local_host(), None, "");
    chooser.on_home_loaded("env-local", home_page(vec![dir("code")]), None, &projects, "");

    for typed in ["~", "~/"] {
        let fetch = chooser.on_text_changed(typed, &projects, &[]);
        assert!(fetch.is_empty(), "typing {typed:?} must not fetch anything");
        assert_eq!(chooser.mark.as_deref(), Some("h:/Users/mira"));
        let cache = chooser.cache().unwrap();
        assert!(!cache.dirs.contains_key("/"));
        assert!(!cache.dirs.contains_key("/Users"));
        assert!(!cache.open.contains("d:/"));
    }
}

#[test]
fn typed_path_walks_verified_parents_and_marks_prefix_match() {
    let mut chooser = ChooserState::default();
    let projects = HashSet::from(["/Users/mira/code/atlas".into()]);
    chooser.begin_host(&local_host(), Some("/Users/mira/code/atlas"), "");
    let initial = chooser.on_home_loaded(
        "env-local",
        home_page(vec![dir("code")]),
        Some("/Users/mira/code/atlas"),
        &projects,
        "",
    );
    assert_eq!(initial, vec!["/Users/mira/code"]);

    let fetch = chooser.on_text_changed("~/code/clients/northwind/port", &projects, &[]);
    assert!(
        fetch.is_empty(),
        "waits for /Users/mira/code before requesting clients or northwind"
    );
    let fetch = chooser.on_dir_loaded(
        "env-local",
        "/Users/mira/code",
        DirState::Loaded(vec![repo("atlas"), dir("clients")]),
        &projects,
        "~/code/clients/northwind/port",
    );
    assert_eq!(fetch, vec!["/Users/mira/code/clients"]);
    let fetch = chooser.on_dir_loaded(
        "env-local",
        "/Users/mira/code/clients",
        DirState::Loaded(vec![dir("northwind")]),
        &projects,
        "~/code/clients/northwind/port",
    );
    assert_eq!(fetch, vec!["/Users/mira/code/clients/northwind"]);
    let fetch = chooser.on_dir_loaded(
        "env-local",
        "/Users/mira/code/clients/northwind",
        DirState::Loaded(vec![repo("port-reader")]),
        &projects,
        "~/code/clients/northwind/port",
    );
    assert!(fetch.is_empty());
    assert_eq!(
        chooser.mark.as_deref(),
        Some("h:/Users/mira/code/clients/northwind/port-reader")
    );
    let action = chooser.action("~/code/clients/northwind/port", &projects, &[]).unwrap();
    assert_eq!(action.verb, ActionVerb::Add);
    assert_eq!(action.name, "port-reader");
    assert!(action.primary);
    assert!(action.enter_acts);
}

#[test]
fn typed_path_inside_repository_stops_without_reading_descendants() {
    let mut chooser = ChooserState::default();
    let projects = HashSet::from(["/Users/mira/code/atlas".into()]);
    chooser.begin_host(&local_host(), None, "");
    chooser.on_home_loaded("env-local", home_page(vec![dir("code")]), None, &projects, "");

    let fetch = chooser.on_text_changed("~/code/atlas/src/module", &projects, &[]);
    assert_eq!(fetch, vec!["/Users/mira/code"]);
    assert!(!chooser.cache().unwrap().dirs.contains_key("/Users/mira/code/atlas"));
    assert!(!chooser.cache().unwrap().dirs.contains_key("/Users/mira/code/atlas/src"));

    let fetch = chooser.on_dir_loaded(
        "env-local",
        "/Users/mira/code",
        DirState::Loaded(vec![repo("atlas")]),
        &projects,
        "~/code/atlas/src/module",
    );
    assert!(fetch.is_empty(), "must never read inside a repository or project");
    assert!(!chooser.cache().unwrap().dirs.contains_key("/Users/mira/code/atlas"));
    assert!(!chooser.cache().unwrap().dirs.contains_key("/Users/mira/code/atlas/src"));
    assert_eq!(chooser.mark.as_deref(), Some("h:/Users/mira/code/atlas"));
    assert_eq!(
        chooser.say.as_deref(),
        Some("~/code/atlas/src/module is part of atlas.")
    );
}

#[test]
fn typed_path_and_tab_use_canonical_case_spelling() {
    let mut chooser = ChooserState::default();
    let projects = HashSet::new();
    chooser.begin_host(&local_host(), None, "");
    chooser.on_home_loaded("env-local", home_page(vec![dir("GitHub")]), None, &projects, "");

    let fetch = chooser.on_text_changed("~/github/vibest", &projects, &[]);
    assert_eq!(fetch, vec!["/Users/mira/GitHub"]);
    let cache = chooser.cache().unwrap();
    assert!(!cache.dirs.contains_key("/Users/mira/github"));
    assert!(cache.dirs.contains_key("/Users/mira/GitHub"));

    let fetch = chooser.on_dir_loaded(
        "env-local",
        "/Users/mira/GitHub",
        DirState::Loaded(vec![repo("vibest")]),
        &projects,
        "~/github/vibest",
    );
    assert!(fetch.is_empty());
    assert_eq!(chooser.mark.as_deref(), Some("h:/Users/mira/GitHub/vibest"));
    let lines = chooser.tree_lines(&projects);
    assert!(
        lines
            .iter()
            .any(|l| matches!(l, TreeLine::Row(r) if r.key == "h:/Users/mira/GitHub/vibest"))
    );

    let (done, fetch) = chooser.tab_complete("~/github/vib", &projects, &[]).unwrap();
    assert_eq!(done, "~/GitHub/vibest");
    assert!(fetch.is_empty());
    assert_eq!(chooser.mark.as_deref(), Some("h:/Users/mira/GitHub/vibest"));
}

#[test]
fn local_mac_only_for_this_computer_on_macos() {
    let mut chooser = ChooserState::default();
    chooser.begin_host(&local_host(), None, "");
    assert_eq!(chooser.is_local_mac(), cfg!(target_os = "macos"));

    for kind in [
        EnvironmentInfoKind::MacMini,
        EnvironmentInfoKind::MacStudio,
        EnvironmentInfoKind::Linux,
        EnvironmentInfoKind::Cloud,
        EnvironmentInfoKind::Server,
        EnvironmentInfoKind::Laptop,
        EnvironmentInfoKind::Desktop,
    ] {
        let remote = HostOption {
            environment_id: "env-remote".into(),
            label: "remote".into(),
            is_local: false,
            kind,
            offline: None,
        };
        chooser.begin_host(&remote, None, "");
        assert!(!chooser.is_local_mac());
    }
}

#[test]
fn hides_dotfiles_until_dot_is_typed() {
    let mut chooser = ChooserState::default();
    let projects = HashSet::new();
    chooser.begin_host(&local_host(), None, "");
    chooser.on_home_loaded(
        "env-local",
        home_page(vec![repo(".dotfiles"), dir("code")]),
        None,
        &projects,
        "",
    );
    let visible = chooser.tree_lines(&projects);
    assert!(
        !visible
            .iter()
            .any(|l| matches!(l, TreeLine::Row(r) if r.name == ".dotfiles"))
    );
    chooser.on_text_changed("~/.dot", &projects, &[]);
    assert_eq!(chooser.mark.as_deref(), Some("h:/Users/mira/.dotfiles"));
}

#[test]
fn plain_folder_action_is_outlined_and_warns_about_child_repos() {
    let mut chooser = ChooserState::default();
    let projects = HashSet::new();
    chooser.begin_host(&local_host(), None, "");
    chooser.on_home_loaded("env-local", home_page(vec![dir("code")]), None, &projects, "");
    chooser.on_dir_loaded(
        "env-local",
        "/Users/mira/code",
        DirState::Loaded(vec![repo("a"), repo("b")]),
        &projects,
        "",
    );
    chooser.mark = Some("h:/Users/mira/code".into());
    let action = chooser.action("", &projects, &[]).unwrap();
    assert_eq!(action.verb, ActionVerb::Add);
    assert!(!action.primary);
    assert!(!action.enter_acts);
    assert_eq!(
        action.note.as_deref(),
        Some("The 2 Git repositories in it become one project.")
    );
}

#[test]
fn url_mode_offers_project_parents_or_default_code_dir() {
    let mut chooser = ChooserState::default();
    let projects = HashSet::new();
    chooser.begin_host(&local_host(), None, "");
    chooser.on_home_loaded("env-local", home_page(vec![dir("code")]), None, &projects, "");
    let url = "git@git.example.com:mira/tern.git";
    chooser.on_text_changed(url, &projects, &[]);
    let near = chooser.near_rows(url, &projects, &[]);
    assert_eq!(near.len(), 1);
    assert_eq!(near[0].path, "/Users/mira/code/tern");
    assert_eq!(near[0].name, "~/code/tern");

    let parents = vec!["/Users/mira/work".into(), "/Users/mira/books".into()];
    chooser.on_text_changed(url, &projects, &parents);
    let near = chooser.near_rows(url, &projects, &parents);
    assert_eq!(near[0].path, "/Users/mira/work/tern");
    assert_eq!(near[1].path, "/Users/mira/books/tern");
    let action = chooser.action(url, &projects, &parents).unwrap();
    assert_eq!(action.verb, ActionVerb::Clone);
    assert_eq!(action.name, "tern");
    assert!(action.enter_acts);
}

#[test]
fn unreadable_folder_disables_add_and_shows_inline_note() {
    let mut chooser = ChooserState::default();
    let projects = HashSet::new();
    chooser.begin_host(&local_host(), None, "");
    chooser.on_home_loaded("env-local", home_page(vec![dir("Documents")]), None, &projects, "");
    chooser.toggle_tree_row("h:/Users/mira/Documents", &projects);
    chooser.on_dir_loaded(
        "env-local",
        "/Users/mira/Documents",
        DirState::Unreadable,
        &projects,
        "",
    );
    let lines = chooser.tree_lines(&projects);
    assert!(lines.iter().any(|l| matches!(
        l,
        TreeLine::Note {
            note: FolderNote::Unreadable,
            ..
        }
    )));
    chooser.mark = Some("h:/Users/mira/Documents".into());
    let action = chooser.action("", &projects, &[]).unwrap();
    assert!(action.target.is_none());
}

#[test]
fn find_filters_likely_repos_and_shown_tree_folders() {
    let mut chooser = ChooserState::default();
    let projects = HashSet::new();
    chooser.begin_host(&local_host(), None, "");
    chooser.on_suggestions(
        "env-local",
        SuggestionsState::Loaded(vec!["/Users/mira/code/harbor".into()]),
    );
    chooser.on_home_loaded("env-local", home_page(vec![dir("code")]), None, &projects, "");
    chooser.toggle_tree_row("h:/Users/mira/code", &projects);
    chooser.on_dir_loaded(
        "env-local",
        "/Users/mira/code",
        DirState::Loaded(vec![dir("harbour-and-sons"), repo("orchard")]),
        &projects,
        "",
    );
    let hits = chooser.find_rows("har", &projects);
    let names: Vec<&str> = hits.iter().map(|r| r.name.as_str()).collect();
    assert_eq!(names, vec!["harbor", "harbour-and-sons", "orchard"]);
}

#[test]
fn tab_completes_common_prefix_and_appends_slash_for_plain_folder() {
    let mut chooser = ChooserState::default();
    let projects = HashSet::new();
    chooser.begin_host(&local_host(), None, "");
    chooser.on_home_loaded(
        "env-local",
        home_page(vec![dir("code"), dir("configs")]),
        None,
        &projects,
        "",
    );
    let (done, _) = chooser.tab_complete("~/c", &projects, &[]).unwrap();
    assert_eq!(done, "~/co");
    let (done, _) = chooser.tab_complete("~/cod", &projects, &[]).unwrap();
    assert_eq!(done, "~/code/");
}

#[test]
fn older_vibest_shows_update_note_and_accepts_typed_path_or_url() {
    let mut chooser = ChooserState::default();
    let projects = HashSet::from(["/work/existing".into()]);
    chooser.begin_host(&local_host(), None, "");
    chooser.on_browse_unsupported("env-local", Older::Here, Some("/Users/mira"));

    assert_eq!(
        chooser.browse_unsupported_note(),
        Some(format!("Update Vibest on {HERE_WITHIN} to browse its folders."))
    );
    assert!(chooser.tree_lines(&projects).is_empty());

    let fetch = chooser.on_text_changed("/work/kiln", &projects, &[]);
    assert!(fetch.is_empty());
    let action = chooser.action("/work/kiln", &projects, &[]).unwrap();
    assert_eq!(action.verb, ActionVerb::Add);
    assert_eq!(action.name, "kiln");
    assert_eq!(action.target, Some(ActionTarget::Dir("/work/kiln".into())));
    assert!(action.primary);
    assert!(action.enter_acts);

    let tilde = chooser.action("~/code/kiln", &projects, &[]).unwrap();
    assert_eq!(tilde.target, Some(ActionTarget::Dir("/Users/mira/code/kiln".into())));
    assert!(tilde.enter_acts);

    let existing = chooser.action("/work/existing", &projects, &[]).unwrap();
    assert_eq!(existing.verb, ActionVerb::Open);
    assert_eq!(existing.target, Some(ActionTarget::Dir("/work/existing".into())));

    let root = chooser.action("/", &projects, &[]).unwrap();
    assert!(root.target.is_none());
    assert!(root.refused);

    let devbox = HostOption {
        environment_id: "env-devbox".into(),
        label: "devbox".into(),
        is_local: false,
        kind: EnvironmentInfoKind::Cloud,
        offline: None,
    };
    chooser.begin_host(&devbox, None, "");
    chooser.on_browse_unsupported("env-devbox", Older::There, None);
    assert_eq!(
        chooser.browse_unsupported_note().as_deref(),
        Some("Update Vibest on devbox to browse its folders.")
    );
    let remote_tilde = chooser.action("~/code/kiln", &projects, &[]).unwrap();
    assert!(remote_tilde.target.is_none());
    assert_eq!(
        remote_tilde.note.as_deref(),
        Some("Enter the full path on devbox, starting with /.")
    );

    let url = "git@git.example.com:mira/tern.git";
    let clone = chooser.action(url, &projects, &[]).unwrap();
    assert_eq!(clone.verb, ActionVerb::Clone);
    assert_eq!(clone.name, "tern");
    assert_eq!(clone.target, Some(ActionTarget::DefaultClone));
    assert!(clone.enter_acts);

    // Local 0.0.11 forwarding to a remote computer blames this computer, not the remote one.
    chooser.on_browse_unsupported("env-devbox", Older::Here, None);
    assert_eq!(
        chooser.browse_unsupported_note(),
        Some(format!("Update Vibest on {HERE_WITHIN} to browse its folders."))
    );
}

#[test]
fn hides_near_section_when_nothing_to_suggest() {
    let mut chooser = ChooserState::default();
    let empty = HashSet::new();
    let one = HashSet::from(["/Users/mira/code/atlas".into()]);
    chooser.begin_host(&local_host(), None, "");
    chooser.on_home_loaded("env-local", home_page(vec![dir("code")]), None, &empty, "");

    assert!(!chooser.list("", &one, &[]).shows_near);

    chooser.on_suggestions("env-local", SuggestionsState::Loaded(vec![]));
    assert!(!chooser.list("", &empty, &[]).shows_near);
    assert!(!chooser.list("", &one, &[]).shows_near);
    assert!(chooser.list("https://github.com/org/repo.git", &empty, &[]).shows_near);

    chooser.on_suggestions(
        "env-local",
        SuggestionsState::Loaded(vec!["/Users/mira/code/atlas".into()]),
    );
    assert!(!chooser.list("", &one, &[]).shows_near);

    chooser.on_suggestions(
        "env-local",
        SuggestionsState::Loaded(vec!["/Users/mira/code/kiln".into()]),
    );
    assert!(!chooser.list("", &empty, &[]).shows_near);
    assert!(chooser.list("", &one, &[]).shows_near);
}

#[test]
fn sort_hosts_puts_local_first_then_reachable_then_offline_by_name() {
    let option = |id: &str, label: &str, is_local: bool, offline: Option<&'static str>| HostOption {
        environment_id: id.into(),
        label: label.into(),
        is_local,
        kind: EnvironmentInfoKind::Server,
        offline,
    };
    let mut list = vec![
        option("env-5", "studio", false, Some("Cannot be reached")),
        option("env-4", "workstation", false, None),
        option("env-6", "archive-box", false, Some("Cannot be reached")),
        option("env-2", "Build-Linux", false, None),
        option("env-1", HERE, true, None),
        option("env-3", "devbox", false, None),
    ];
    sort_hosts(&mut list);
    let labels: Vec<&str> = list.iter().map(|h| h.label.as_str()).collect();
    assert_eq!(
        labels,
        vec![HERE, "Build-Linux", "devbox", "workstation", "archive-box", "studio"]
    );
}
