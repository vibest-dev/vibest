use std::process::ExitCode;

use futures_util::StreamExt;
use serde_json::Value;
use vibest_api_types::{EventSubscribeQuery, EventSubscribeQueryFollow, capabilities, endpoints};

use crate::caller::{CallerContext, check_user_only};
use crate::parse::Values;
use crate::rpc::{
    DispatchOutcome, block_on, connect_api_async, dispatch_api_error, dispatch_connect_error,
    ping_has_capability, write_stderr_line,
};

const NO_EVENTS_HERE: &str =
    "LaunchFailed: this vibestd does not serve events; run vibest daemon restart";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EventLsCommand {
    pub session: Option<String>,
    pub after: Option<i64>,
    pub follow: bool,
}

pub fn from_values(subcommand: &str, values: &Values) -> Option<EventLsCommand> {
    if subcommand != "ls" {
        return None;
    }
    Some(EventLsCommand {
        session: values.flag_string("session"),
        after: values.flag_int("after"),
        follow: values.flag_bool("follow"),
    })
}

async fn execute_event_ls_async(
    caller: &CallerContext,
    command: &EventLsCommand,
) -> DispatchOutcome {
    let (client, ping) = match connect_api_async(caller).await {
        Ok(pair) => pair,
        Err(error) => return dispatch_connect_error(error),
    };
    if !ping_has_capability(&ping, capabilities::EVENTS) {
        write_stderr_line(NO_EVENTS_HERE);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }

    let query = EventSubscribeQuery {
        session: command.session.clone(),
        after: command.after.map(|seq| seq.to_string()),
        follow: Some(if command.follow {
            EventSubscribeQueryFollow::True
        } else {
            EventSubscribeQueryFollow::False
        }),
    };

    let mut stream = match client
        .get_sse_query::<_, Value>(endpoints::EVENT_SUBSCRIBE.path, &query)
        .await
    {
        Ok(stream) => stream,
        Err(error) => return dispatch_api_error(error),
    };

    let ctrl_c = tokio::signal::ctrl_c();
    tokio::pin!(ctrl_c);

    loop {
        let next = tokio::select! {
            _ = &mut ctrl_c => {
                return DispatchOutcome::Exit(ExitCode::from(130));
            }
            item = stream.next() => item,
        };
        match next {
            None => return DispatchOutcome::Exit(ExitCode::SUCCESS),
            Some(Ok(event)) => {
                let Ok(encoded) = serde_json::to_string(&event) else {
                    write_stderr_line("InvalidResponse: failed to encode event");
                    return DispatchOutcome::Exit(ExitCode::FAILURE);
                };
                match crate::write_stdout_line_pipe_aware(&encoded) {
                    Ok(true) => {}
                    Ok(false) => return DispatchOutcome::Exit(ExitCode::SUCCESS),
                    Err(error) => {
                        write_stderr_line(&format!("IoError: {error}"));
                        return DispatchOutcome::Exit(ExitCode::FAILURE);
                    }
                }
            }
            Some(Err(error)) => return dispatch_api_error(error),
        }
    }
}

pub fn run(command: &EventLsCommand) -> DispatchOutcome {
    if let Err(refusal) = check_user_only("event ls") {
        write_stderr_line(&refusal);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    if command.after.is_some_and(|seq| seq < 0) {
        write_stderr_line("InvalidInput: --after must be a non-negative integer");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    let Some(caller) = CallerContext::from_env() else {
        write_stderr_line("IoError: could not determine current directory");
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    };
    block_on(execute_event_ls_async(&caller, command))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::Command;

    fn parse(tail: &[&str]) -> Option<EventLsCommand> {
        let mut argv = Vec::with_capacity(tail.len() + 1);
        argv.push("event");
        argv.extend_from_slice(tail);
        match crate::commands::parse(&argv)? {
            Command::EventLs(cmd) => Some(cmd),
            _ => None,
        }
    }

    #[test]
    fn parse_event_ls_variants() {
        assert_eq!(
            parse(&["ls"]),
            Some(EventLsCommand {
                session: None,
                after: None,
                follow: false,
            })
        );
        assert_eq!(
            parse(&["ls", "--session", "ses_1", "--after", "5", "--follow"]),
            Some(EventLsCommand {
                session: Some("ses_1".to_string()),
                after: Some(5),
                follow: true,
            })
        );
        assert_eq!(
            parse(&["ls", "--session=ses_2", "--after=0", "--no-follow"]),
            Some(EventLsCommand {
                session: Some("ses_2".to_string()),
                after: Some(0),
                follow: false,
            })
        );
        assert_eq!(parse(&["ls", "extra"]), None);
        assert_eq!(parse(&["ls", "--after", "abc"]), None);
    }
}
