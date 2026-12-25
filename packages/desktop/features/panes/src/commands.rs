//! From the present client, apps/vibest-desktop/crates/app/src/keys.rs and ui/shell.rs at 281337fb5; changed: what a
//! command does stands beside its name.
//!
//! The commands of the tabs, of their panes and of the agents in them.

use vibest_client::store::STORE;
use vibest_kernel::{App, Args, Builder, Command, Family};
use vibest_state::split_layout::Side;

use crate::{close, is_awaited, new_menu, split, tabs, typed_into};

/// The tabs a key shows: Command with their number.
const NUMBERED: usize = 9;
/// How far a key moves a divider.
const RESIZE: f32 = 40.0;

pub fn register(app: &mut Builder) {
    let has_project = |app: &App| app[&STORE].group().is_some();
    let has_tab = |app: &App| !is_awaited(app) && app[&STORE].start().is_none() && app[&STORE].tab().is_some();
    let has_agents = |app: &App| app[&STORE].groups().iter().any(|group| !group.tops.is_empty());
    let commands = [
        Command::new("session.new", "New session", |app, _| {
            if let Some(project) = shown_project(app) {
                app[&STORE].open_start(&project, None);
            }
        })
        .keys(&["cmd-t", "cmd-n"])
        .when(has_project),
        Command::new("tab.new-terminal", "New terminal", |app, _| {
            if let Some(project) = shown_project(app) {
                let on = app[&STORE].start_place(&project, None).map(|at| at.environment_id);
                app[&STORE].new_terminal(&project, on.as_deref(), None);
            }
        })
        .when(has_project),
        Command::new("tab.close", "Close tab", |app, _| {
            // After a click in the panel it is the panel's tab.
            if is_awaited(app) {
                app[&STORE].close_awaited();
            } else if !app[&STORE].close_panel_tab() {
                let closing = app[&STORE].close_shown();
                close(app, closing);
            }
        })
        .keys(&["cmd-w"])
        .when(has_project),
        Command::new("tab.next", "Next tab", |app, _| app[&STORE].step_tab(1))
            .keys(&["cmd-}"])
            .when(has_project),
        Command::new("tab.previous", "Previous tab", |app, _| app[&STORE].step_tab(-1))
            .keys(&["cmd-{"])
            .when(has_project),
        Command::new("tab.rename", "Rename tab", |app, _| {
            if let Some((project, tab)) = shown_project(app).zip(shown_tab(app)) {
                tabs::rename(app, &project, &tab);
            }
        })
        .keys(&["f2"])
        .when(has_tab),
        Command::new("tab.put-away", "Put tab away", |app, _| {
            if let Some((project, tab)) = shown_project(app).zip(shown_tab(app)) {
                app[&STORE].put_away(&project, &tab);
            }
        })
        .when(has_tab),
        move_by("tab.move:left", "Move tab left", -1).when(has_tab),
        move_by("tab.move:right", "Move tab right", 1).when(has_tab),
        Command::new("agent.next", "Next agent", |app, _| app[&STORE].step_agent(1))
            .keys(&["cmd-]"])
            .when(has_agents),
        Command::new("agent.previous", "Previous agent", |app, _| app[&STORE].step_agent(-1))
            .keys(&["cmd-["])
            .when(has_agents),
    ];
    for command in commands {
        app.command(command);
    }
    panes(app);
    for at in 1..=NUMBERED {
        app.command(select(at).keys(&[&format!("cmd-{at}")]).when(has_project));
    }
    app.family(Family {
        name: "tab.select",
        takes: &["index"],
        read: |args: &Args| place(args).map(select),
    });
    app.family(Family {
        name: "tab.move",
        takes: &["by"],
        read: |args: &Args| {
            let by = isize::try_from(args.whole("by")?).ok()?;
            (by != 0).then(|| move_by(format!("tab.move:{by}"), "Move tab", by))
        },
    });
    app.family(Family {
        name: "agent.select",
        takes: &["index"],
        read: |args: &Args| {
            let at = place(args)?;
            Some(Command::new(
                format!("agent.select:{at}"),
                format!("Go to agent {at}"),
                move |app, _| app[&STORE].show_agent(at - 1),
            ))
        },
    });
}

