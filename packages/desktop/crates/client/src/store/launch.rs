//! From apps/vibest-desktop/crates/app/src/store/launch.rs; changed: an answer comes with a job; a menu, which is gone by then, has it said by the store.
//!
//! Opening a session: the start page of a project, and the wait for a session that was started here.

use serde_json::json;
use vibest_api::types::{EntryHarnessSession, EntryLaunchInput, EntryLaunched};
use vibest_api::{Error, Target};
use vibest_state::groups::ProjectMember;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::panel_tabs::{IssueRef, PanelTab};
use vibest_state::project_page::{StartPlace, StartRequest, followed_top};
use vibest_state::split_layout::Side;
use vibest_state::watch::{List, reading};

use super::{Event, Page, Store, session_of};
use crate::cores::Fix;
use crate::work::Job;

/// The runtime whose terminals this window shows.
const RUNTIME: &str = "hc";

/// The start page of a project on screen, or a session that was started without it.
pub(super) struct Start {
    pub(super) request: StartRequest,
    pub(super) place: StartPlace,
    /// The row it temporarily covers. No row is invented for an empty project.
    origin: Option<RowId>,
    /// Not when the person closed the page, nor for a session started from a menu.
    open: bool,
    /// The harness that starts, until its session is listed.
    starting: Option<String>,
    /// What to put into the field, until the page has it.
    pub(super) task: Option<Task>,
    /// The name of the tab it gives way to, when that is not its session's title.
    pub(super) name: Option<String>,
    /// The computer, harness and reason of the last failed start here.
    pub(super) refused: Option<StartRefusal>,
}

/// Why a harness did not start on a specific computer from a start page.
pub(super) struct StartRefusal {
    pub(super) environment_id: String,
    pub(super) harness: String,
    pub(super) why: String,
}

/// What a start page begins with.
#[derive(Clone)]
pub(super) struct Task {
    /// What it is about, I-12, #12 or a branch, and its title: the name of the tab.
    pub name: String,
    pub words: String,
    /// The issue it is about. The session is linked to it.
    pub issue: Option<IssueRef>,
}

/// A place for a new pane: on a side of another one, in a tab of a project.
#[derive(Clone, Debug, PartialEq)]
pub struct Beside {
    pub project: ProjectKey,
    pub pane: RowId,
    pub side: Side,
}

pub(super) fn place_of(member: &ProjectMember) -> StartPlace {
    StartPlace {
        environment_id: member.place.environment_id.clone(),
        project_id: member.project.id().into(),
    }
}

impl Start {
    fn covers(&self, row: Option<&RowId>) -> bool {
        self.origin.is_none() || self.origin.as_ref() == row
    }

    fn new(project: &ProjectKey, place: StartPlace, origin: Option<RowId>, fresh: bool) -> Self {
        let request = StartRequest {
            key: project.clone(),
            fresh,
            launched: None,
        };
        Self {
            request,
            place,
            origin,
            open: true,
            starting: None,
            task: None,
            name: None,
            refused: None,
        }
    }
}

impl Store {
    /// The start page of a project, in whichever of its panels.
    pub(super) fn start_page(&self, project: &ProjectKey) -> Option<&Start> {
        self.starts
            .iter()
            .find(|start| &start.request.key == project && start.open)
    }

    pub(super) fn start_mut(&mut self, project: &ProjectKey) -> Option<&mut Start> {
        self.starts
            .iter_mut()
            .find(|start| &start.request.key == project && start.open)
    }

    /// The start page of a project takes the place of the one it had. A session that is started without it leaves the page
    /// of another panel there.
    fn set_start(&mut self, start: Option<Start>) {
        if let Some(start) = start {
            self.starts
                .retain(|other| other.request.key != start.request.key || other.open && !start.open);
            self.starts.push(start);
        }
    }

    /// The panel in use of a project shows its conversation again. A page in another panel stays.
    pub(super) fn close_page_in_use(&mut self, project: &ProjectKey, used: Option<&RowId>) {
        self.starts
            .retain(|start| &start.request.key != project || start.open && !start.covers(used));
    }

