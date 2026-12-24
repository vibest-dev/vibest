//! Opening a session: the start page of a project, and the wait for a session that was started here.

use std::future::Future;

use gpui_kit::{Context, Task};
use serde_json::json;
use vibest_api::types::{EntryHarnessSession, EntryLaunchInput, EntryLaunched};
use vibest_api::{Error, Target};
use vibest_state::groups::ProjectMember;
use vibest_state::panel_tabs::PanelTab;
use vibest_state::project_page::{StartPlace, StartRequest, followed_top};
use vibest_state::project_tabs::{TabEntry, session_tab_key};
use vibest_state::split_layout::Side;
use vibest_state::watch::{List, reading};

use super::{Page, Store, session_of};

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
    pub fn open_start(&mut self, project: &str, environment_id: Option<&str>, cx: &mut Context<Self>) {
        let Some(place) = self.start_place(project, environment_id) else {
            return;
        };
        self.open(Page::Project(project.into()), cx);
        self.start = Some(Start::new(project, place, true));
        self.show_conversation();
        self.derive_project();
    }

    /// Closes the start page: the last tab shows again. A project without one keeps its empty page, beside Overview.
    pub fn close_start(&mut self, cx: &mut Context<Self>) {
        let Some(project) = self.start().and(self.group()).map(|group| group.key.clone()) else {
            return;
        };
        match &mut self.start {
            Some(start) if self.tabs.last_active(&project).is_none() => {
                start.open = false;
                self.derive_project();
                self.show_tab(PanelTab::Overview, cx);
            }
            _ => self.open(Page::Project(project), cx),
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

    /// Starts a session of a project, and answers why it could not. Its tab shows once vibestd lists it, unless the
    /// person went on to something else.
    pub fn launch(
        &mut self,
        project: &str,
        environment_id: &str,
        harness: &str,
        prompt: &str,
        cx: &mut Context<Self>,
    ) -> Task<Result<(), Error>> {
        let Some(place) = self.start_place(project, Some(environment_id)) else {
            return Task::ready(Ok(()));
        };
        if self.group().is_none_or(|group| group.key != project) {
            self.open(Page::Project(project.into()), cx);
        }
        let to = Target::project(&place.environment_id, &place.project_id);
        let open = self.start().is_some();
        self.start = Some(Start {
            open,
            starting: Some(harness.into()),
            ..Start::new(project, place, true)
        });
        self.derive_project();
        cx.notify();
        let answer = self.ask_to_launch(to.clone(), harness, prompt);
        cx.spawn(async move |this, cx| {
            let answer = answer.await;
            let launched = answer.as_ref().ok();
            let _ = this.update(cx, |store, cx| store.launched(&to, launched, cx));
            answer.map(|_| ())
        })
    }

    fn ask_to_launch(
        &self,
        to: Target,
        harness: &str,
        prompt: &str,
    ) -> impl Future<Output = Result<EntryLaunched, Error>> + 'static + use<> {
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

    /// Starts a session of a project for a place beside a pane, and answers why it could not. It is there once vibestd
    /// lists it.
    pub fn launch_beside(
        &mut self,
        to: Beside,
        environment_id: &str,
        harness: &str,
        cx: &mut Context<Self>,
    ) -> Task<Result<(), Error>> {
        let Some(place) = self.start_place(&to.project, Some(environment_id)) else {
            return Task::ready(Ok(()));
        };
        self.show_place(&to, cx);
        let at = Target::project(&place.environment_id, &place.project_id);
        let answer = self.ask_to_launch(at, harness, "");
        cx.spawn(async move |this, cx| {
            let launched = answer.await?;
            let _ = this.update(cx, |store, cx| {
                let pane = session_tab_key(&place.environment_id, &launched.session_id);
                store.seats.push((pane, to));
                store.take_seats(cx);
            });
            Ok(())
        })
    }

    /// Gives the sessions that were started for a place theirs, once they are listed.
    pub(super) fn take_seats(&mut self, cx: &mut Context<Self>) {
        let listed = |(pane, _): &(String, Beside)| self.groups.iter().any(|group| session_of(group, pane).is_some());
        let (here, waiting): (Vec<_>, Vec<_>) = std::mem::take(&mut self.seats).into_iter().partition(listed);
        self.seats = waiting;
        for (pane, to) in here {
            self.seat(&pane, &to, cx);
        }
    }

    fn launched(&mut self, to: &Target, launched: Option<&EntryLaunched>, cx: &mut Context<Self>) {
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
        self.follow(cx);
        cx.notify();
    }

    /// Shows the session the start page gives way to, once it is listed.
    pub(super) fn follow(&mut self, cx: &mut Context<Self>) {
        let request = self.start.as_ref().map(|start| &start.request);
        let session = request.and_then(|request| followed_top(self.group_of(&request.key)?, Some(request)));
        let session = session.map(|session| (session.environment_id().to_string(), session.id().to_string()));
        if let Some((environment_id, session_id)) = session {
            self.open_session(&environment_id, &session_id, cx);
        }
    }
}