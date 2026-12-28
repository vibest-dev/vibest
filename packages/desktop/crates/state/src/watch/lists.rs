//! What the machines said of their lists: which could not say one, and why, and which have not said one yet.

use std::collections::HashSet;

use super::List;
use crate::model::{HERE_WITHIN, Watched, is_connected};

/// Why a list could not be read; None when it could, and while the first read is under way.
pub fn why_unread<'a>(state: &'a Watched, environment_id: &str, list: List) -> Option<&'a str> {
    let ended = state.lists.get(&(environment_id.to_string(), list))?;
    ended.as_ref().err().map(String::as_str)
}

/// This computer and the machines that answer: the id and the name of each.
fn answering(state: &Watched) -> impl Iterator<Item = (&str, &str)> {
    let local = state.local_environment_id.as_deref();
    let others = state.environments.iter().filter(|machine| is_connected(machine));
    let others = others.map(|machine| (machine.environment_id.as_str(), machine.name.as_str()));
    let others = others.filter(move |(id, _)| Some(*id) != local);
    local.map(|id| (id, HERE_WITHIN)).into_iter().chain(others)
}

/// A line for each machine that could not say this list, with why.
pub fn unread_lines(state: &Watched, list: &List) -> Vec<String> {
    unread_lines_of(state, list, |_| true)
}

/// The same of some machines, by their ids.
pub fn unread_lines_of(state: &Watched, list: &List, is_of: impl Fn(&str) -> bool) -> Vec<String> {
    let lines = answering(state).filter(|(id, _)| is_of(id)).filter_map(|(id, name)| {
        let why = why_unread(state, id, list.clone())?;
        Some(format!("Couldn't load {} from {name}: {why}", list.word()))
    });
    lines.collect()
}

/// The machines that answer and have not said this list yet.
pub fn reading<'a>(state: &'a Watched, list: &'a List) -> impl Iterator<Item = &'a str> {
    let ids = answering(state).map(|(id, _)| id);
    ids.filter(move |id| !state.lists.contains_key(&(id.to_string(), list.clone())))
}

pub fn is_reading(state: &Watched, list: &List) -> bool {
    reading(state, list).next().is_some()
}

/// The machines whose projects and sessions were not read yet; None before the first answer and while vibest does not
/// answer.
pub fn pending_environments(state: &Watched) -> Option<HashSet<&str>> {
    let local = state
        .local_environment_id
        .as_deref()
        .filter(|_| state.note.is_empty())?;
    let environments = state.environments.iter().map(|e| e.environment_id.as_str());
    let mut pending: HashSet<&str> = std::iter::once(local).chain(environments).collect();
    let read = |id: &str, list: List| matches!(state.lists.get(&(id.to_string(), list)), Some(Ok(())));
    pending.retain(|id| !read(id, List::Projects) || !read(id, List::Sessions));
    Some(pending)
}
