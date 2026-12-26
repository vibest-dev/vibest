//! The field of the start page: what the agent starts with, what there is to choose from, and the start itself with what
//! the person wrote.

use vibest_api::types::{
    AgentPageDataItem as Role, EntryLaunchInput, EntryLaunchInputFilesItem, EntryLaunched, HarnessModel, SessionModel,
};
use vibest_api::{Error, Target};
use vibest_state::composer::Letter;
use vibest_state::harness::harness_view;
use vibest_state::runs::starts;
use vibest_state::start::{chosen_harness, is_start, names, start_key, with_task};

use super::Store;
use super::chat::files;
use super::launch::Task;

impl Store {
    /// What the field of the start page on screen is kept under.
    pub fn start_key(&self) -> Option<String> {
        self.start()?;
        Some(start_key(&self.group()?.key))
    }

    /// The harness that starts: the one the person chose last, when it can on the page's machine.
    pub fn start_harness(&self) -> Option<String> {
        let view = harness_view(&self.snapshot.state, &self.start()?.environment_id);
        let harness = chosen_harness(&view.harnesses, self.chosen.harness.as_deref())?;
        Some(harness.id.clone())
    }

    pub fn choose_harness(&mut self, harness: &str) {
        self.chosen.take_harness(harness);
    }

    /// The roles that an agent can have on the page's machine.
    pub fn roles(&self) -> &[Role] {
        let roles = self.start().and_then(|at| self.roles.get(&at.environment_id));
        roles.map_or(&[], Vec::as_slice)
    }

    /// The role the person chose last, when that machine has it.
    pub fn start_role(&self) -> Option<&Role> {
        let chosen = self.chosen.role.as_deref()?;
        self.roles().iter().find(|role| role.agent_id == chosen)
    }

    pub fn choose_role(&mut self, role: Option<&str>) {
        let role = self.roles().iter().find(|each| Some(each.agent_id.as_str()) == role);
        let role = role.cloned();
        self.chosen.take_role(role.as_ref());
    }

    pub(super) fn choose_start_model(&mut self, provider: Option<String>, model: String) {
        if let Some(harness) = self.start_harness() {
            self.chosen.take_model(&harness, provider, model);
        }
    }

    /// What the agent of the start page will run with, and the models of its harness.
    pub(super) fn starts(&self) -> Option<(Option<SessionModel>, &[HarnessModel])> {
        let (on, harness) = (self.start()?.environment_id.clone(), self.start_harness()?);
        let (provider, model) = self.chosen.runs(&harness);
        let models = self.models.get(&(on, harness.clone(), None));
        let models = models.map_or(&[][..], Vec::as_slice);
        Some((starts(provider, model, models), models))
    }

    /// The machine and the harness that the choices of the start page on screen are of.
    fn choices_of(&self) -> Option<(String, Option<String>)> {
        Some((self.start()?.environment_id.clone(), self.start_harness()))
    }

    /// Whether they are other ones than those that were read last.
    pub fn lacks_choices(&self) -> bool {
        self.choices_read != self.choices_of()
    }

    /// Reads the roles of the machine, and the models of the harness.
    pub fn read_choices(&mut self) {
        self.choices_read = self.choices_of();
        let Some((on, harness)) = self.choices_read.clone() else {
            return;
        };
        if let Some(harness) = harness {
            self.read_models((on.clone(), harness, None));
        }
        let (client, target) = (self.client.clone(), Target::environment(&on));
        let answer = async move { client.agent_list(&target).await };
        // The page goes without roles where they cannot be read.
        let take = move |store: &mut Self, answer: Result<_, Error>| {
            store.roles.insert(on, answer.unwrap_or_default());
        };
        self.after(answer, take).detach();
    }

    /// Whether the start page on screen was opened for something that its field does not say yet.
    pub fn has_task(&self) -> bool {
        self.start().is_some() && self.start.as_ref().is_some_and(|start| start.task.is_some())
    }

    /// Takes that, and answers what the field says then: it goes below what the person wrote, in place of what the
    /// field was begun for before.
    pub fn take_task(&mut self, written: &str) -> Option<String> {
        self.start()?;
        let project = self.group()?.key.clone();
        let task = self.start.as_mut()?.task.take()?;
        let before = self.begun.get(&project).map(|before| before.words.as_str());
        let words = with_task(written, before, &task.words);
        self.begun.insert(project, task);
        Some(words)
    }

    /// Why the harness that was started last from the page on screen did not.
    pub fn start_refusal(&self) -> Option<(&str, &str)> {
        self.start()?;
        let (harness, why) = self.start.as_ref()?.refused.as_ref()?;
        Some((harness.as_str(), why.as_str()))
    }

    /// Starts an agent with what is in the field of the start page, linked to the issue that it was begun for. It comes
    /// back into the field when the agent does not start.
    pub(super) fn start_agent(&mut self, letter: Letter) -> Result<(), Letter> {
        let page = self.group().zip(self.start()).filter(|_| self.starting().is_none());
        let page = page.map(|(group, at)| (group.key.clone(), at.environment_id.clone()));
        let Some(((project, on), harness)) = page.zip(self.start_harness()) else {
            return Err(letter);
        };
        let names_it = |task: &&Task| {
            let what = task.name.split(' ').next();
            what.is_some_and(|what| names(&letter.text, what))
        };
        let task = self.begun.get(&project).filter(names_it).cloned();
        let (name, issue) = task.map(|task| (task.name, task.issue)).unzip();
        let (provider, model) = self.chosen.runs(&harness);
        let input = EntryLaunchInput {
            harness: Some(harness.clone()),
            provider: provider.map(String::from),
            model: model.map(String::from),
            agent: self.start_role().map(|role| role.agent_id.clone()),
            prompt: Some(letter.text.clone()).filter(|words| !words.is_empty()),
            files: files(letter.clone(), |name, content| EntryLaunchInputFilesItem {
                name,
                content,
            }),
            ..EntryLaunchInput::default()
        };
        let written = letter.clone();
        let then = {
            let (project, on) = (project.clone(), on.clone());
            move |store: &mut Self, answer: Result<EntryLaunched, Error>| match answer {
                Ok(launched) => {
                    store.begun.remove(&project);
                    if let Some((target, issue)) = issue.flatten() {
                        store.link_issue(target, &issue, &on, &launched.session_id);
                    }
                }
                Err(error) => {
                    let start = store.start.as_mut().filter(|start| start.request.key == project);
                    if let Some(start) = start {
                        start.refused = Some((harness, error.message()));
                    }
                    store.give_back(&start_key(&project), letter);
                }
            }
        };
        let asked = self.launch_then(&project, &on, input, then).ok_or(written)?;
        asked.detach();
        if let Some(start) = &mut self.start {
            start.name = name;
        }
        Ok(())
    }

    pub(super) fn is_start(&self, pane: &str) -> bool {
        is_start(pane) && self.start_key().as_deref() == Some(pane)
    }
}