    /// Closes the start pages of the projects that are no longer on screen.
    pub(super) fn leave_starts(&mut self) {
        let shown = self.together();
        self.starts.retain(|start| shown.contains(&start.request.key));
    }

    /// Where the start page of the project in use starts a session.
    pub fn start(&self) -> Option<&StartPlace> {
        self.start_in(&self.group()?.key)
    }

    /// Where the start page in the panel in use of a project starts a session; None while that shows something else.
    pub fn start_in(&self, project: &ProjectKey) -> Option<&StartPlace> {
        self.start_at(project, self.home_row(project))
    }

    /// The same for any panel of a project.
    pub fn start_at(&self, project: &ProjectKey, origin: Option<&RowId>) -> Option<&StartPlace> {
        let start = self.start_page(project).filter(|start| start.covers(origin))?;
        Some(&start.place)
    }

    /// The harness the start page of a project waits for.
    pub fn starting_in(&self, project: &ProjectKey) -> Option<&str> {
        self.start_page(project)?.starting.as_deref()
    }

    /// Whether a terminal or an agent that the person asked for on this page is still to come. It gets the keyboard then,
    /// and no other one until then.
    pub fn is_opening(&self) -> bool {
        self.opening
    }

    pub(super) fn opens(&mut self) {
        self.opening = true;
        self.given_up = false;
        self.in_panel = false;
        self.events.push(Event::TerminalChosen);
    }

    /// Closes what the person asked for and is still to come: a terminal ends once it is there, and a session runs on in
    /// a tab of its own.
    pub fn close_awaited(&mut self) {
        self.opening = false;
        self.given_up = true;
        self.seats.clear();
        let project = self.group().map(|group| group.key.clone());
        let is_awaited = |start: &Start| Some(&start.request.key) == project.as_ref() && start.starting.is_some();
        if self.starts.iter().any(is_awaited) {
            self.starts.retain(|start| !is_awaited(start));
            self.refresh_project();
        }
        self.events.push(Event::TerminalChosen);
    }

    /// Where the project can start a session: on this machine, else on that of its last tab, else on its first one.
    pub fn start_place(&self, project: &ProjectKey, environment_id: Option<&str>) -> Option<StartPlace> {
        let group = self.group_of(project)?;
        let on = |id: Option<&str>| {
            let mut members = group.members.iter();
            members.find(|member| Some(member.place.environment_id.as_str()) == id)
        };
        let last = self.home_row(project).map(RowId::environment_id);
        let member = on(environment_id).or_else(|| on(last)).or(group.members.first())?;
        Some(place_of(member))
    }

    /// Opens the start page of a project, on this machine if it is given.
    pub fn open_start(&mut self, project: &ProjectKey, environment_id: Option<&str>) {
        let Some(place) = self.start_place(project, environment_id) else {
            return;
        };
        self.open(Page::Project(project.clone()));
        self.set_start(Some(Start::new(project, place, self.home_row(project).cloned(), true)));
        self.show_conversation();
        self.derive_project();
    }

    /// Opens the start page of `project` on `environment_id` with a task.
    pub fn open_start_in(
        &mut self,
        project: ProjectKey,
        environment_id: &str,
        name: String,
        words: String,
        issue: Option<IssueRef>,
    ) {
        self.open_start(&project, Some(environment_id));
        if let Some(start) = self.start_mut(&project) {
            start.task = Some(Task { name, words, issue });
        }
    }

    /// Opens the start page of the project on screen with a task: for a pull request, a branch or an issue, whose machine
    /// it starts on.
    pub fn open_start_with(&mut self, name: String, words: String, issue: Option<IssueRef>) {
        let Some((group, data)) = self.group().zip(self.project()) else {
            return;
        };
        let here = &data.member.place.environment_id;
        let on = issue.as_ref().map_or(here, |at| &at.environment_id).clone();
        let project = group.key.clone();
        self.open_start_in(project, &on, name, words, issue);
    }

    pub fn shown_start_fields(&self) -> Vec<vibest_state::identity::Field> {
        self.starts
            .iter()
            .filter(|start| start.open)
            .map(|start| vibest_state::identity::Field::Start {
                project: start.request.key.clone(),
            })
            .collect()
    }

