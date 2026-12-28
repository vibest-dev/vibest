//! The identities shared by the lists, panes and drafts. Only Rune element names need a text representation.

use std::fmt;

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(untagged, rename_all_fields = "camelCase")]
pub enum ProjectKey {
    Repositories { repositories: Vec<String> },
    Folder { environment_id: String, directory: String },
}

impl ProjectKey {
    pub fn repository(identity: &str) -> Self {
        Self::Repositories {
            repositories: vec![identity.into()],
        }
    }
}

impl fmt::Display for ProjectKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Repositories { repositories } => match repositories.as_slice() {
                [one] => f.write_str(one),
                _ => write!(f, "repositories:{repositories:?}"),
            },
            Self::Folder {
                environment_id,
                directory,
            } => write!(f, "environment:{environment_id}:{directory}"),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum RowId {
    Session {
        environment_id: String,
        session_id: String,
    },
    Terminal {
        environment_id: String,
        terminal_id: String,
    },
}

impl RowId {
    pub fn session(environment_id: &str, session_id: &str) -> Self {
        Self::Session {
            environment_id: environment_id.into(),
            session_id: session_id.into(),
        }
    }

    pub fn terminal(environment_id: &str, terminal_id: &str) -> Self {
        Self::Terminal {
            environment_id: environment_id.into(),
            terminal_id: terminal_id.into(),
        }
    }

    pub fn environment_id(&self) -> &str {
        match self {
            Self::Session { environment_id, .. } | Self::Terminal { environment_id, .. } => environment_id,
        }
    }

    pub fn session_ids(&self) -> Option<(&str, &str)> {
        match self {
            Self::Session {
                environment_id,
                session_id,
            } => Some((environment_id, session_id)),
            Self::Terminal { .. } => None,
        }
    }

    pub fn address(&self) -> Option<&str> {
        match self {
            Self::Session { .. } => None,
            Self::Terminal { terminal_id, .. } => Some(terminal_id),
        }
    }
}

impl fmt::Display for RowId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Session {
                environment_id,
                session_id,
            } => write!(f, "session:{environment_id}:{session_id}"),
            Self::Terminal {
                environment_id,
                terminal_id,
            } => write!(f, "terminal:{environment_id}/{terminal_id}"),
        }
    }
}

/// The destination of a field. Attention and the conversation each have their own text.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Field {
    Message {
        row: RowId,
    },
    Start {
        project: ProjectKey,
    },
    #[serde(skip)]
    Answer {
        row: RowId,
    },
}

impl Field {
    pub fn row(&self) -> Option<&RowId> {
        match self {
            Self::Message { row } | Self::Answer { row } => Some(row),
            Self::Start { .. } => None,
        }
    }

    pub fn project(&self) -> Option<&ProjectKey> {
        match self {
            Self::Start { project } => Some(project),
            _ => None,
        }
    }
}

impl fmt::Display for Field {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Message { row } => row.fmt(f),
            Self::Start { project } => write!(f, "start:{project}"),
            Self::Answer { row } => write!(f, "attention:{row}"),
        }
    }
}

/// JSON objects require string keys. Keep the project next to its value instead.
pub mod by_project {
    use super::ProjectKey;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};
    use std::collections::BTreeMap;

    #[derive(Serialize, Deserialize)]
    struct Record<P, T> {
        project: P,
        value: T,
    }

    pub fn serialize<T: Serialize, S: Serializer>(
        map: &BTreeMap<ProjectKey, T>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        serializer.collect_seq(map.iter().map(|(project, value)| Record { project, value }))
    }

    pub fn deserialize<'de, T: Deserialize<'de>, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<BTreeMap<ProjectKey, T>, D::Error> {
        let rows = Vec::<Record<ProjectKey, T>>::deserialize(deserializer)?;
        Ok(rows.into_iter().map(|record| (record.project, record.value)).collect())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{from_value, json};

    use super::*;

    #[test]
    fn rows_keep_the_machine_and_the_whole_terminal_address() {
        let local = RowId::session("here", "a");
        let remote = RowId::session("there", "a");
        let shell = RowId::terminal("there", "machine/term:1");
        let saved = json!([local, remote, shell]);
        assert_eq!(
            saved[1],
            json!({"type":"session", "environmentId":"there", "sessionId":"a"})
        );
        assert_eq!(
            saved[2],
            json!({"type":"terminal", "environmentId":"there", "terminalId":"machine/term:1"})
        );
        assert_ne!(local, remote);
        assert_eq!(from_value::<Vec<RowId>>(saved).unwrap(), [local, remote, shell]);
    }
}
