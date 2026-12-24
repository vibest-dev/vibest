//! The panel and its pages.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{App, AppContext as _, Entity, TestAppContext, WindowHandle, WindowVisibility};
use serde_json::{Value, json};
use vibest_desktop::exec::{Command, Exec, Output};
use vibest_desktop::fake::FakeVibestd;
use vibest_desktop::live::Snapshot;
use vibest_desktop::settings::{self, Helpers};
use vibest_desktop::store::{Store, pane_of};
use vibest_desktop::ui::overlay::peek;
use vibest_state::groups::group_agents;
use vibest_state::model::{Session, environment_place};
use vibest_state::panel_data::folder_unavailable;
use vibest_state::panel_tabs::PanelTab;

use crate::{
    click, fixture, frame, groups_of, no_start, open_on, open_window, open_with, press, read_of, snapshot_from,
    snapshot_of, tab, until, with_screens,
};

const DEFAULT: [PanelTab; 3] = [PanelTab::Overview, PanelTab::Agents, PanelTab::Issues];

fn open_tabs(store: &Entity<Store>, cx: &App) -> Vec<PanelTab> {
    store.read(cx).panel().open.clone()
}

/// Opens Notes, the first tab the menu offers, from the keyboard.
fn add_notes(cx: &mut TestAppContext, window: WindowHandle<Root>) {
    click(cx, window, "panel-add");
    frame(cx, window);
    press(cx, window, "down");
    press(cx, window, "enter");
    frame(cx, window);
}

#[gpui_kit::test]
fn a_tab_opens_from_the_menu_and_closes_and_each_project_keeps_its_own(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let [first, second] = [0, 1].map(|at| groups_of(&snapshot)[at].key.clone());
    let vibestd = with_screens(&snapshot);
    vibestd.data().answers.insert(NOTES.into(), json!("# Plan"));
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    add_notes(cx, window);
    let with_notes = [&DEFAULT[..], &[PanelTab::Notes]].concat();
    cx.read(|cx| assert_eq!(open_tabs(&store, cx), with_notes));
    click(cx, window, format!("project-{second}"));
    cx.read(|cx| assert_eq!(open_tabs(&store, cx), DEFAULT));
    click(cx, window, format!("project-{first}"));
    cx.read(|cx| assert!(store.read(cx).shows(PanelTab::Notes)));
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.hover("tab-notes", cx);
        window.render_frame(cx);
        window.click("tab-notes-close", cx);
        window.render_frame(cx);
        assert!(window.try_find("tab-notes").is_none());
        assert_eq!(open_tabs(&store, cx), DEFAULT);
    })
    .unwrap();
}

#[gpui_kit::test]
fn a_dragged_tab_takes_the_place_of_the_one_under_the_pointer(cx: &mut TestAppContext) {
    let (window, store) = open_window(cx, snapshot_of("machines"));
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        let [agents, issues] = ["tab-agents", "tab-issues"].map(|tab| window.find(tab).bounds().center());
        window.drag(issues, agents, cx);
        window.render_frame(cx);
        assert_eq!(
            open_tabs(&store, cx),
            [PanelTab::Overview, PanelTab::Issues, PanelTab::Agents]
        );
        assert!(window.find("tab-issues").bounds().left() < window.find("tab-agents").bounds().left());
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_keyboard_chooses_a_tab_and_closes_the_one_shown(cx: &mut TestAppContext) {
    let (window, store) = open_window(cx, snapshot_of("machines"));
    click(cx, window, "tab-agents");
    frame(cx, window);
    press(cx, window, "right");
    press(cx, window, "enter");
    frame(cx, window);
    cx.read(|cx| assert!(store.read(cx).shows(PanelTab::Issues)));
    press(cx, window, "cmd-w");
    frame(cx, window);
    cx.read(|cx| assert_eq!(open_tabs(&store, cx), DEFAULT[..2]));
}

const NOTES: &str = "GET /api/fs/read";

#[gpui_kit::test]
fn notes_shows_the_projects_notes_or_that_there_are_none(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let vibestd = with_screens(&snapshot);
    vibestd.data().answers.insert(NOTES.into(), json!("# Plan"));
    let (window, _) = open_on(cx, &vibestd, snapshot, no_start());
    add_notes(cx, window);
    until(cx, window, |window| window.try_find("notes").is_some());
    let none = json!({ "_tag": "FileNotFound", "message": "no such file" });
    vibestd.data().answers.insert(NOTES.into(), none);
    click(cx, window, "tab-agents");
    click(cx, window, "tab-notes");
    until(cx, window, |window| window.try_find("notes").is_none());
}

#[gpui_kit::test]
fn the_issues_tab_shows_the_board_and_switches_to_the_list(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let key = groups_of(&snapshot)[0].key.clone();
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click(format!("project-{key}"), cx);
        window.click("tab-issues", cx);
        window.render_frame(cx);
        assert!(window.try_find("issues-view").is_some());
        window.click("issues-view", cx);
        window.render_frame(cx);
        assert!(window.try_find("issues-view").is_some());
    })
    .unwrap();
}

