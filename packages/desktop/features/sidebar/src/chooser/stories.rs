//! Design stories (`--scene`) for the "Add project" folder chooser.

use std::collections::{HashMap, HashSet};

use vibest_api::types::{EnvironmentInfoKind, PageCursor};
use vibest_api::{DirectoryEntry, DirectoryPage, Older};
use vibest_kernel::App;
use vibest_state::folder_chooser::{DirState, HostOption, SuggestionsState};
use vibest_state::model::HERE;
use vibest_ui::stories::Story;

use super::{CHOOSER, Chooser, HOST_MENU, StoryData};

const LOCAL_ID: &str = "env-local";
const REMOTE_ID: &str = "env-devbox";
const OFFLINE_ID: &str = "env-studio";
const HOME: &str = "/Users/mira";

pub const STORIES: &[Story] = &[
    ("add-project", |app| open_story(app, Scene::Default)),
    ("add-project-deep", |app| open_story(app, Scene::Deep)),
    ("add-project-url", |app| open_story(app, Scene::Url)),
    ("add-project-denied", |app| open_story(app, Scene::Denied)),
    ("add-project-offline", |app| open_story(app, Scene::Offline)),
    ("add-project-eight", |app| open_story(app, Scene::EightComputers)),
    ("add-project-one", |app| open_story(app, Scene::OneComputer)),
    ("add-project-older-vibest", |app| open_story(app, Scene::OlderVibest)),
];

enum Scene {
    Default,
    Deep,
    Url,
    Denied,
    Offline,
    EightComputers,
    OneComputer,
    OlderVibest,
}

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

fn local_host() -> HostOption {
    HostOption {
        environment_id: LOCAL_ID.into(),
        label: HERE.into(),
        is_local: true,
        kind: EnvironmentInfoKind::Laptop,
        offline: None,
    }
}

fn devbox_host() -> HostOption {
    HostOption {
        environment_id: REMOTE_ID.into(),
        label: "devbox".into(),
        is_local: false,
        kind: EnvironmentInfoKind::Cloud,
        offline: None,
    }
}

fn studio_host() -> HostOption {
    HostOption {
        environment_id: OFFLINE_ID.into(),
        label: "studio".into(),
        is_local: false,
        kind: EnvironmentInfoKind::MacStudio,
        offline: Some("Cannot be reached"),
    }
}

fn host(id: &str, label: &str, kind: EnvironmentInfoKind, offline: Option<&'static str>) -> HostOption {
    HostOption {
        environment_id: id.into(),
        label: label.into(),
        is_local: false,
        kind,
        offline,
    }
}

fn eight_hosts() -> Vec<HostOption> {
    vec![
        studio_host(),
        host("env-workstation", "workstation", EnvironmentInfoKind::Desktop, None),
        host(
            "env-archive",
            "archive-box",
            EnvironmentInfoKind::Server,
            Some("Cannot be reached"),
        ),
        host("env-build", "build-linux", EnvironmentInfoKind::Linux, None),
        local_host(),
        host(
            "env-runner",
            "production-eu-west-runner",
            EnvironmentInfoKind::Server,
            None,
        ),
        devbox_host(),
        host("env-mini", "mac-mini", EnvironmentInfoKind::MacMini, None),
    ]
}

