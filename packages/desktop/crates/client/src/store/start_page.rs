//! The field of a start page: what the agent starts with, what there is to choose from, and the start itself with what
//! the person wrote. Projects beside each other have one each; what the person chose is the same for all.

use std::collections::BTreeSet;
use vibest_state::identity::{Field, ProjectKey};

use vibest_api::types::{
    AgentPageDataItem as Role, EntryLaunchInput, EntryLaunchInputFilesItem, EntryLaunched, HarnessModel, SessionModel,
};
use vibest_api::{Error, Target};
use vibest_state::composer::Letter;
use vibest_state::harness::harness_view;
use vibest_state::runs::starts;
use vibest_state::start::{chosen_harness, names, with_task};

use super::Store;
use super::chat::files;
use super::launch::{StartRefusal, Task};
use crate::cores::{Fix, Refusal};

impl Store {
    /// What the field of the start page in use is kept under.
    pub fn start_field(&self) -> Option<Field> {
        Some(Field::Start {
            project: self.start().and(self.group())?.key.clone(),
        })
    }

    /// The harness that starts: the one the person chose last, when it can on the page's machine.
    pub fn start_harness(&self, project: &ProjectKey) -> Option<String> {
        let view = harness_view(&self.snapshot.state, &self.start_page(project)?.place.environment_id);
        let harness = chosen_harness(&view.harnesses, self.chosen.harness.as_deref())?;
        Some(harness.id.clone())
    }

    pub fn choose_harness(&mut self, harness: &str) {
        self.chosen.take_harness(harness);
    }

    /// The roles that an agent can have on the page's machine.
    pub fn roles(&self, project: &ProjectKey) -> &[Role] {
        let page = self.start_page(project);
        let roles = page.and_then(|start| self.roles.get(&start.place.environment_id));
        roles.map_or(&[], Vec::as_slice)
    }

    /// The role the person chose last, when that machine has it.
    pub fn start_role(&self, project: &ProjectKey) -> Option<&Role> {
        let chosen = self.chosen.role.as_deref()?;
        self.roles(project).iter().find(|role| role.agent_id == chosen)
    }

    pub fn choose_role(&mut self, project: &ProjectKey, role: Option<&str>) {
        let mut roles = self.roles(project).iter();
        let role = roles.find(|each| Some(each.agent_id.as_str()) == role).cloned();
        self.chosen.take_role(role.as_ref());
    }

    pub(super) fn choose_start_model(&mut self, project: &ProjectKey, provider: Option<String>, model: String) {
        if let Some(harness) = self.start_harness(project) {
            self.chosen.take_model(&harness, provider, model);
        }
    }

    /// What the agent of a start page will run with, and the models of its harness.
    pub(super) fn start_runs(&self, project: &ProjectKey) -> Option<(Option<SessionModel>, &[HarnessModel])> {
        let on = self.start_page(project)?.place.environment_id.clone();
        let harness = self.start_harness(project)?;
        let (provider, model) = self.chosen.runs(&harness);
        let models = self.models.get(&(on, harness.clone(), None));
        let models = models.map_or(&[][..], Vec::as_slice);
        Some((starts(provider, model, models), models))
    }

    /// The machines and the harnesses that the choices of the start pages on screen are of.
    fn choices_of(&self) -> BTreeSet<(String, Option<String>)> {
        let projects = self.together().into_iter();
        let choices = projects.filter_map(|project| {
            let on = self.start_page(&project)?.place.environment_id.clone();
            Some((on, self.start_harness(&project)))
        });
        choices.collect()
    }

    /// Whether they are other ones than those that were read last.
    pub fn lacks_choices(&self) -> bool {
        self.choices_read != self.choices_of()
    }

    /// Reads the roles of each machine, and the models of each harness, that were not read for the pages before.
    pub fn read_choices(&mut self) {
        let now = self.choices_of();
        let before = std::mem::replace(&mut self.choices_read, now.clone());
        for (on, harness) in now.difference(&before) {
            if let Some(harness) = harness {
                self.read_models((on.clone(), harness.clone(), None));
            }
            let (client, target, on) = (self.client.clone(), Target::environment(on), on.clone());
            let answer = async move { client.agent_list(&target).await };
            // The page goes without roles where they cannot be read.
            let take = move |store: &mut Self, answer: Result<_, Error>| {
                store.roles.insert(on, answer.unwrap_or_default());
            };
            self.after(answer, take).detach();
        }
    }