/// A project of the focus fixture with three issues in progress.
const CARDS: &str = "prj_00000000000bFixtureFixture";

/// Opens its Issues, on a vibestd that takes a change of the first one; gives the ids of the three.
fn open_issues(cx: &mut TestAppContext) -> (WindowHandle<Root>, FakeVibestd, Vec<String>) {
    let snapshot = snapshot_of("focus");
    let groups = groups_of(&snapshot);
    let group = groups
        .iter()
        .find(|group| group.members[0].project.id() == CARDS)
        .unwrap();
    let environment_id = group.members[0].place.environment_id.clone();
    let mut issues = snapshot.issues[&(environment_id, CARDS.to_string())].clone();
    issues.sort_by_key(|issue| issue.number);
    let ids: Vec<String> = issues.iter().map(|issue| issue.issue_id.to_string()).collect();
    let vibestd = with_screens(&snapshot);
    let change = format!("PATCH /api/issue/{}", ids[0]);
    vibestd
        .data()
        .answers
        .insert(change, serde_json::to_value(&issues[0]).unwrap());
    let project = format!("project-{}", group.key);
    let (window, _) = open_on(cx, &vibestd, snapshot, no_start());
    click(cx, window, project);
    click(cx, window, "tab-issues");
    frame(cx, window);
    (window, vibestd, ids)
}

/// The issues of these on screen.
fn shown(cx: &mut TestAppContext, window: WindowHandle<Root>, ids: &[String]) -> Vec<bool> {
    frame(cx, window);
    cx.update_window(window.into(), |_, window, _| {
        let shown = |id: &String| window.try_find(format!("issue-{id}")).is_some();
        ids.iter().map(shown).collect()
    })
    .unwrap()
}

fn write(cx: &mut TestAppContext, window: WindowHandle<Root>, text: &str) {
    cx.update_window(window.into(), |_, window, cx| window.input(text, cx))
        .unwrap();
}

#[gpui_kit::test]
fn issues_are_found_by_their_words_and_their_status(cx: &mut TestAppContext) {
    let (window, _vibestd, ids) = open_issues(cx);
    assert_eq!(shown(cx, window, &ids), [true, true, true]);
    click(cx, window, "issues-search");
    write(cx, window, "issue 2");
    assert_eq!(shown(cx, window, &ids), [false, true, false]);
    click(cx, window, "issues-clear");
    assert_eq!(shown(cx, window, &ids), [true, true, true]);
    click(cx, window, "issues-column-in_progress");
    assert_eq!(shown(cx, window, &ids), [false, false, false]);
    click(cx, window, "issues-column-in_progress");
    assert_eq!(shown(cx, window, &ids), [true, true, true]);
    // The first status is in review, and none of them is.
    click(cx, window, "issues-filter");
    frame(cx, window);
    press(cx, window, "down");
    press(cx, window, "enter");
    assert_eq!(shown(cx, window, &ids), [false, false, false]);
    until(cx, window, |window| window.try_find("issues-none").is_some());
}

#[gpui_kit::test]
fn each_project_has_its_own_search_for_issues(cx: &mut TestAppContext) {
    let (window, _vibestd, ids) = open_issues(cx);
    let searched = |cx: &mut TestAppContext| {
        frame(cx, window);
        cx.update_window(window.into(), |_, window, _| window.try_find("issues-found").is_some())
            .unwrap()
    };
    click(cx, window, "issues-search");
    write(cx, window, "issue 2");
    click(cx, window, "project-h/focus");
    click(cx, window, "tab-issues");
    assert!(!searched(cx));
    click(cx, window, "project-h/cards");
    assert!(searched(cx));
    assert_eq!(shown(cx, window, &ids), [false, true, false]);
}

