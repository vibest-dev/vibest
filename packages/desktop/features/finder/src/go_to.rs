//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/go_to.rs at aa0908a79; changed: Rune's elements,
//! and the rows at the end are the commands themselves.
//!
//! Go to…: a project, a session or a terminal, found by its name; and what there can be more of. It opens on where the
//! person is, and lists the sessions that need them first.

use rune::{El, Tx, icon, row, text};
use vibest_client::store::{Page, STORE, Store};
use vibest_kernel::App;
use vibest_state::focus::rank_of;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{Session, shown_status, status_label_of};
use vibest_state::project_tabs::{LiveTerminal, TabEntry, session_tab_key};
use vibest_state::split_layout::terminal_of;
use vibest_ui::apps::{self, Badge, program, row_of};
use vibest_ui::choose::{Choice, Choices};
use vibest_ui::dialog::confirm;
use vibest_ui::icons;
use vibest_ui::parts::{status_word, tone};
use vibest_ui::style::{CHROME_ICON, INLINE_GAP, META};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;

use crate::{GO_TO, LISTS};

const TILE: f32 = 18.0;

pub fn choices(app: &App) -> Choices {
    let store = &app[&STORE];
    let live = store.terminals().map(|core| core.in_projects(store.groups()));
    let live = live.unwrap_or_default();
    let (mut projects, mut sessions, mut terminals) = (vec![], vec![], vec![]);
    for group in store.groups() {
        projects.push(project(store, group));
        sessions.extend(
            group
                .sessions
                .iter()
                .map(|of| (rank_of(shown_status(of)), session(store, group, of))),
        );
        for tab in store.tabs(&group.key) {
            terminals.extend(in_tab(store, group, tab, &live));
        }
    }
    sessions.sort_by_key(|(rank, _)| *rank);
    let more = [
        ("session.new", "New session…", &icons::SQUARE_PEN),
        ("tab.new-terminal", "New terminal", &icons::TERMINAL),
        ("project.add", "Add project…", &icons::PLUS),
    ];
    let more = more
        .into_iter()
        .filter(|(name, ..)| app.command(name).is_some_and(|command| command.can_run(app)));
    let more = more.map(|(name, label, glyph)| {
        let run = move |app: &mut App, tx: &mut Tx| {
            app.run(name, tx);
        };
        Choice::new(name, label, run).lead(move |_, k| icon(glyph, CHROME_ICON).color(k.ext::<Palette>().muted))
    });
    let sections = vec![
        ("Projects".into(), projects),
        ("Sessions".into(), sessions.into_iter().map(|(_, row)| row).collect()),
        ("Terminals".into(), terminals),
        ("New".into(), more.collect()),
    ];
    Choices {
        own: GO_TO,
        heard: LISTS,
        asks: match cfg!(target_os = "macos") {
            true => "Go to a project, a session or a terminal; ⌃D closes its tab",
            false => "Go to a project, a session or a terminal; Ctrl-D closes its tab",
        },
        sections,
    }
}

/// The project or the machine a row is of, at its end.
fn place(name: &str, p: &Palette) -> El {
    text(name).font(META).color(p.dim)
}

/// Whether the window shows this tab, or this project without one.
fn is_here(store: &Store, group: &ProjectGroup, tab: Option<&str>) -> bool {
    let shown = store.group().is_some_and(|shown| shown.key == group.key);
    shown && store.tab().map(TabEntry::key).as_deref() == tab
}

fn project(store: &Store, group: &ProjectGroup) -> Choice {
    let (project, key) = (group.clone(), group.key.clone());
    let pick = move |app: &mut App, _: &mut Tx| app[&STORE].open(Page::Project(key));
    let choice = Choice::new(&group.key, &group.label, pick)
        .here(is_here(store, group, None))
        .lead(move |app, _| {
            let store = &app[&STORE];
            let (chose, favicon) = (store.project_color(&project), store.favicon(&project));
            project_tile(app, &project.name, chose, favicon, TILE)
        });
    match group.machine.clone() {
        Some(machine) => choice
            .words(&machine)
            .end(move |_, k| place(&machine, &k.ext::<Palette>())),
        None => choice,
    }
}

fn session(store: &Store, group: &ProjectGroup, of: &Session) -> Choice {
    let (status, project) = (shown_status(of), group.full_name());
    let (at, on) = (of.environment_id().to_string(), of.id().to_string());
    let tab = session_tab_key(&at, &on);
    let harness = row_of(&of.session.harness);
    let words = format!("{project} {}", status_label_of(status).unwrap_or_default());
    let choice = Choice::new(&tab, &of.session.title, move |app, _| {
        app[&STORE].open_session(&at, &on)
    })
    .words(words)
    .here(is_here(store, group, Some(&tab)))
    .lead(move |_, k| {
        let p = k.ext::<Palette>();
        let badge = status_label_of(status).map(|_| Badge {
            state: tone(status, &p),
            ring: p.popover,
            waits: false,
        });
        apps::tile(harness, TILE, badge, k)
    })
    .end(move |_, k| {
        let p = k.ext::<Palette>();
        let end = row().center_y().gap(INLINE_GAP);
        end.children(status_word(status, &p)).child(place(&project, &p))
    });
    match store.tabs(&group.key).iter().find(|entry| entry.key() == tab) {
        Some(entry) => closes(choice, group, entry),
        None => choice,
    }
}

/// The terminals in the panes of a tab. The first pane has the tab's name.
fn in_tab(store: &Store, group: &ProjectGroup, tab: &TabEntry, live: &[LiveTerminal]) -> Vec<Choice> {
    let layout = store.splits().of(&tab.key());
    let is_shown = is_here(store, group, Some(&tab.key()));
    let panes = layout.panes().into_iter().filter_map(|(pane, _)| {
        let address = terminal_of(pane)?;
        let opens_tab = tab.key() == pane;
        let entry = match opens_tab {
            true => tab.clone(),
            false => live.iter().find(|terminal| terminal.key() == pane)?.entry(),
        };
        let argv = store.terminals().and_then(|terminals| terminals.argv(address));
        let runs = program(argv.unwrap_or_default());
        let (project, key, name) = (group.key.clone(), entry.key(), group.full_name());
        let choice = Choice::new(&key, entry.label(), {
            let key = key.clone();
            move |app, _| app[&STORE].open_terminal(&project, &key)
        });
        let choice = choice
            .words(&name)
            .here(is_shown && layout.focused() == pane)
            .lead(move |_, k| apps::tile(runs, TILE, None, k))
            .end(move |_, k| place(&name, &k.ext::<Palette>()));
        Some(match opens_tab {
            true => closes(choice, group, &entry),
            false => choice,
        })
    });
    panes.collect()
}

/// Lets Ctrl-D close the tab of a row, once the person said yes when there is something to ask first.
fn closes(choice: Choice, group: &ProjectGroup, tab: &TabEntry) -> Choice {
    if !tab.closable() {
        return choice;
    }
    let (project, tab) = (group.key.clone(), tab.key());
    choice.on_close(move |app, _| {
        if let Some(closing) = app[&STORE].close_tabs(&project, &[tab]) {
            let (title, words) = (closing.title.clone(), closing.text.clone());
            confirm(app, title, words, "Close", move |app, _| app[&STORE].close(closing));
        }
    })
}
