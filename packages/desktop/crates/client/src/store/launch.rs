//! From apps/vibest-desktop/crates/app/src/store/launch.rs; changed: an answer comes with a job; a menu, which is gone by then, has it said by the store.
//!
//! Opening a session: the start page of a project, and the wait for a session that was started here.

use serde_json::json;
use vibest_api::types::{EntryHarnessSession, EntryLaunchInput, EntryLaunched, IssueInfo};
use vibest_api::{Error, Target};
use vibest_state::groups::ProjectMember;
use vibest_state::panel_tabs::PanelTab;
use vibest_state::project_page::{StartPlace, StartRequest, followed_top};
use vibest_state::project_tabs::{TabEntry, session_tab_key};
use vibest_state::split_layout::Side;
use vibest_state::watch::{List, reading};

use super::{Event, Page, Store, issues, session_of};
use crate::work::Job;

/// The runtime whose terminals this window shows.
const RUNTIME: &str = "hc";

/// The start page of the project on screen, or a session that was started without it.
pub(super) struct Start {
    request: StartRequest,
    place: StartPlace,
    /// Not when the person closed the page, nor for a session started from a menu.
    open: bool,
    /// The harness that starts, until its session is listed.
    starting: Option<String>,
    /// What to put into the box, until the page has it.
    task: Option<Task>,
    /// The name of the tab it gives way to, when that is not its session's title.
    name: Option<String>,
}

/// What a start page begins with.
#[derive(Clone)]
pub struct Task {
    /// What it is about, I-12, #12 or a branch, and its title: the name of the tab.
    pub name: String,
    pub words: String,
    /// The issue it is about, and where that is. The session is linked to it.
    pub issue: Option<(Target, IssueInfo)>,
}

/// A place for a new pane: on a side of another one, in a tab of a project.
#[derive(Clone, Debug, PartialEq)]
pub struct Beside {
    pub project: String,
    pub tab: String,
    pub pane: String,
    pub side: Side,
}

pub(super) fn place_of(member: &ProjectMember) -> StartPlace {
    StartPlace {
        environment_id: member.place.environment_id.clone(),
        project_id: member.project.id().into(),
    }
}

impl Start {
    fn new(project: &str, place: StartPlace, fresh: bool) -> Self {
        let request = StartRequest {
            key: project.into(),
            fresh,
            launched: None,
        };
        Self {
            request,
            place,
            open: true,
            starting: None,
            task: None,
            name: None,
        }
    }
}

impl Store {
    /// Where the start page on screen starts a session.
    pub fn start(&self) -> Option<&StartPlace> {
        let start = self.start.as_ref().filter(|start| start.open)?;
        (self.group()?.key == start.request.key).then_some(&start.place)
    }

    /// The harness the start page on screen waits for.
    pub fn starting(&self) -> Option<&str> {
        self.start()?;
        self.start.as_ref()?.starting.as_deref()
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
        if self.start.as_ref().is_some_and(|start| start.starting.is_some()) {
            self.start = None;
            self.offer_start();
            self.derive_project();
        }
        self.events.push(Event::TerminalChosen);
    }

    /// Where the project can start a session: on this machine, else on that of its last tab, else on its first one.
    pub fn start_place(&self, project: &str, environment_id: Option<&str>) -> Option<StartPlace> {
        let group = self.group_of(project)?;
        let on = |id: Option<&str>| {
            let mut members = group.members.iter();
            members.find(|member| Some(member.place.environment_id.as_str()) == id)
        };
        let last = self.tabs.last_active(project).map(TabEntry::environment_id);
        let member = on(environment_id).or_else(|| on(last)).or(group.members.first())?;
        Some(place_of(member))
    }

    /// Opens the start page of a project, on this machine if it is given.
    pub fn open_start(&mut self, project: &str, environment_id: Option<&str>) {
        let Some(place) = self.start_place(project, environment_id) else {
            return;
        };
        self.open(Page::Project(project.into()));
        self.start = Some(Start::new(project, place, true));
        self.show_conversation();
        self.derive_project();
    }

