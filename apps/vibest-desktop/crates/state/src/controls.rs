//! What the person changes of the agent from the chat: its model, its effort and the commands the chat finishes
//! (`experimental.session.chat`), by the rules packages/app-api/src/chat.ts keeps for the web and phone field.

use serde::Serialize;
use vibest_api::types::{
    HarnessModel, SessionChat, SessionChatAsked, SessionChatAskedStatus as Status, SessionChatChanges,
    SessionChatControl as Control, SessionChatControlCommand, SessionChatControlCommandType, SessionChatControlEffort,
    SessionChatControlEffortType, SessionChatControlModel, SessionChatControlModelType, SessionChatModel,
};

/// What the field holds when it is sent.
#[derive(Debug)]
pub enum Entered {
    Message,
    /// A command the chat finishes.
    Control(Control),
    /// Why it is not sent.
    Refused(String),
}

/// A command the chat finishes is a change of the agent; one that works in its terminal only is not sent.
pub fn entered(text: &str, files: bool, chat: &SessionChat) -> Entered {
    let Some((name, args)) = command_of(text) else {
        return Entered::Message;
    };
    if chat.commands.iter().any(|command| command.name == name) {
        return match files {
            false => Entered::Control(command(name, args)),
            true => Entered::Refused(format!("/{name} takes no files. Remove them first.")),
        };
    }
    match chat.terminal_commands.iter().any(|command| command == name) {
        true => Entered::Refused(format!("/{name} works only in the agent's terminal.")),
        false => Entered::Message,
    }
}

/// `/name args`: the name and the rest.
fn command_of(text: &str) -> Option<(&str, &str)> {
    let rest = text.strip_prefix('/')?;
    let (name, args) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
    (!name.is_empty()).then_some((name, args.trim_start()))
}

pub fn command(name: &str, args: &str) -> Control {
    let (name, args) = (name.to_string(), args.to_string());
    let type_ = SessionChatControlCommandType::Command;
    Control::Command(SessionChatControlCommand { name, args, type_ })
}

pub fn model(provider: Option<String>, model: String) -> Control {
    let type_ = SessionChatControlModelType::Model;
    Control::Model(SessionChatControlModel { provider, model, type_ })
}

pub fn effort(effort: String) -> Control {
    let type_ = SessionChatControlEffortType::Effort;
    Control::Effort(SessionChatControlEffort { effort, type_ })
}

/// Whether the agent runs with this model of its harness.
pub fn runs(model: &SessionChatModel, each: &HarnessModel) -> bool {
    each.model_id == model.model
        && each
            .provider
            .as_ref()
            .is_none_or(|provider| Some(provider) == model.provider.as_ref())
}

/// A choice under the field: its name, what it is now, and what it can become.
pub struct Setting {
    pub name: &'static str,
    pub value: String,
    pub options: Vec<Choice>,
}

pub struct Choice {
    pub label: String,
    pub current: bool,
    pub control: Control,
}

/// The model and the effort, which can be changed only when vibestd says so and the models are known.
pub fn settings(chat: &SessionChat, models: &[HarnessModel]) -> Vec<Setting> {
    let mut settings = vec![];
    if let Some(now) = &chat.model {
        let options = models.iter().map(|each| Choice {
            label: [each.provider.as_deref(), Some(each.name.as_str())]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" / "),
            current: runs(now, each),
            control: model(each.provider.clone(), each.model_id.clone()),
        });
        settings.push(Setting {
            name: "Model",
            value: models
                .iter()
                .find(|each| runs(now, each))
                .map_or(now.model.clone(), |each| each.name.clone()),
            options: options.collect(),
        });
    }
    if !chat.efforts.is_empty() {
        let efforts = chat.changes.as_ref().map_or(&[][..], |_| chat.efforts.as_slice());
        let options = efforts.iter().map(|each| Choice {
            label: each.clone(),
            current: chat.effort.as_ref() == Some(each),
            control: effort(each.clone()),
        });
        settings.push(Setting {
            name: "Effort",
            value: chat.effort.clone().unwrap_or_else(|| "Effort".into()),
            options: options.collect(),
        });
    }
    settings
}

