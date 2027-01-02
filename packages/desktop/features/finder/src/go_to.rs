//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/go_to.rs at aa0908a79; changed: Rune's elements,
//! and the rows at the end are the commands themselves.
//!
//! Go to…: a project, a session or a terminal, found by its name; and what there can be more of. It opens on where the
//! person is, and lists the sessions that need them first.

use rune::{El, Tx, icon, row, text};
use vibest_client::live::now;
use vibest_client::model::label_of;
use vibest_client::store::{Page, STORE, Store};
use vibest_kernel::App;
use vibest_state::focus::rank_of;
use vibest_state::groups::{ProjectGroup, earlier_agents};
use vibest_state::identity::RowId;
use vibest_state::model::{HERE, Session, relative_time, shown_status, status_label_of};
use vibest_state::project_tabs::TabEntry;
use vibest_ui::apps::{self, Badge, program, row_of};
use vibest_ui::choose::{Choice, Choices};
use vibest_ui::icons;
use vibest_ui::parts::{status_mark_tone, status_word};
use vibest_ui::style::{INLINE_GAP, SIZE_ICON, SIZE_TILE_SM, TEXT_XS};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;

use crate::GO_TO;

const TILE: f32 = SIZE_TILE_SM;

pub fn choices(app: &App) -> Choices {
    let store = &app[&STORE];
    let (mut projects, mut sessions, mut terminals) = (vec![], vec![], vec![]);
    for group in store.groups() {
        projects.push(project(store, group));
        sessions.extend(
            group
                .sessions
                .iter()
                .map(|of| (rank_of(shown_status(of)), session(store, group, of))),
        );
        for tab in store.all_tabs(&group.key) {
            terminals.extend(terminal(store, group, tab));
        }
    }
    sessions.sort_by_key(|(rank, _)| *rank);
    let more = [
        ("session.new", &icons::SQUARE_PEN),
        ("tab.new-terminal", &icons::TERMINAL),
        ("project.add", &icons::PLUS),
    ];
    let more = more.into_iter().filter_map(|(name, glyph)| {
        let command = app.command(name).filter(|command| command.can_run(app))?;
        let run = move |app: &mut App, tx: &mut Tx| {
            app.run(name, tx);
        };
        let choice = Choice::new(name, &command.label, run).words(name);
        Some(choice.lead(move |_, k| icon(glyph, SIZE_ICON).color(k.ext::<Palette>().muted_foreground)))
    });
    let earlier = earlier_agents(store.groups())
        .into_iter()
        .map(|(group, of)| session(store, group, of));
    let sections = vec![
        ("Projects".into(), projects),
        ("Sessions".into(), sessions.into_iter().map(|(_, row)| row).collect()),
        ("Terminals".into(), terminals),
        ("New".into(), more.collect()),
        ("Earlier".into(), earlier.collect()),
    ];
    Choices {
        own: GO_TO,
        asks: "Go to a project, a session or a terminal",
        sections,
    }
}

/// The project or the machine a row is of, at its end.
fn place(name: &str, p: &Palette) -> El {
    text(name).font(TEXT_XS).color(p.muted_foreground)
}

/// Whether the window shows this tab, or this project without one.
fn is_here(store: &Store, group: &ProjectGroup, tab: Option<&RowId>) -> bool {
    let shown = store.group().is_some_and(|shown| shown.key == group.key);
    shown && store.tab().map(|tab| &tab.row) == tab
}

fn project(store: &Store, group: &ProjectGroup) -> Choice {
    let (project, key) = (group.clone(), group.key.clone());
    let pick = move |app: &mut App, _: &mut Tx| app[&STORE].open(Page::Project(key));
    let choice = Choice::new(group.key.to_string(), &group.label, pick)
        .here(is_here(store, group, None))
        .lead(move |app, k| {
            let store = &app[&STORE];
            let (chose, favicon) = (store.project_color(&project), store.favicon(&project));
            project_tile(app, &project.name, chose, favicon, TILE, k.dark)
        });
    match group.machine.clone() {
        Some(machine) => choice
            .words(&machine)
            .end(move |_, k| place(&machine, &k.ext::<Palette>())),
        None => choice,
    }
}

fn session(store: &Store, group: &ProjectGroup, of: &Session) -> Choice {
    let (at, on) = (of.environment_id().to_string(), of.id().to_string());
    let tab = of.key();
    let harness = row_of(&of.session.harness);
    let choice = Choice::new(tab.to_string(), &of.session.title, move |app, _| {
        app[&STORE].open_session(&at, &on)
    })
    .here(is_here(store, group, Some(&tab)));
    if !of.is_live() {
        let machine = label_of(group, of.environment_id()).unwrap_or(HERE);
        let prefix = format!("{} · {machine}", group.label);
        let active_at = of.active_at() as i64;
        return choice
            .words(&prefix)
            .lead(move |_, k| apps::tile(harness, TILE, None, k))
            .end(move |_, k| {
                let since = relative_time(Some(active_at), now());
                place(&format!("{prefix} · {since}"), &k.ext::<Palette>())
            });
    }
    let (status, project) = (shown_status(of), group.full_name());
    let words = format!("{project} {}", status_label_of(status).unwrap_or_default());
    choice
        .words(words)
        .lead(move |_, k| {
            let p = k.ext::<Palette>();
            let badge = status_label_of(status).map(|_| Badge {
                state: status_mark_tone(status, &p),
                ring: p.popover,
                waits: false,
            });
            apps::tile(harness, TILE, badge, k)
        })
        .end(move |_, k| {
            let p = k.ext::<Palette>();
            let end = row().center_y().gap(INLINE_GAP);
            end.children(status_word(status, &p)).child(place(&project, &p))
        })
}

fn terminal(store: &Store, group: &ProjectGroup, tab: &TabEntry) -> Option<Choice> {
    let pane = tab.key();
    let address = pane.address()?;
    let is_shown = is_here(store, group, Some(&pane));
    let label = tab.label();
    let argv = store.terminals().and_then(|terminals| terminals.argv(address));
    let runs = program(argv.unwrap_or_default());
    let (project, key, name) = (group.key.clone(), pane.to_string(), group.full_name());
    let choice = Choice::new(&key, label, move |app, _| app[&STORE].select_tab(&project, &pane));
    let choice = choice
        .words(&name)
        .here(is_shown)
        .lead(move |_, k| apps::tile(runs, TILE, None, k))
        .end(move |_, k| place(&name, &k.ext::<Palette>()));
    Some(choice)
}