#[gpui_kit::test]
fn an_issue_with_only_a_link_opens_it(cx: &mut TestAppContext) {
    let mut state = fixture("focus");
    let issue = &mut state["issues"].as_object_mut().unwrap().values_mut().next().unwrap()[1];
    issue["sessions"] = json!([]);
    issue["artifacts"] = json!(["https://example.com/plan"]);
    let card = format!("issue-{}", issue["issueId"].as_str().unwrap());
    let (window, _) = open_window(cx, snapshot_from(&state));
    click(cx, window, "project-h/cards");
    click(cx, window, "tab-issues");
    click(cx, window, card);
    assert_eq!(cx.opened_url().as_deref(), Some("https://example.com/plan"));
}

#[gpui_kit::test]
fn an_issue_gets_another_status_and_another_title(cx: &mut TestAppContext) {
    let (window, vibestd, ids) = open_issues(cx);
    let change = format!("PATCH /api/issue/{}", ids[0]);
    let changes = || -> Vec<Value> {
        let asked = vibestd.asked(&change).into_iter();
        asked.map(|request| request.body.unwrap()).collect()
    };
    click(cx, window, format!("issue-status-{}", ids[0]));
    frame(cx, window);
    press(cx, window, "down");
    press(cx, window, "enter");
    frame(cx, window);
    assert_eq!(changes(), [json!({ "status": "in_review" })]);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.right_click(format!("issue-{}", ids[0]), cx);
    })
    .unwrap();
    frame(cx, window);
    press(cx, window, "down");
    press(cx, window, "down");
    press(cx, window, "enter");
    frame(cx, window);
    write(cx, window, "Cut the film");
    press(cx, window, "enter");
    frame(cx, window);
    assert_eq!(changes()[1..], [json!({ "title": "Cut the film" })]);
}

#[gpui_kit::test]
fn an_artifact_on_a_machine_whose_files_cannot_be_read_does_not_open(cx: &mut TestAppContext) {
    let mut state = fixture("machines");
    // vibest reaches the machine, and herdr-core does not show it.
    state["steps"][0]["inventory"]["data"][0]["here"] = json!([]);
    let groups = groups_of(&snapshot_from(&state));
    let away = groups.iter().find(|group| group.label == "tool").unwrap();
    let member = &away.members[0];
    let mut issue = fixture("focus")["issues"].as_object().unwrap().values().next().unwrap()[0].clone();
    issue["projectId"] = member.project.id().into();
    issue["sessions"] = json!([]);
    issue["artifacts"] = json!(["artifacts/report.pdf"]);
    let card = format!("issue-{}", issue["issueId"].as_str().unwrap());
    state["issues"][&member.place.environment_id] = json!([issue]);
    let snapshot = snapshot_from(&state);
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_on(cx, &vibestd, snapshot, no_start());
    click(cx, window, format!("project-{}", away.key));
    click(cx, window, "tab-issues");
    click(cx, window, card);
    until(cx, window, |window| window.try_find("failed").is_some());
    assert!(vibestd.asked("GET /api/project/current").is_empty());
    cx.read(|cx| assert!(store.read(cx).panel().files.is_empty()));
}

#[test]
fn a_folder_that_cannot_be_read_says_why() {
    let why = |target: Value, status: &str| {
        let mut state = fixture("machines");
        let machine = &mut state["steps"][0]["inventory"]["data"][0];
        machine["target"] = target;
        machine["status"] = status.into();
        machine["here"] = json!([]);
        let id = machine["environmentId"].as_str().unwrap().to_string();
        let state = &snapshot_from(&state).state;
        folder_unavailable(state, &environment_place(state, &id))
    };
    let (invited, by_ssh) = (
        json!({ "type": "iroh" }),
        json!({ "type": "ssh", "destination": "mac-mini" }),
    );
    assert_eq!(
        why(invited.clone(), "connected"),
        "Files are read over SSH; mac-mini has none"
    );
    assert_eq!(why(by_ssh, "connected"), "Folder unavailable");
    assert!(!why(invited, "unreachable").contains("SSH"));
}