/// The commands of the panes of the tab on screen.
fn panes(app: &mut Builder) {
    let has_tab = |app: &App| app[&STORE].shown_layout().is_some();
    let close = Command::new("pane.close", "Close pane", |app, _| split::close_pane(app, None));
    app.command(close.keys(&["cmd-shift-w"]).when(has_tab));
    let has_pane = |app: &App| !is_awaited(app) && app[&STORE].shown_layout().is_some();
    let commands = [
        Command::new("pane.split-right", "Split right", |app, _| {
            app[&STORE].split(Side::Right)
        })
        .keys(&["cmd-d"]),
        Command::new("pane.split-down", "Split down", |app, _| app[&STORE].split(Side::Down)).keys(&["cmd-shift-d"]),
        Command::new(new_menu::RIGHT_WITH, "Split right with…", |app, _| {
            new_menu::split_with(app, Side::Right);
        }),
        Command::new(new_menu::DOWN_WITH, "Split down with…", |app, _| {
            new_menu::split_with(app, Side::Down);
        }),
        Command::new("pane.rename", "Rename pane", |app, _| split::rename(app, None)),
    ];
    for command in commands {
        app.command(command.when(has_pane));
    }
    let chat = Command::new("pane.toggle-chat", "Switch between terminal and chat", |app, _| {
        if let Some(pane) = session_pane(app) {
            let is_chat = app[&STORE].is_chat(&pane);
            app[&STORE].switch_chat(&pane, !is_chat);
        }
    });
    app.command(chat.keys(&["ctrl-`"]).when(|app| session_pane(app).is_some()));
    let send_back = Command::new("pane.send-back", "Send the helper back", |app, _| {
        if let Some(helper) = shown_helper(app) {
            app[&STORE].send_back(&helper);
        }
    });
    app.command(send_back.when(|app| shown_helper(app).is_some()));
    // In a tab with one pane their keys go on to the program.
    let is_split = |app: &App| !is_awaited(app) && split::layout(app).is_some();
    let zoom = Command::new("pane.zoom", "Zoom pane", |app, tx| {
        if let Some(layout) = split::layout(app) {
            split::zoom(app, layout.focused(), tx);
        }
    });
    app.command(zoom.keys(&["cmd-shift-enter"]).when(is_split));
    for (side, name, there) in SIDES {
        let label = format!("Go to the pane {there}");
        let go = Command::new(format!("pane.{name}"), label, move |app, tx| {
            split::go(app, side, false, tx);
        });
        app.command(go.keys(&[&format!("cmd-alt-{name}")]).when(is_split));
    }
    for (side, name, there) in SIDES {
        let label = format!("Swap with the pane {there}");
        let swap = Command::new(format!("pane.swap-{name}"), label, move |app, tx| {
            split::go(app, side, true, tx);
        });
        app.command(swap.keys(&[&format!("cmd-alt-shift-{name}")]).when(is_split));
    }
    for (side, name, _) in SIDES {
        app.command(resize(side, name, RESIZE).when(is_split));
    }
    app.family(Family {
        name: "pane.resize",
        takes: &["direction", "px"],
        read: |args: &Args| {
            let direction = args.text("direction")?;
            let (side, name, _) = SIDES.into_iter().find(|(_, name, _)| *name == direction)?;
            Some(resize(side, name, args.number("px")? as f32))
        },
    });
}

/// The pane with the keyboard, when it shows a session.
fn session_pane(app: &App) -> Option<String> {
    typed_into(app).filter(|pane| !is_awaited(app) && app[&STORE].has_chat(pane))
}

/// The pane with the keyboard, when it shows an agent that a listed session started.
fn shown_helper(app: &App) -> Option<String> {
    let layout = app[&STORE].shown_layout().filter(|_| !is_awaited(app))?;
    let pane = layout.focused();
    app[&STORE].parent_of(pane).map(|_| pane.to_string())
}

/// The sides of a pane, each with its name in a command and its words in a list.
const SIDES: [(Side, &str, &str); 4] = [
    (Side::Left, "left", "on the left"),
    (Side::Right, "right", "on the right"),
    (Side::Up, "up", "above"),
    (Side::Down, "down", "below"),
];

fn resize(side: Side, name: &str, px: f32) -> Command {
    Command::new(
        format!("pane.resize:{name}"),
        format!("Resize pane {name}"),
        move |app, _| {
            split::resize(app, side, px);
        },
    )
}

/// A place in a row, from 1.
fn place(args: &Args) -> Option<usize> {
    usize::try_from(args.whole("index")?).ok().filter(|at| *at > 0)
}

/// Shows a tab by its place in the row, from 1.
fn select(at: usize) -> Command {
    Command::new(format!("tab.select:{at}"), format!("Go to tab {at}"), move |app, _| {
        let Some(project) = shown_project(app) else { return };
        let tab = app[&STORE].tabs(&project).get(at - 1).map(|tab| tab.key());
        if let Some(tab) = tab {
            app[&STORE].select_tab(&project, &tab);
        }
    })
}

fn move_by(name: impl Into<String>, label: &str, by: isize) -> Command {
    Command::new(name, label, move |app, _| {
        app[&STORE].move_tab(by);
        tabs::keep_in_view(app);
    })
}

fn shown_project(app: &App) -> Option<String> {
    Some(app[&STORE].group()?.key.clone())
}

fn shown_tab(app: &App) -> Option<String> {
    Some(app[&STORE].tab()?.key())
}
