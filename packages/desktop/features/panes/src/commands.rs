//! From the present client, apps/vibest-desktop/crates/app/src/keys.rs and ui/shell.rs at 281337fb5; changed: what a
//! command does stands beside its name.
//!
//! The commands of the tabs, of their panes and of the agents in them.

use vibest_client::store::STORE;
use vibest_kernel::{App, Builder, Command};
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::model::Session;
use vibest_state::split_layout::Side;

use crate::{close, is_awaited, new_menu, split, tab_menu, tabs, typed_into};

/// How far a command moves a divider.
const RESIZE: f32 = 40.0;

pub fn register(app: &mut Builder) {
    let has_project = |app: &App| app[&STORE].group().is_some();
    fn has_tab(app: &App) -> bool {
        !is_awaited(app) && app[&STORE].tab().is_some()
    }
    let has_agents = |app: &App| app[&STORE].groups().iter().any(|group| !group.tops.is_empty());
    let commands = [
        Command::new("session.new", "Start with a task…", |app, _| {
            if let Some(project) = shown_project(app) {
                app[&STORE].open_start(&project, None);
            }
        })
        .when(has_project),
        Command::new("tab.new-terminal", "New terminal", |app, _| {
            if let Some(project) = shown_project(app) {
                let on = app[&STORE].start_place(&project, None).map(|at| at.environment_id);
                app[&STORE].new_terminal(&project, on.as_deref(), None);
            }
        })
        .when(has_project),
        Command::new("tab.close", "Close pane or tab", |app, _| {
            // After a click in the panel it is the panel's tab.
            if is_awaited(app) {
                app[&STORE].close_awaited();
            } else if !app[&STORE].close_panel_tab() {
                let closing = app[&STORE].close_shown();
                close(app, closing);
            }
        })
        .when(has_project),
        Command::new("tab.next", "Next session or terminal", |app, _| {
            app[&STORE].step_group_row(1)
        })
        .when(has_project),
        Command::new("tab.previous", "Previous session or terminal", |app, _| {
            app[&STORE].step_group_row(-1)
        })
        .when(has_project),
        Command::new("tab.rename", "Rename session or terminal", |app, _| {
            if let Some((project, tab)) = shown_project(app).zip(shown_tab(app)) {
                tabs::rename(app, &project, &tab);
            }
        })
        .when(has_tab),
        Command::new("tab.put-away", "Put away", |app, _| {
            if let Some((project, tab)) = shown_project(app).zip(shown_tab(app)) {
                app[&STORE].put_away(&project, &tab);
            }
        })
        .when(|app| has_tab(app) && shown_helper(app).is_none()),
        Command::new("session.handoff", "Hand off…", |app, _| {
            if let Some(session) = live_session(app).cloned() {
                crate::handoff(app, &session);
            }
        })
        .when(|app| live_session(app).is_some()),
        Command::new("session.stop", "Stop session", |app, _| {
            if let Some(session) = live_session(app) {
                let (environment_id, id) = (session.environment_id().to_string(), session.id().to_string());
                tab_menu::stop(app, &environment_id, &id);
            }
        })
        .when(|app| live_session(app).is_some()),
        Command::new("session.copy-id", "Copy session ID", |app, tx| {
            if let Some(session) = focused_session(app) {
                tx.copy(session.id());
            }
        })
        .when(|app| focused_session(app).is_some()),
        move_by("tab.move:left", "Move row up", -1).when(has_tab),
        move_by("tab.move:right", "Move row down", 1).when(has_tab),
        Command::new("agent.next", "Next agent", |app, _| app[&STORE].step_agent(1)).when(has_agents),
        Command::new("agent.previous", "Previous agent", |app, _| app[&STORE].step_agent(-1)).when(has_agents),
    ];
    for command in commands {
        app.command(command);
    }
    panes(app);
}