/// Said under the choices when a change also reaches new sessions.
pub fn note(chat: &SessionChat, harness: &str) -> Option<String> {
    matches!(chat.changes, Some(SessionChatChanges::Default))
        .then(|| format!("Also becomes your default for new {harness} sessions"))
}

/// How full the context is.
pub fn used(chat: &SessionChat) -> Option<String> {
    let context = chat.context.as_ref()?;
    let (tokens, window) = (number(&context.tokens)?, number(&context.window)?);
    (window > 0.).then(|| format!("{}% of context used", (tokens / window * 100.).round()))
}

/// A count the contract writes as a number, or as a word for what no number is.
fn number(value: &impl Serialize) -> Option<f64> {
    serde_json::to_value(value).ok()?.as_f64()
}

/// What became of a change, or None when it ended without a word.
pub fn said(asked: &SessionChatAsked, models: &[HarnessModel]) -> Option<String> {
    let what = match &asked.control {
        Control::Model(change) => {
            let known = models.iter().find(|each| each.model_id == change.model);
            format!(
                "Model {}",
                known.map_or(change.model.as_str(), |each| each.name.as_str())
            )
        }
        Control::Effort(change) => format!("Effort {}", change.effort),
        Control::Command(command) => format!("/{} {}", command.name, command.args).trim_end().to_string(),
    };
    match (&asked.status, &asked.text) {
        (Status::Waiting, _) => Some(format!("{what}: waiting for the agent")),
        (Status::Failed, None) => Some(format!("{what} failed")),
        (Status::Failed, Some(text)) => Some(format!("{what} failed: {text}")),
        (Status::Done, text) => text.as_ref().map(|text| format!("{what}: {text}")),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn chat() -> SessionChat {
        serde_json::from_value(json!({
            "model": { "provider": null, "model": "m1" }, "effort": "high", "efforts": ["low", "high"],
            "context": { "tokens": 50000, "window": 200000 },
            "commands": [{ "name": "compact", "description": "Compact" }], "terminalCommands": ["login"],
            "changes": "default", "controls": []
        }))
        .unwrap()
    }

    #[test]
    fn a_command_of_the_chat_is_a_change_and_one_of_the_terminal_is_refused() {
        let chat = chat();
        assert!(
            matches!(entered("/compact now", false, &chat), Entered::Control(Control::Command(c)) if c.args == "now")
        );
        assert!(matches!(entered("/compact", true, &chat), Entered::Refused(_)));
        assert!(matches!(entered("/login", false, &chat), Entered::Refused(why) if why.contains("terminal")));
        assert!(matches!(entered("/other", false, &chat), Entered::Message));
        assert_eq!(used(&chat).as_deref(), Some("25% of context used"));
        assert!(note(&chat, "claude").is_some());
    }

    #[test]
    fn the_model_the_agent_runs_is_the_current_choice() {
        let models: Vec<HarnessModel> = serde_json::from_value(json!([
            { "modelId": "m1", "name": "One", "default": true }, { "modelId": "m2", "name": "Two", "default": false }
        ]))
        .unwrap();
        let settings = settings(&chat(), &models);
        assert_eq!(settings[0].value, "One");
        let current: Vec<bool> = settings[0].options.iter().map(|choice| choice.current).collect();
        assert_eq!(current, [true, false]);
        assert_eq!(settings[1].options.len(), 2, "the effort can be changed");
    }

    #[test]
    fn a_change_says_what_became_of_it() {
        let asked = |status: &str, text: Option<&str>| -> SessionChatAsked {
            serde_json::from_value(json!({ "controlId": "c1", "status": status, "text": text,
                "control": { "type": "command", "name": "compact", "args": "" } }))
            .unwrap()
        };
        assert_eq!(
            said(&asked("waiting", None), &[]).as_deref(),
            Some("/compact: waiting for the agent")
        );
        assert_eq!(
            said(&asked("failed", Some("No")), &[]).as_deref(),
            Some("/compact failed: No")
        );
        assert_eq!(said(&asked("done", None), &[]), None);
    }
}
