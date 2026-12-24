//! From the present client, apps/vibest-desktop/crates/app/src/keys.rs and ui/shell.rs at 281337fb5; changed: what a
//! command does stands beside its name.
//!
//! The commands of the tabs and of the agents in them.

use vibest_client::store::STORE;
use vibest_kernel::{App, Args, Builder, Command, Family};

use crate::{close, tabs};

/// The tabs a key shows: Command with their number.
const NUMBERED: usize = 9;

pub fn register(app: &mut Builder) {
    let has_project = |app: &App| app[&STORE].group().is_some();
    let has_tab = |app: &App| app[&STORE].start().is_none() && app[&STORE].tab().is_some();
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
            let closing = app[&STORE].close_shown();
            close(app, closing);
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
    Command::new(name, label, move |app, _| app[&STORE].move_tab(by))
}

fn shown_project(app: &App) -> Option<String> {
    Some(app[&STORE].group()?.key.clone())
}

fn shown_tab(app: &App) -> Option<String> {
    Some(app[&STORE].tab()?.key())
}