#[gpui_kit::test]
fn an_agents_card_opens_its_session_and_its_issue_leads_to_issues(cx: &mut TestAppContext) {
    let mut fixture = fixture("focus");
    let issue = &mut fixture["issues"].as_object_mut().unwrap().values_mut().next().unwrap()[1];
    issue["sessions"][0]["sessionId"] = "ses_000000000017FixtureFixture".into();
    let issue_id = issue["issueId"].as_str().unwrap().to_string();
    let snapshot = snapshot_from(&fixture);
    let groups = groups_of(&snapshot);
    let group = groups
        .iter()
        .find(|group| group.members[0].project.id() == CARDS)
        .unwrap();
    let agent = group
        .sessions
        .iter()
        .find(|each| each.session.title == "Reviewer")
        .unwrap();
    let top = group
        .tops
        .iter()
        .find(|top| Some(top.id()) == agent.parent.as_deref())
        .unwrap();
    let (window, store) = open_window(cx, snapshot.clone());
    click(cx, window, format!("project-{}", group.key));
    click(cx, window, tab(top));
    // Also one that the last search left out.
    click(cx, window, "tab-issues");
    click(cx, window, "issues-search");
    write(cx, window, "no such issue");
    let issue = [issue_id.clone()];
    assert_eq!(shown(cx, window, &issue), [false]);
    click(cx, window, "tab-agents");
    click(cx, window, format!("agent-issue-{}-{issue_id}", agent.key()));
    cx.read(|cx| assert!(store.read(cx).shows(PanelTab::Issues)));
    assert_eq!(shown(cx, window, &issue), [true]);
    click(cx, window, "tab-agents");
    click(cx, window, format!("agent-{}", agent.key()));
    if peek::OPEN.is_some() {
        until(cx, window, |window| window.try_find("peek-open").is_some());
        click(cx, window, "peek-open");
    }
    cx.read(|cx| assert_eq!(store.read(cx).session().unwrap().id(), agent.id()));
}

#[gpui_kit::test]
fn a_helper_is_kept_beside_the_conversation_and_sent_back(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let groups = groups_of(&snapshot);
    let group = groups
        .iter()
        .find(|group| group.members[0].project.id() == CARDS)
        .unwrap();
    let titled = |each: &&Session| each.session.title == "Reviewer";
    let helper = group.sessions.iter().find(titled).unwrap();
    let main = group.tops.iter().find(|top| Some(top.id()) == helper.parent.as_deref());
    let main = main.unwrap();
    let (window, store) = open_window(cx, snapshot.clone());
    click(cx, window, format!("project-{}", group.key));
    click(cx, window, tab(main));
    click(cx, window, "tab-agents");
    let choose = |cx: &mut TestAppContext, on: String, row: &str| {
        frame(cx, window);
        cx.update_window(window.into(), |_, window, cx| window.right_click(on, cx))
            .unwrap();
        frame(cx, window);
        click(cx, window, format!("tab-menu-{row}"));
        frame(cx, window);
    };
    let pane = pane_of(helper);
    choose(cx, format!("agent-{}", helper.key()), "keep-right");
    store.read_with(cx, |store, _| {
        assert_eq!(format!("tab-{}", store.tab().unwrap().key()), tab(main));
        assert_eq!(store.session().unwrap().id(), helper.id());
    });
    choose(cx, format!("pane-head-{pane}"), "send-back");
    store.read_with(cx, |store, _| {
        assert!(!store.has_place(&pane));
        assert_eq!(store.session().unwrap().id(), main.id());
    });

    // The same from its card, when its own tab was put away.
    let card = format!("agent-{}", helper.key());
    choose(cx, card.clone(), "open");
    choose(cx, format!("tab-{pane}"), "put-away");
    // Beside the panel, not all tabs are in sight.
    store.update(cx, |store, cx| store.select_tab(&group.key, &pane_of(main), cx));
    store.read_with(cx, |store, _| assert!(store.has_place(&pane)));
    choose(cx, card, "send-back");
    store.read_with(cx, |store, _| {
        assert!(!store.has_place(&pane));
        assert_eq!(store.session().unwrap().id(), main.id());
    });
}