/// The commands of the panes of the tab on screen.
fn panes(app: &mut Builder) {
    let right = |app: &App| !is_awaited(app) && app[&STORE].can_split(Side::Right, app[&crate::PANES].room);
    let down = |app: &App| !is_awaited(app) && app[&STORE].can_split(Side::Down, app[&crate::PANES].room);
    let commands = [
        Command::new("pane.split-right", "Split right", |app, _| {
            app[&STORE].split(Side::Right)
        })
        .when(right),
        Command::new("pane.split-down", "Split down", |app, _| app[&STORE].split(Side::Down)).when(down),
        Command::new(new_menu::RIGHT_WITH, "Split right with…", |app, _| {
            new_menu::split_with(app, Side::Right);
        })
        .when(right),
        Command::new(new_menu::DOWN_WITH, "Split down with…", |app, _| {
            new_menu::split_with(app, Side::Down);
        })
        .when(down),
    ];
    for command in commands {
        app.command(command);
    }
    let chat = Command::new("pane.toggle-chat", "Switch between terminal and chat", |app, _| {
        if let Some(pane) = session_pane(app) {
            let is_chat = app[&STORE].is_chat(&pane);
            app[&STORE].switch_chat(&pane, !is_chat);
        }
    });
    app.command(chat.when(|app| session_pane(app).is_some()));
    let send_back = Command::new("pane.send-back", "Send the agent back", |app, _| {
        if let Some(helper) = shown_helper(app) {
            app[&STORE].send_back(&helper);
        }
    });
    app.command(send_back.when(|app| shown_helper(app).is_some()));
    let is_split = |app: &App| !is_awaited(app) && split::layout(app).is_some();
    let zoom = Command::new("pane.zoom", "Zoom pane", |app, tx| {
        if let Some(layout) = split::layout(app) {
            split::zoom(app, layout.focused(), tx);
        }
    });
    app.command(zoom.when(is_split));
    for (side, name, there) in SIDES {
        let label = format!("Go to the pane {there}");
        let go = Command::new(format!("pane.{name}"), label, move |app, tx| {
            split::go(app, side, false, tx);
        });
        app.command(go.when(is_split));
    }
    for (side, name, there) in SIDES {
        let label = format!("Swap with the pane {there}");
        let swap = Command::new(format!("pane.swap-{name}"), label, move |app, tx| {
            split::go(app, side, true, tx);
        });
        app.command(swap.when(is_split));
    }
    for (side, name, _) in SIDES {
        let label = format!("Resize pane {name}");
        let resize = Command::new(format!("pane.resize:{name}"), label, move |app, _| {
            split::resize(app, side, RESIZE);
        });
        app.command(resize.when(is_split));
    }
}

/// The pane with the keyboard, when it shows a session.
fn session_pane(app: &App) -> Option<RowId> {
    typed_into(app).filter(|pane| !is_awaited(app) && app[&STORE].has_chat(pane))
}

/// The pane with the keyboard, when it shows an agent that a listed session started.
fn shown_helper(app: &App) -> Option<RowId> {
    let pane = app[&STORE].shown_key().filter(|_| !is_awaited(app))?;
    app[&STORE].parent_of(&pane).map(|_| pane)
}

/// The sides of a pane, each with its name in a command and its words in a list.
const SIDES: [(Side, &str, &str); 4] = [
    (Side::Left, "left", "on the left"),
    (Side::Right, "right", "on the right"),
    (Side::Up, "up", "above"),
    (Side::Down, "down", "below"),
];

fn move_by(name: &str, label: &str, by: isize) -> Command {
    Command::new(name, label, move |app, _| {
        app[&STORE].move_group_row(by);
    })
}

fn shown_project(app: &App) -> Option<ProjectKey> {
    Some(app[&STORE].group()?.key.clone())
}

fn shown_tab(app: &App) -> Option<RowId> {
    Some(app[&STORE].tab()?.key())
}

/// The focused row when it is a session.
fn focused_session(app: &App) -> Option<&Session> {
    let pane = shown_tab(app).filter(|_| !is_awaited(app))?;
    app[&STORE].session_at(&pane)
}

/// The focused session when it is live here and can be stopped or handed off.
fn live_session(app: &App) -> Option<&Session> {
    focused_session(app).filter(|session| session.is_live() && !session.away)
}