    /// Whether the start page in use was opened for something that its field does not say yet.
    pub fn has_task(&self) -> bool {
        let start = self.group().and_then(|group| self.start_page(&group.key));
        start.is_some_and(|start| start.task.is_some())
    }

    /// Takes that, and answers what the field says then: it goes below what the person wrote, in place of what the
    /// field was begun for before.
    pub fn take_task(&mut self, written: &str) -> Option<String> {
        let project = self.start().and(self.group())?.key.clone();
        let task = self.start_mut(&project)?.task.take()?;
        let before = self.begun.get(&project).map(|before| before.words.as_str());
        let words = with_task(written, before, &task.words);
        self.begun.insert(project, task);
        Some(words)
    }

    /// Why the harness that was started last on `environment_id` from the start page of a project did not.
    pub fn start_refusal(&self, project: &ProjectKey, environment_id: &str) -> Option<(&str, &str)> {
        let refused = self.start_page(project)?.refused.as_ref()?;
        (refused.environment_id == environment_id).then_some((refused.harness.as_str(), refused.why.as_str()))
    }

    /// Clears local herdr-core launch refusals once herdr-core answers again.
    pub(super) fn clear_core_refusals(&mut self) -> bool {
        let Some(local) = self.snapshot.state.local_environment_id.as_deref() else {
            return false;
        };
        let mut cleared = false;
        for start in &mut self.starts {
            if start
                .refused
                .as_ref()
                .is_some_and(|refused| refused.environment_id == local && Fix::of_message(&refused.why).is_some())
            {
                start.refused = None;
                cleared = true;
            }
        }
        cleared
    }

    /// Updates local herdr-core launch refusals to what is needed now (for instance Start once Install placed `hc`).
    pub(super) fn replace_core_refusals(&mut self, next: Fix) {
        let Some(local) = self.snapshot.state.local_environment_id.as_deref() else {
            return;
        };
        for start in &mut self.starts {
            if let Some(refused) = start.refused.as_mut()
                && refused.environment_id == local
                && Fix::of_message(&refused.why).is_some()
            {
                refused.why = next.line().to_owned();
            }
        }
    }

    /// Keeps any local herdr-core refusal on New session aligned with a fresh probe of this computer's core.
    pub fn sync_core_refusals(&mut self, version: &Result<String, Refusal>) {
        match version {
            Ok(_) => {
                self.clear_core_refusals();
            }
            Err(refusal) => {
                if let Some(next) = Fix::of(refusal) {
                    self.replace_core_refusals(next);
                }
            }
        }
    }

    /// Starts an agent with what is in the field of a start page, linked to the issue that it was begun for. It comes
    /// back into the field when the agent does not start.
    pub(super) fn start_agent(&mut self, project: &ProjectKey, letter: Letter) -> Result<(), Letter> {
        let page = self.start_page(project).filter(|_| self.starting_in(project).is_none());
        let on = page.map(|start| start.place.environment_id.clone());
        let Some((on, harness)) = on.zip(self.start_harness(project)) else {
            return Err(letter);
        };
        let names_it = |task: &&Task| {
            let what = task.name.split(' ').next();
            what.is_some_and(|what| names(&letter.text, what))
        };
        let task = self.begun.get(project).filter(names_it).cloned();
        let (name, issue) = task.map(|task| (task.name, task.issue)).unzip();
        let (provider, model) = self.chosen.runs(&harness);
        let input = EntryLaunchInput {
            harness: Some(harness.clone()),
            provider: provider.map(String::from),
            model: model.map(String::from),
            agent: self.start_role(project).map(|role| role.agent_id.clone()),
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
                    if let Some(at) = issue.flatten() {
                        store.link_issue(at, &on, &launched.session_id);
                    }
                }
                Err(error) => {
                    if let Some(start) = store.start_mut(&project) {
                        start.refused = Some(StartRefusal {
                            environment_id: on,
                            harness,
                            why: error.message(),
                        });
                    }
                    store.returned.push((Field::Start { project }, letter));
                }
            }
        };
        let asked = self.launch_then(project, &on, input, then).ok_or(written)?;
        asked.detach();
        if let Some(start) = self.start_mut(project) {
            start.name = name;
        }
        Ok(())
    }
}