/// A branch one commit ahead of main and two ahead of its upstream, with one file changed.
fn on_a_branch(command: &Command) -> Output {
    let is = |word: &str| command.argv.iter().any(|arg| arg == word);
    let text = if is("status") {
        "# branch.oid aaaaaaaaaa\n# branch.head feature\n# branch.upstream origin/feature\n# branch.ab +2 -0\n"
    } else if is("for-each-ref") {
        "refs/heads/main\t\n"
    } else if is("merge-base") {
        "aaa\n"
    } else if is("rev-list") {
        "1\n"
    } else if is("--numstat") {
        "3\t1\tsrc/a.rs\0"
    } else if is("--name-status") {
        "M\0src/a.rs\0"
    } else {
        ""
    };
    Output {
        code: Some(0),
        stdout: text.into(),
        ..Output::default()
    }
}

#[gpui_kit::test]
fn the_overview_says_the_branch_and_leads_to_what_is_changed(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_with(cx, &vibestd, snapshot, no_start(), Exec::fake(on_a_branch));
    until(cx, window, |window| window.try_find("context-changes").is_some());
    click(cx, window, "context-changes");
    cx.read(|cx| assert!(store.read(cx).shows(PanelTab::Changes)));
}

#[gpui_kit::test]
fn the_overview_asks_git_again_and_again_but_not_while_the_window_is_hidden(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let vibestd = with_screens(&snapshot);
    let runs = Arc::new(AtomicUsize::new(0));
    let counted = runs.clone();
    let exec = Exec::fake(move |command| {
        counted.fetch_add(1, Ordering::Relaxed);
        on_a_branch(command)
    });
    let (window, _) = open_with(cx, &vibestd, snapshot, no_start(), exec);
    until(cx, window, |window| window.try_find("context-changes").is_some());
    let asks = |cx: &mut TestAppContext| {
        let before = runs.load(Ordering::Relaxed);
        cx.executor().advance_clock(Duration::from_secs(15));
        cx.run_until_parked();
        runs.load(Ordering::Relaxed) > before
    };
    assert!(asks(cx));
    cx.simulate_window_visibility_change(window.into(), WindowVisibility::Hidden);
    assert!(!asks(cx));
    cx.simulate_window_visibility_change(window.into(), WindowVisibility::Visible);
    assert!(asks(cx));
}

#[gpui_kit::test]
fn the_overview_leads_to_agents_and_issues(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("focus");
    let (window, store) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        for (jump, to) in [
            ("overview-agents", PanelTab::Agents),
            ("overview-issues", PanelTab::Issues),
        ] {
            window.render_frame(cx);
            window.click("tab-overview", cx);
            window.render_frame(cx);
            window.click(jump, cx);
            assert!(store.read(cx).shows(to));
        }
    })
    .unwrap();
}

#[gpui_kit::test]
fn agents_lists_those_under_the_open_conversation(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let group = groups_of(&snapshot).remove(0);
    let (window, _) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("tab-agents", cx);
        for top in &group.tops {
            window.render_frame(cx);
            window.click(tab(top), cx);
            window.render_frame(cx);
            let under = group_agents(&group, top);
            assert!(!under.is_empty());
            for session in &group.sessions {
                let shown = window.try_find(format!("agent-{}", session.key())).is_some();
                assert_eq!(shown, under.contains(session), "{}", session.key());
            }
        }
    })
    .unwrap();
}

/// Helper B started the Reviewer and Helper A, and Helper A started Helper D, which waits for the person.
fn helpers_of_helpers() -> Arc<Snapshot> {
    let mut state = fixture("focus");
    let sessions = &mut state["steps"][2]["lists"]["sessions"];
    let ids = [0, 1].map(|at| sessions[at]["sessionId"].clone());
    let [helper, lead] = ids;
    sessions[0]["parentSessionId"] = lead;
    sessions[3]["parentSessionId"] = helper;
    snapshot_from(&state)
}

fn titled(snapshot: &Snapshot, title: &str) -> Session {
    let mut sessions = snapshot.state.sessions.iter();
    let of_project = |s: &&Session| s.session.project_id.as_str() == CARDS;
    sessions
        .find(|s| of_project(s) && s.session.title == title)
        .unwrap()
        .clone()
}