fn open_story(app: &mut App, scene: Scene) {
    app[&HOST_MENU].close();
    let hosts = match scene {
        Scene::OneComputer => vec![local_host()],
        Scene::Offline => vec![local_host(), devbox_host(), studio_host()],
        Scene::EightComputers => eight_hosts(),
        _ => vec![local_host(), devbox_host()],
    };
    let project_list = vec![
        format!("{HOME}/code/atlas"),
        format!("{HOME}/books/field-guide"),
        format!("{HOME}/code/ledger"),
    ];
    let projects: HashSet<String> = project_list.iter().cloned().collect();
    let parents = vec![format!("{HOME}/code"), format!("{HOME}/books")];

    let mut chooser = Chooser::new();
    chooser.story = Some(StoryData {
        hosts,
        projects: HashMap::from([(LOCAL_ID.into(), project_list)]),
    });

    let local = local_host();
    chooser
        .state
        .begin_host(&local, Some(&format!("{HOME}/code/atlas")), "");
    if matches!(scene, Scene::OlderVibest) {
        chooser.state.on_browse_unsupported(LOCAL_ID, Older::Here, Some(HOME));
        app[&CHOOSER] = Some(chooser);
        return;
    }
    chooser.state.on_suggestions(
        LOCAL_ID,
        SuggestionsState::Loaded(vec![
            format!("{HOME}/code/kiln"),
            format!("{HOME}/code/birdsong"),
            format!("{HOME}/books/almanac"),
            format!("{HOME}/code/harbor"),
        ]),
    );
    chooser.state.on_home_loaded(
        LOCAL_ID,
        DirectoryPage {
            cursor: PageCursor { next: None },
            directory: HOME.into(),
            user_home: HOME.into(),
            data: vec![
                dir("books"),
                dir("code"),
                dir("Desktop"),
                dir("Documents"),
                dir("Downloads"),
            ],
        },
        Some(&format!("{HOME}/code/atlas")),
        &projects,
        "",
    );
    chooser.state.on_dir_loaded(
        LOCAL_ID,
        &format!("{HOME}/code"),
        DirState::Loaded(vec![
            repo("atlas"),
            repo("birdsong"),
            dir("clients"),
            repo("compass"),
            repo("driftwood"),
            repo("harbor"),
            repo("kiln"),
        ]),
        &projects,
        "",
    );

    match scene {
        Scene::Default | Scene::Offline | Scene::EightComputers | Scene::OneComputer | Scene::OlderVibest => {}
        Scene::Deep => {
            chooser.state.on_suggestions(LOCAL_ID, SuggestionsState::Unsupported);
            chooser.state.on_dir_loaded(
                LOCAL_ID,
                &format!("{HOME}/code"),
                DirState::Loaded(vec![repo("atlas"), dir("clients"), repo("kiln")]),
                &projects,
                "",
            );
            chooser.state.on_dir_loaded(
                LOCAL_ID,
                &format!("{HOME}/code/clients"),
                DirState::Loaded(vec![dir("northwind-logistics")]),
                &projects,
                "",
            );
            chooser.state.on_dir_loaded(
                LOCAL_ID,
                &format!("{HOME}/code/clients/northwind-logistics"),
                DirState::Loaded(vec![dir("2026")]),
                &projects,
                "",
            );
            chooser.state.on_dir_loaded(
                LOCAL_ID,
                &format!("{HOME}/code/clients/northwind-logistics/2026"),
                DirState::Loaded(vec![dir("mobile")]),
                &projects,
                "",
            );
            chooser.state.on_dir_loaded(
                LOCAL_ID,
                &format!("{HOME}/code/clients/northwind-logistics/2026/mobile"),
                DirState::Loaded(vec![dir("apps")]),
                &projects,
                "",
            );
            chooser.state.on_dir_loaded(
                LOCAL_ID,
                &format!("{HOME}/code/clients/northwind-logistics/2026/mobile/apps"),
                DirState::Loaded(vec![repo("port-reader")]),
                &projects,
                "",
            );
            chooser
                .state
                .open_tree_row(&format!("h:{HOME}/code/clients"), &projects);
            chooser.state.mark = Some(format!(
                "h:{HOME}/code/clients/northwind-logistics/2026/mobile/apps/port-reader"
            ));
        }
        Scene::Url => {
            let url = "git@git.example.com:mira/tern.git";
            chooser.field.replace_text(url);
            chooser.state.on_text_changed(url, &projects, &parents);
        }
        Scene::Denied => {
            chooser.state.close_tree_row(&format!("h:{HOME}/code"));
            chooser.state.open_tree_row(&format!("h:{HOME}/Documents"), &projects);
            chooser.state.on_dir_loaded(
                LOCAL_ID,
                &format!("{HOME}/Documents"),
                DirState::Unreadable,
                &projects,
                "",
            );
            chooser.state.mark = Some(format!("h:{HOME}/Documents"));
        }
    }

    app[&CHOOSER] = Some(chooser);
}