    /// Closes the start page: the last tab shows again. A project without one keeps its empty page, beside Overview.
    pub fn close_start(&mut self) {
        let Some(project) = self.start().and(self.group()).map(|group| group.key.clone()) else {
            return;
        };
        let empty = self.home_row(&project).is_none();
        let start = self.starts.iter_mut().find(|start| start.request.key == project);
        match start {
            Some(start) if empty => {
                start.open = false;
                self.derive_project();
                self.show_tab(PanelTab::Overview);
            }
            _ => self.open(Page::Project(project)),
        }
    }

    /// A start page whose machine the project is no longer on goes to its first one.
    fn move_starts(&mut self) {
        for start in &mut self.starts {
            let Some(group) = self.groups.iter().find(|group| group.key == start.request.key) else {
                continue;
            };
            let is_on = |member: &ProjectMember| member.place.environment_id == start.place.environment_id;
            if !group.members.iter().any(is_on)
                && let Some(first) = group.members.first()
            {
                start.place = place_of(first);
            }
        }
    }

    /// Opens the start page of each project on screen without a tab. It gives way to the first session, unless the tabs
    /// were put away, and stays closed once the person closed it. A page whose panel is closed goes with it.
    pub(super) fn offer_start(&mut self) {
        self.move_starts();
        self.starts.retain(|start| {
            if !start.request.fresh
                && self
                    .inventory
                    .by_project
                    .get(&start.request.key)
                    .is_some_and(|list| list.rows.iter().any(|tab| tab.in_sidebar()))
            {
                return false;
            }
            start
                .origin
                .as_ref()
                .is_none_or(|row| self.inventory.find(row).is_some())
        });
        for project in self.together() {
            let known = self.starts.iter().any(|start| start.request.key == project);
            let may_have_some = self.group_of(&project).is_some_and(|group| {
                let is_on = |at: &str| group.members.iter().any(|member| member.place.environment_id == at);
                reading(&self.snapshot.state, &List::Sessions).any(is_on)
            });
            if !known && !may_have_some && self.focused_row().is_none() {
                let place = self.start_place(&project, None);
                let fresh = self.away(&project).next().is_some();
                self.set_start(place.map(|place| Start::new(&project, place, None, fresh)));
            }
        }
    }

