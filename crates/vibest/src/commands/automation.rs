mod create;

use crate::parse::Values;

pub use self::create::{AutomationCreateOptions, run_create};

pub fn from_values(values: &Values) -> Option<Box<AutomationCreateOptions>> {
    Some(Box::new(AutomationCreateOptions {
        name: values.arg_string("name")?,
        at: values.flag_string("at"),
        every: values.flag_string("every"),
        cron: values.flag_string("cron"),
        event_server: values.flag_string("event-server"),
        event: values.flag_string("event"),
        event_args: values.flag_string("event-args"),
        tz: values.flag_string("tz"),
        expires: values.flag_string("expires"),
        prompt: values.flag_string("prompt"),
        code: values.flag_string("code"),
        code_file: values.flag_string("code-file"),
        args: values.flag_string("args"),
        session: values.flag_string("session"),
        agent: values.flag_string("agent"),
    }))
}