    /// Opens the start page of the project on screen with a task in its box: for an issue, a pull request or a branch.
    pub fn open_start_with(&mut self, name: String, words: String, issue: Option<&IssueInfo>) {
        let Some((group, data)) = self.group().zip(self.project()) else {
            return;
        };
        let (project, on) = (group.key.clone(), data.member.place.environment_id.clone());
        let issue = issue.map(|issue| (issues::target(data), issue.clone()));
        self.open_start(&project, Some(&on));
        if let Some(start) = &mut self.start {
            start.task = Some(Task { name, words, issue });
        }
    }

    pub fn has_task(&self) -> bool {
        self.start().is_some() && self.start.as_ref().is_some_and(|start| start.task.is_some())
    }

    /// The task that is not in the box of the start page yet.
    pub fn take_task(&mut self) -> Option<Task> {
        self.start()?;
        self.start.as_mut()?.task.take()
    }

    /// Closes the start page: the last tab shows again. A project without one keeps its empty page, beside Overview.
    pub fn close_start(&mut self) {
        let Some(project) = self.start().and(self.group()).map(|group| group.key.clone()) else {
            return;
        };
        match &mut self.start {
            Some(start) if self.tabs.last_active(&project).is_none() => {
                start.open = false;
                self.derive_project();
                self.show_tab(PanelTab::Overview);
            }
            _ => self.open(Page::Project(project)),
        }
    }

    /// Opens the start page of a project without a tab. It gives way to the first session, unless the tabs were put away,
    /// and stays closed once the person closed it.
    pub(super) fn offer_start(&mut self) {
        let Some(project) = self.group().map(|group| group.key.clone()) else {
            return;
        };
        let known = self.start.as_ref().is_some_and(|start| start.request.key == project);
        let may_have_some = self.group().is_some_and(|group| {
            let is_on = |at: &str| group.members.iter().any(|member| member.place.environment_id == at);
            reading(&self.snapshot.state, &List::Sessions).any(is_on)
        });
        if !known && !may_have_some && self.tabs(&project).is_empty() {
            let place = self.start_place(&project, None);
            let fresh = !self.away(&project).is_empty();
            self.start = place.map(|place| Start::new(&project, place, fresh));
        }
    }

    /// Starts a session of a project, linked to the issue of the task it begins with, and answers why it could not. Its
    /// tab shows once vibestd lists it, with the task's name, unless the person went on to something else. The session
    /// starts also when nobody waits for the answer.
    pub fn launch(
        &mut self,
        project: &str,
        environment_id: &str,
        harness: &str,
        prompt: &str,
        task: Option<Task>,
    ) -> Option<Job<Result<(), Error>>> {
        let on = environment_id.to_string();
        let (name, issue) = task.map(|task| (task.name, task.issue)).unzip();
        let job = self.launch_then(project, environment_id, harness, prompt, move |store, answer| {
            let launched = answer?;
            if let Some((target, issue)) = issue.flatten() {
                store.link_issue(target, &issue, &on, &launched.session_id);
            }
            Ok(())
        })?;
        if let Some(start) = &mut self.start {
            start.name = name;
        }
        Some(job)
    }