/// Opens Agents under Helper B.
fn open_helpers(
    cx: &mut TestAppContext,
    vibestd: &FakeVibestd,
    snapshot: Arc<Snapshot>,
) -> (WindowHandle<Root>, Entity<Store>) {
    let lead = titled(&snapshot, "Helper B");
    let groups = groups_of(&snapshot);
    let group = groups.iter().find(|group| group.sessions.contains(&lead)).unwrap();
    let (window, store) = open_on(cx, vibestd, snapshot, no_start());
    click(cx, window, format!("project-{}", group.key));
    click(cx, window, tab(&lead));
    click(cx, window, "tab-agents");
    (window, store)
}

#[gpui_kit::test]
fn agents_stand_under_the_one_that_started_them(cx: &mut TestAppContext) {
    let snapshot = helpers_of_helpers();
    let [helper, asks, reviewer] = ["Helper A", "Helper D", "Reviewer"].map(|title| titled(&snapshot, title));
    let (window, store) = open_helpers(cx, &with_screens(&snapshot), snapshot);
    let left = |cx: &mut TestAppContext, agent: &Session| {
        frame(cx, window);
        cx.update_window(window.into(), |_, window, _| {
            let card = window.try_find(format!("agent-{}", agent.key()))?;
            Some(card.bounds().left())
        })
        .unwrap()
    };
    assert!(left(cx, &helper).unwrap() < left(cx, &asks).unwrap());
    assert_eq!(left(cx, &reviewer), left(cx, &helper));
    // They start folded when the settings say so, until the person opens one, which is kept for the next start.
    cx.update(|cx| settings::change(cx, |settings| settings.helpers = Helpers::Folded));
    assert_eq!(left(cx, &asks), None);
    assert!(left(cx, &helper).is_some());
    click(cx, window, format!("agent-fold-{}", helper.key()));
    assert!(left(cx, &asks).is_some());
    let kept = store.read_with(cx, |store, _| store.saved()["agentFolds"].clone());
    assert_eq!(kept, json!({ (helper.key()): false }));
}

#[gpui_kit::test]
fn a_helper_leads_back_to_the_agent_that_started_it(cx: &mut TestAppContext) {
    let snapshot = helpers_of_helpers();
    let [lead, helper, asks] = ["Helper B", "Helper A", "Helper D"].map(|title| titled(&snapshot, title));
    let vibestd = with_screens(&snapshot);
    let (window, store) = open_helpers(cx, &vibestd, snapshot);
    let shown = |cx: &TestAppContext| store.read_with(cx, |store, _| store.session().unwrap().id().to_string());
    // From the look at a helper to the look at the one that started it, and from there to the conversation.
    click(cx, window, format!("agent-{}", asks.key()));
    until(cx, window, |window| window.try_find("peek-back").is_some());
    click(cx, window, "peek-back");
    until(cx, window, |window| {
        !vibestd.asked(&read_of(&helper)).is_empty() && window.try_find("peek-back").is_some()
    });
    click(cx, window, "peek-back");
    until(cx, window, |window| window.try_find("peek-back").is_none());
    assert_eq!(shown(cx), lead.id());
    // From its tab.
    store.update(cx, |store, cx| {
        store.open_session(helper.environment_id(), helper.id(), cx)
    });
    click(cx, window, "back-to-starter");
    frame(cx, window);
    assert_eq!(shown(cx), lead.id());
    cx.update_window(window.into(), |_, window, _| {
        assert!(window.try_find("back-to-starter").is_none());
    })
    .unwrap();
}

#[gpui_kit::test]
fn the_panel_in_full_screen_leads_back_to_the_conversation(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let session = tab(&groups_of(&snapshot)[0].tops[0]);
    let (window, store) = open_window(cx, snapshot);
    cx.update_window(window.into(), |_, window, cx| {
        let mut after = |id: &'static str| {
            window.render_frame(cx);
            window.click(id, cx);
            window.render_frame(cx);
            let shown = |id: &str| window.try_find(id.to_string()).is_some();
            (shown(&session), shown("tab-chat"), shown("tab-agents"))
        };
        assert_eq!(after("panel-full"), (false, true, true));
        assert_eq!(after("tab-chat"), (true, true, true));
        assert_eq!(after("tab-agents"), (false, true, true));
        assert_eq!(after("panel-restore"), (true, false, true));
        assert_eq!(after("hide-panel"), (true, false, false));
        assert_eq!(after("show-panel"), (true, false, true));
        assert!(store.read(cx).shows(PanelTab::Agents));
    })
    .unwrap();
}
