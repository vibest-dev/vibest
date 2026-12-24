//! From apps/vibest-desktop/crates/app/src/ssh_hosts.rs.
//!
//! The hosts of the person's SSH config, to pick one in place of typing its address.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

/// ssh follows includes this deep.
const DEPTH: usize = 16;

/// An entry with a name: a pattern is no machine.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Host {
    pub name: String,
    pub user: Option<String>,
    pub address: Option<String>,
}

/// Those of `.ssh/config` in the person's home folder and of the files it includes, in their order.
pub fn hosts(home: &Path) -> Vec<Host> {
    let mut hosts = vec![];
    read(&home.join(".ssh/config"), home, 0, &mut hosts);
    hosts
}

fn read(file: &Path, home: &Path, depth: usize, hosts: &mut Vec<Host>) {
    let text = std::fs::read_to_string(file).unwrap_or_default();
    // The place of the entry the lines are about.
    let mut entry = None;
    let gap = |c: char| c.is_whitespace() || c == '=';
    for line in text.lines() {
        let Some((key, value)) = line.trim().split_once(gap) else {
            continue;
        };
        let value = value.trim_matches(|c| gap(c) || c == '"');
        match (key.to_lowercase().as_str(), entry) {
            ("host", _) => {
                let mut names = value.split_whitespace().map(|name| name.trim_matches('"'));
                let name = names.find(|name| !name.contains(['*', '?', '!']));
                let new = name.filter(|name| hosts.iter().all(|host| host.name != *name));
                entry = new.map(|name| {
                    hosts.push(Host {
                        name: name.into(),
                        ..Host::default()
                    });
                    hosts.len() - 1
                });
            }
            ("match", _) => entry = None,
            ("hostname", Some(at)) => hosts[at].address = Some(value.into()),
            ("user", Some(at)) => hosts[at].user = Some(value.into()),
            ("include", _) if depth < DEPTH => {
                for file in value.split_whitespace().flat_map(|path| included(path, home)) {
                    read(&file, home, depth + 1, hosts);
                }
            }
            _ => {}
        }
    }
}

/// The files an Include names, as ssh finds them: from the home folder or from `.ssh`.
fn included(path: &str, home: &Path) -> Vec<PathBuf> {
    let path = path.trim_matches('"');
    let path = match path.strip_prefix("~/") {
        Some(path) => home.join(path),
        None => home.join(".ssh").join(path),
    };
    let name = path.file_name().and_then(OsStr::to_str).unwrap_or_default();
    // ponytail: one star, in the name of the file; the glob crate when more is asked for.
    let Some((start, end)) = name.split_once('*') else {
        return vec![path];
    };
    let folder = path.parent().and_then(|folder| std::fs::read_dir(folder).ok());
    let files = folder.into_iter().flatten().flatten().filter(|file| {
        let name = file.file_name();
        let name = name.to_str().unwrap_or_default();
        name.starts_with(start) && name.ends_with(end) && !name.starts_with('.')
    });
    let mut files: Vec<PathBuf> = files.map(|file| file.path()).collect();
    files.sort();
    files
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hosts_come_from_the_config_and_what_it_includes() {
        let home = std::env::temp_dir().join(format!("vibest-ssh-hosts-{}", std::process::id()));
        std::fs::create_dir_all(home.join(".ssh/more")).unwrap();
        let config =
            "Include more/*\n\n# Mine\nHost box b\n  HostName 10.0.0.7\n  User=me\nHost *\n  User all\nHost bare";
        std::fs::write(home.join(".ssh/config"), config).unwrap();
        std::fs::write(
            home.join(".ssh/more/work"),
            "Host \"build\"\n  HostName build.example.com",
        )
        .unwrap();
        let host = |name: &str, user: Option<&str>, address: Option<&str>| Host {
            name: name.into(),
            user: user.map(String::from),
            address: address.map(String::from),
        };
        assert_eq!(
            hosts(&home),
            [
                host("build", None, Some("build.example.com")),
                host("box", Some("me"), Some("10.0.0.7")),
                host("bare", None, None),
            ]
        );
        std::fs::remove_dir_all(home).unwrap();
    }
}