    fn launch_then<A: Send + 'static>(
        &mut self,
        project: &str,
        environment_id: &str,
        harness: &str,
        prompt: &str,
        then: impl FnOnce(&mut Self, Result<EntryLaunched, Error>) -> A + Send + 'static,
    ) -> Option<Job<A>> {
        let place = self.start_place(project, Some(environment_id))?;
        if self.group().is_none_or(|group| group.key != project) {
            self.open(Page::Project(project.into()));
        }
        let to = Target::project(&place.environment_id, &place.project_id);
        let open = self.start().is_some();
        self.start = Some(Start {
            open,
            starting: Some(harness.into()),
            ..Start::new(project, place, true)
        });
        self.derive_project();
        let answer = self.ask_to_launch(to.clone(), harness, prompt);
        Some(self.after(answer, move |store, answer| {
            store.launched(&to, answer.as_ref().ok());
            then(store, answer)
        }))
    }

    /// Starts a session from a menu, which is gone by the time of the answer: in a tab of its own, or beside a pane, where
    /// it is once vibestd lists it. `failed` is the title under which the store says why it could not.
    pub fn launch_from_menu(
        &mut self,
        project: &str,
        environment_id: &str,
        harness: &str,
        to: Option<Beside>,
        failed: String,
    ) {
        let tell = move |store: &mut Self, answer: Result<(), Error>| {
            if let Err(error) = answer {
                store.fail(failed, error.message());
            }
        };
        let Some(to) = to else {
            let told = move |store: &mut Self, answer: Result<EntryLaunched, Error>| tell(store, answer.map(|_| ()));
            if let Some(asked) = self.launch_then(project, environment_id, harness, "", told) {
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
        let answer = self.ask_to_launch(at, harness, "");
        let seat = move |store: &mut Self, answer: Result<EntryLaunched, Error>| {
            let answer = answer.map(|launched| {
                if !std::mem::take(&mut store.given_up) {
                    let pane = session_tab_key(&place.environment_id, &launched.session_id);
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
        harness: &str,
        prompt: &str,
    ) -> impl Future<Output = Result<EntryLaunched, Error>> + Send + 'static + use<> {
        let input = EntryLaunchInput {
            harness: Some(harness.into()),
            harness_session: Some(EntryHarnessSession::New),
            runtime: Some(RUNTIME.into()),
            // The terminal shows here, not in another window of the machine.
            focus: Some(false),
            prompt: Some(prompt.into()).filter(|prompt: &String| !prompt.is_empty()),
            ..EntryLaunchInput::default()
        };
        let client = self.client.clone();
        async move { client.session_launch(&to, &input).await }
    }

    /// Gives the sessions that were started for a place theirs, once they are listed.
    pub(super) fn take_seats(&mut self) {
        let listed = |(pane, _): &(String, Beside)| self.groups.iter().any(|group| session_of(group, pane).is_some());
        let (here, waiting): (Vec<_>, Vec<_>) = std::mem::take(&mut self.seats).into_iter().partition(listed);
        self.seats = waiting;
        for (pane, to) in here {
            self.opening = false;
            self.events.push(Event::TerminalOpened(pane.clone()));
            self.seat(&pane, &to);
        }
    }

    fn launched(&mut self, to: &Target, launched: Option<&EntryLaunched>) {
        let asked =
            |start: &&mut Start| start.starting.is_some() && to.project_id.as_ref() == Some(&start.place.project_id);
        let Some(start) = self.start.as_mut().filter(asked) else {
            return;
        };
        match launched {
            Some(launched) => {
                let session = json!({ "environmentId": to.environment_id, "sessionId": launched.session_id });
                start.request.launched = serde_json::from_value(session).ok();
            }
            None if start.open => start.starting = None,
            None => self.start = None,
        }
        self.follow();
    }

    /// Shows the session the start page gives way to, once it is listed.
    pub(super) fn follow(&mut self) {
        let request = self.start.as_ref().map(|start| &start.request);
        let session = request.and_then(|request| followed_top(self.group_of(&request.key)?, Some(request)));
        let session = session.map(|session| (session.environment_id().to_string(), session.id().to_string()));
        if let Some((environment_id, session_id)) = session {
            let key = session_tab_key(&environment_id, &session_id);
            let named = self.start.as_ref();
            let named = named.and_then(|start| Some((start.request.key.clone(), start.name.clone()?)));
            self.events.push(Event::TerminalOpened(key.clone()));
            self.open_session(&environment_id, &session_id);
            if let Some((project, name)) = named {
                self.rename_tab(&project, &key, Some(name));
            }
        }
    }
}
