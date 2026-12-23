//! confirm-text.ts and thread-title.ts: the names in a question, and the title of a terminal tab.

use serde::Deserialize;

use crate::attention::one_line;

const TITLE_WIDTH: usize = 46;
const NAMES_SHOWN: usize = 4;
const LIST_WIDTH: usize = 60;

fn width(c: char) -> usize {
    let wide = matches!(
        u32::from(c),
        0x1100..=0x115f
            | 0x2e80..=0xa4cf
            | 0xac00..=0xd7a3
            | 0xf900..=0xfaff
            | 0xfe30..=0xfe4f
            | 0xff00..=0xff60
            | 0xffe0..=0xffe6
    );
    if wide { 2 } else { 1 }
}

/// The start of the text that fits in `room` columns.
fn fitting(text: &str, room: usize) -> &str {
    let mut used = 0;
    let end = text.char_indices().find(|(_, c)| {
        used += width(*c);
        used > room
    });
    end.map_or(text, |(at, _)| &text[..at])
}

/// `Stop Review docs?`, on one line of the question.
pub fn confirm_title(verb: &str, name: &str) -> String {
    let room = TITLE_WIDTH - verb.len() - 2;
    let name = one_line(name);
    if fitting(&name, room) == name {
        return format!("{verb} {name}?");
    }
    let cut = fitting(&name, room - 1).trim_end_matches(|c: char| c.is_whitespace() || ",，:：;；".contains(c));
    format!("{verb} {cut}…?")
}

/// The names on one line: the same one once with its count, and how many more there are.
pub fn name_list(names: &[String]) -> String {
    let mut counts: Vec<(&str, usize)> = vec![];
    for name in names {
        match counts.iter_mut().find(|(known, _)| known == name) {
            Some((_, count)) => *count += 1,
            None => counts.push((name.as_str(), 1)),
        }
    }
    let entries: Vec<String> = counts
        .iter()
        .map(|(name, count)| match count {
            1 => name.to_string(),
            _ => format!("{name} ×{count}"),
        })
        .collect();
    let list = |shown: usize| {
        let list = entries[..shown].join(", ");
        match entries.len() - shown {
            0 => list,
            more => format!("{list} and {more} more"),
        }
    };
    (1..=entries.len().min(NAMES_SHOWN))
        .rev()
        .map(list)
        .find(|list| list.chars().map(width).sum::<usize>() <= LIST_WIDTH)
        .unwrap_or_default()
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct TitledTab {
    /// Its place in the space; the first is 1.
    pub index: usize,
    pub name: String,
    /// The person gave it its name.
    pub named: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Program {
    pub key: String,
    pub name: String,
    pub agent: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct TitledPane {
    pub terminal: Option<String>,
    /// What the terminal says it is.
    pub title: String,
    pub program: Option<Program>,
}

fn looks_like_path(title: &str) -> bool {
    title.starts_with(['~', '/']) || title.get(1..3) == Some(":\\") || title.contains('@')
}

/// What an agent says it does, else the name of the agent, else the place of the tab.
pub fn thread_title(tab: &TitledTab, panes: &[&TitledPane]) -> String {
    if tab.named {
        return tab.name.clone();
    }
    let agent = |pane: &&&TitledPane| pane.program.as_ref().is_some_and(|program| program.agent);
    let lead = panes
        .iter()
        .find(agent)
        .or_else(|| panes.iter().find(|pane| pane.terminal.is_some()))
        .or(panes.first());
    let program = lead.and_then(|pane| pane.program.as_ref());
    if let Some(pane) = lead {
        let raw = pane.title.trim();
        let title = raw.trim_start_matches(|c: char| !c.is_alphanumeric());
        if !title.is_empty()
            && pane.terminal.as_deref() != Some(title)
            && !looks_like_path(raw)
            && program.is_none_or(|program| program.key != title.to_lowercase())
        {
            return title.into();
        }
    }
    match program {
        Some(program) if program.agent => program.name.clone(),
        _ => format!("Terminal {}", tab.index),
    }
}