    /// Starts a session of a project. Its tab shows once vibestd lists it, unless the person went on to something else.
    /// The session starts also when nobody waits for the answer.
    pub(super) fn launch_then<A: Send + 'static>(
        &mut self,
        project: &ProjectKey,
        environment_id: &str,
        input: EntryLaunchInput,
        then: impl FnOnce(&mut Self, Result<EntryLaunched, Error>) -> A + Send + 'static,
    ) -> Option<Job<A>> {
        let place = self.start_place(project, Some(environment_id))?;
        if self.group().is_none_or(|group| &group.key != project) {
            self.open(Page::Project(project.clone()));
        }
        let to = Target::project(&place.environment_id, &place.project_id);
        let open = self.start().is_some();
        self.set_start(Some(Start {
            open,
            starting: input.harness.clone(),
            ..Start::new(project, place, self.home_row(project).cloned(), true)
        }));
        self.derive_project();
        let answer = self.ask_to_launch(to.clone(), input);
        Some(self.after(answer, move |store, answer| {
            store.launched(&to, answer.as_ref().ok());
            then(store, answer)
        }))
    }

    /// Starts a session from a menu, which is gone by the time of the answer: in a tab of its own, or beside a pane, where
    /// it is once vibestd lists it. `failed` is the title under which the store says why it could not.
    pub fn launch_from_menu(
        &mut self,
        project: &ProjectKey,
        environment_id: &str,
        harness: &str,
        to: Option<Beside>,
        failed: String,
    ) {
        let input = EntryLaunchInput {
            harness: Some(harness.into()),
            ..EntryLaunchInput::default()
        };
        let on = environment_id.to_owned();
        let tell = move |store: &mut Self, answer: Result<(), Error>| {
            if let Err(error) = answer {
                let raw = error.message();
                let is_local = store.snapshot.state.local_environment_id.as_deref() == Some(on.as_str());
                let refusal = Fix::refusal_of_message(&raw, is_local);
                if refusal.why != raw {
                    eprintln!("herdr-core: {raw}");
                }
                store.fail(failed, refusal);
            }
        };
        let Some(to) = to else {
            let told = move |store: &mut Self, answer: Result<EntryLaunched, Error>| tell(store, answer.map(|_| ()));
            if let Some(asked) = self.launch_then(project, environment_id, input, told) {
                self.opens();
                asked.detach();
            }
            return;
        };
        let Some(place) = self.start_place(&to.project, Some(environment_id)) else {
            return;
        };
        self.show_place(&to);
        let at = Target::project(&place.environment_id, &place.project_id);
        self.opens();
        let answer = self.ask_to_launch(at, input);
        let seat = move |store: &mut Self, answer: Result<EntryLaunched, Error>| {
            let answer = answer.map(|launched| {
                if !std::mem::take(&mut store.given_up) {
                    let pane = RowId::session(&place.environment_id, &launched.session_id);
                    store.seats.push((pane, to));
                    store.take_seats();
                }
            });
            tell(store, answer);
        };
        self.after(answer, seat).detach();
    }

    fn ask_to_launch(
        &self,
        to: Target,
        input: EntryLaunchInput,
    ) -> impl Future<Output = Result<EntryLaunched, Error>> + Send + 'static + use<> {
        let input = EntryLaunchInput {
            harness_session: Some(EntryHarnessSession::New),
            runtime: Some(RUNTIME.into()),
            // The terminal shows here, not in another window of the machine.
            focus: Some(false),
            ..input
        };
        let client = self.client.clone();
        async move { client.session_launch(&to, &input).await }
    }

    /// Gives the sessions that were started for a place theirs, once they are listed.
    pub(super) fn take_seats(&mut self) {
        let listed = |(pane, _): &(RowId, Beside)| self.groups.iter().any(|group| session_of(group, pane).is_some());
        let (here, waiting): (Vec<_>, Vec<_>) = std::mem::take(&mut self.seats).into_iter().partition(listed);
        self.seats = waiting;
        for (pane, to) in here {
            self.opening = false;
            self.events.push(Event::TerminalOpened(pane.clone()));
            self.seat(&pane, &to);
        }
    }

    fn launched(&mut self, to: &Target, launched: Option<&EntryLaunched>) {
        let asked = |start: &Start| start.starting.is_some() && to.project_id.as_ref() == Some(&start.place.project_id);
        let Some(at) = self.starts.iter().position(asked) else {
            return;
        };
        let start = &mut self.starts[at];
        match launched {
            Some(launched) => {
                let session = json!({ "environmentId": to.environment_id, "sessionId": launched.session_id });
                start.request.launched = serde_json::from_value(session).ok();
            }
            None if start.open => start.starting = None,
            None => drop(self.starts.remove(at)),
        }
        self.follow();
    }

    /// Ordinary launches open on their own. Only a launch with an explicit seat joins a split.
    pub(super) fn follow(&mut self) {
        let followed = self.starts.iter().filter_map(|start| {
            let session = followed_top(self.group_of(&start.request.key)?, Some(&start.request))?;
            let (environment_id, id) = (session.environment_id().to_string(), session.id().to_string());
            let panel = start.open.then(|| start.origin.clone()).flatten();
            Some((start.name.clone(), panel, environment_id, id))
        });
        for (name, panel, environment_id, session_id) in followed.collect::<Vec<_>>() {
            let key = RowId::session(&environment_id, &session_id);
            let Some((project, entry)) = self.reveal_session(&environment_id, &session_id) else {
                continue;
            };
            let used = self.focused_row().cloned();
            let is_here = self.group().is_some_and(|group| group.key == project);
            self.starts
                .retain(|start| start.request.key != project || start.open && start.origin != panel);
            self.inventory.activate(&project, entry);
            if is_here && (panel.is_none() || panel == used) {
                self.events.push(Event::TerminalOpened(key.clone()));
                self.focus_row(&key);
            } else {
                self.opening &= !is_here;
                self.remember_focus();
            }
            if let Some(name) = name {
                self.rename_tab(&project, &key, Some(name));
            }
        }
    }
}
