use vibest_sock::Method;

mod project;
mod sessions;
mod system;
mod tools;

pub(super) const TEXT_DESC: &str =
    "The text, or - to read it from stdin. Put -- before it when it starts with -";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParamSpec {
    Arg(ArgSpec),
    Flag(FlagSpec),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CommandSpec {
    pub name: &'static str,
    pub alias: Option<&'static str>,
    pub group: Option<&'static str>,
    pub summary: Option<&'static str>,
    pub description: &'static str,
    pub hidden: bool,
    pub params: &'static [ParamSpec],
    pub commands: &'static [CommandSpec],
    pub call: Option<Call>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Call {
    pub method: Method,
    pub route: &'static str,
    pub wires: &'static [Wire],
    pub out: Out,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Wire {
    pub param: &'static str,
    pub key: &'static str,
    pub to: To,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum To {
    Path,
    Id,
    Query,
    QueryBool,
    Body,
    BodyList,
    BodyTrue,
    BodyStdin,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Out {
    Object,
    Array,
    Removed,
}

impl Call {
    pub const fn new(
        method: Method,
        route: &'static str,
        wires: &'static [Wire],
        out: Out,
    ) -> Self {
        Self {
            method,
            route,
            wires,
            out,
        }
    }
}

pub const fn wire(param: &'static str, key: &'static str, to: To) -> Wire {
    Wire { param, key, to }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FlagSpec {
    pub name: &'static str,
    pub aliases: &'static [&'static str],
    pub description: &'static str,
    pub kind: ValueKind,
    pub metavar: Option<&'static str>,
    pub hidden: bool,
    pub count: Count,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ArgSpec {
    pub name: &'static str,
    pub description: &'static str,
    pub kind: ValueKind,
    pub metavar: Option<&'static str>,
    pub count: Count,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ValueKind {
    Boolean,
    String,
    Int,
    Choice(&'static [&'static str]),
    KeyValue,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Count {
    Required,
    Optional,
    Default(DefaultValue),
    Repeated {
        min: Option<usize>,
        max: Option<usize>,
        optional: bool,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DefaultValue {
    Bool(bool),
    Text(&'static str),
}

impl ValueKind {
    pub const fn type_name(self) -> &'static str {
        match self {
            Self::Boolean => "boolean",
            Self::String => "string",
            Self::Int => "integer",
            Self::Choice(_) => "choice",
            Self::KeyValue => "key=value",
        }
    }

    pub const fn choices(self) -> &'static [&'static str] {
        match self {
            Self::Choice(values) => values,
            _ => &[],
        }
    }
}

impl FlagSpec {
    pub const fn new(
        name: &'static str,
        description: &'static str,
        kind: ValueKind,
        count: Count,
    ) -> Self {
        Self {
            name,
            aliases: &[],
            description,
            kind,
            metavar: None,
            hidden: false,
            count,
        }
    }

    pub const fn boolean(name: &'static str, description: &'static str) -> Self {
        Self::new(
            name,
            description,
            ValueKind::Boolean,
            Count::Default(DefaultValue::Bool(false)),
        )
    }

    pub const fn optional_string(name: &'static str, description: &'static str) -> Self {
        Self::new(name, description, ValueKind::String, Count::Optional)
    }

    pub const fn optional_int(name: &'static str, description: &'static str) -> Self {
        Self::new(name, description, ValueKind::Int, Count::Optional)
    }

    pub const fn repeated_string(name: &'static str, description: &'static str) -> Self {
        Self::new(
            name,
            description,
            ValueKind::String,
            Count::Repeated {
                min: Some(0),
                max: None,
                optional: false,
            },
        )
    }

    pub const fn aliases(self, aliases: &'static [&'static str]) -> Self {
        Self { aliases, ..self }
    }

    pub const fn metavar(self, metavar: &'static str) -> Self {
        Self {
            metavar: Some(metavar),
            ..self
        }
    }

    pub const fn hidden(self) -> Self {
        Self {
            hidden: true,
            ..self
        }
    }

    pub const fn is_boolean(&self) -> bool {
        matches!(self.kind, ValueKind::Boolean)
    }

    pub const fn is_optional(&self) -> bool {
        match self.count {
            Count::Required => false,
            Count::Optional | Count::Default(_) => true,
            Count::Repeated { min, optional, .. } => optional || matches!(min, None | Some(0)),
        }
    }

    pub const fn is_repeated(&self) -> bool {
        matches!(self.count, Count::Repeated { .. })
    }
}

impl ArgSpec {
    pub const fn required_string(name: &'static str, description: &'static str) -> Self {
        Self {
            name,
            description,
            kind: ValueKind::String,
            metavar: None,
            count: Count::Required,
        }
    }

    pub const fn optional_string(name: &'static str, description: &'static str) -> Self {
        Self {
            name,
            description,
            kind: ValueKind::String,
            metavar: None,
            count: Count::Optional,
        }
    }

    pub const fn metavar(self, metavar: &'static str) -> Self {
        Self {
            metavar: Some(metavar),
            ..self
        }
    }

    pub const fn count(self, count: Count) -> Self {
        Self { count, ..self }
    }

    pub const fn is_variadic(&self) -> bool {
        matches!(self.count, Count::Repeated { .. })
    }

    pub const fn is_required(&self) -> bool {
        match self.count {
            Count::Required => true,
            Count::Repeated {
                min: Some(min),
                optional: false,
                ..
            } => min > 0,
            _ => false,
        }
    }
}

impl CommandSpec {
    pub const fn new(name: &'static str, description: &'static str) -> Self {
        Self {
            name,
            alias: None,
            group: None,
            summary: None,
            description,
            hidden: false,
            params: &[],
            commands: &[],
            call: None,
        }
    }

    pub const fn call(self, call: Call) -> Self {
        Self {
            call: Some(call),
            ..self
        }
    }

    pub const fn alias(self, alias: &'static str) -> Self {
        Self {
            alias: Some(alias),
            ..self
        }
    }

    pub const fn group(self, group: &'static str) -> Self {
        Self {
            group: Some(group),
            ..self
        }
    }

    pub const fn summary(self, summary: &'static str) -> Self {
        Self {
            summary: Some(summary),
            ..self
        }
    }

    pub const fn hidden(self) -> Self {
        Self {
            hidden: true,
            ..self
        }
    }

    pub const fn params(self, params: &'static [ParamSpec]) -> Self {
        Self { params, ..self }
    }

    pub const fn commands(self, commands: &'static [CommandSpec]) -> Self {
        Self { commands, ..self }
    }

    pub fn args(&self) -> impl Iterator<Item = &'static ArgSpec> {
        self.params.iter().filter_map(|param| match param {
            ParamSpec::Arg(arg) => Some(arg),
            ParamSpec::Flag(_) => None,
        })
    }

    pub fn flags(&self) -> impl Iterator<Item = &'static FlagSpec> {
        self.params.iter().filter_map(|param| match param {
            ParamSpec::Flag(flag) => Some(flag),
            ParamSpec::Arg(_) => None,
        })
    }

    pub fn has_args(&self) -> bool {
        self.params
            .iter()
            .any(|param| matches!(param, ParamSpec::Arg(_)))
    }

    pub fn find_subcommand(&self, token: &str) -> Option<&'static CommandSpec> {
        self.commands
            .iter()
            .find(|sub| sub.name == token || sub.alias == Some(token))
    }

    pub fn has_visible_subcommands(&self) -> bool {
        self.commands.iter().any(|sub| !sub.hidden)
    }

    pub fn visible_subcommand_groups(
        &self,
    ) -> Vec<(Option<&'static str>, Vec<&'static CommandSpec>)> {
        let mut ungrouped = Vec::new();
        let mut named: Vec<(&'static str, Vec<&'static CommandSpec>)> = Vec::new();

        for sub in self.commands {
            if sub.hidden {
                continue;
            }
            match sub.group {
                None => ungrouped.push(sub),
                Some(group) => {
                    if let Some((_, list)) = named.iter_mut().find(|(name, _)| *name == group) {
                        list.push(sub);
                    } else {
                        named.push((group, vec![sub]));
                    }
                }
            }
        }

        let mut groups = Vec::new();
        if !ungrouped.is_empty() {
            groups.push((None, ungrouped));
        }
        for (name, list) in named {
            groups.push((Some(name), list));
        }
        groups
    }
}

pub const ROOT_HELP_FOOTER: &str = "PATHS\n  Home      ~/.vibest (override with VIBEST_HOME)\n  Config    ~/.vibest/vibest.json\n  Logs      ~/.vibest/vibestd.log\n\nFOR AI AGENTS\n  Skills matching this vibest ship inside it. SKIP if the relevant vibest skill is already in your context.\n  Otherwise read a skill instead of guessing flags:\n  vibest skill ls                    List built-in skills\n  vibest skill get core              Core workflow guide (routes to delegate, pipeline, mcp)\n  vibest skill get <name>            Load a skill";

pub const BUILTINS: &[FlagSpec] = &[
    FlagSpec::boolean("help", "Show help information").aliases(&["h"]),
    FlagSpec::boolean("version", "Show version information").aliases(&["v"]),
];

const ROOT_COMMANDS: &[CommandSpec] = &[
    sessions::RUN,
    sessions::LS,
    sessions::SEND,
    sessions::RESULT,
    sessions::PEEK,
    sessions::INTERRUPT,
    sessions::STOP,
    sessions::ARCHIVE,
    sessions::SESSION,
    project::PROJECT,
    project::ISSUE,
    project::ATTENTION,
    tools::HARNESS,
    tools::AGENT,
    tools::MCP,
    tools::AUTOMATION,
    tools::MACHINE,
    tools::SKILL,
    system::STATUS,
    system::ONBOARD,
    system::DOCTOR,
    system::COMPLETION,
    system::UPDATE,
    system::SERVER,
    system::AUTH,
    system::SECRET,
    system::LOGIN,
    system::CONNECT,
];

pub const ROOT_SPEC: CommandSpec = CommandSpec::new(
    "vibest",
    "In a project directory, open its entry session in this terminal. --new starts a new conversation",
)
.params(sessions::ENTRY_PARAMS)
.commands(ROOT_COMMANDS);
