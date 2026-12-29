//! On-demand favicon fetching and LRU caching for Markdown `http`/`https` links.

use std::collections::HashMap;
use std::sync::Arc;

use crate::exec::{Command, Exec};
use crate::work::{Job, Work};

use super::ImageLookup;

const FAVICON_CAP: usize = 64;
const MAX_FAVICON_BYTES: usize = 262_144;

enum FaviconEntry {
    Loading(Job<Option<Arc<[u8]>>>),
    Ready { id: u64, bytes: Arc<[u8]>, seen: u64 },
    Missing { seen: u64 },
}

#[derive(Default)]
pub(super) struct Favicons {
    entries: HashMap<String, FaviconEntry>,
}

impl Favicons {
    pub(super) fn has_news(&self) -> bool {
        self.entries
            .values()
            .any(|entry| matches!(entry, FaviconEntry::Loading(job) if job.is_ready()))
    }

    pub(super) fn ready(&self) -> bool {
        !self
            .entries
            .values()
            .any(|entry| matches!(entry, FaviconEntry::Loading(_)))
    }

    pub(super) fn poll(&mut self, next_id: &mut u64, seen: u64) -> bool {
        let mut changed = false;
        for entry in self.entries.values_mut() {
            if let FaviconEntry::Loading(job) = entry
                && let Some(found) = job.take()
            {
                *entry = match found {
                    Some(bytes) => {
                        *next_id += 1;
                        FaviconEntry::Ready {
                            id: *next_id,
                            bytes,
                            seen,
                        }
                    }
                    None => FaviconEntry::Missing { seen },
                };
                changed = true;
            }
        }
        changed
    }

    pub(super) fn lookup(&mut self, exec: &Exec, work: &Work, host: &str, tick: &mut u64) -> ImageLookup {
        if host.is_empty() {
            return ImageLookup::Missing;
        }
        if let Some(entry) = self.entries.get_mut(host) {
            return match entry {
                FaviconEntry::Loading(_) => ImageLookup::Loading,
                FaviconEntry::Missing { seen } => {
                    *tick += 1;
                    *seen = *tick;
                    ImageLookup::Missing
                }
                FaviconEntry::Ready { id, bytes, seen } => {
                    *tick += 1;
                    *seen = *tick;
                    ImageLookup::Ready {
                        id: *id,
                        path: host.to_owned(),
                        bytes: bytes.clone(),
                    }
                }
            };
        }
        evict(&mut self.entries);
        let url = format!("https://www.google.com/s2/favicons?domain={host}&sz=32");
        let exec = exec.clone();
        let job = work.start(async move {
            let output = exec
                .run(Command::new(None, None, &["curl", "-fsSL", "--max-time", "5", &url]))
                .await
                .ok()?;
            (output.ok() && !output.stdout.is_empty() && output.stdout.len() <= MAX_FAVICON_BYTES)
                .then(|| Arc::from(output.stdout))
        });
        self.entries.insert(host.to_owned(), FaviconEntry::Loading(job));
        ImageLookup::Loading
    }
}

fn evict(map: &mut HashMap<String, FaviconEntry>) {
    while map.len() >= FAVICON_CAP {
        let oldest = map
            .iter()
            .filter_map(|(key, entry)| match entry {
                FaviconEntry::Ready { seen, .. } | FaviconEntry::Missing { seen } => Some((key.clone(), *seen)),
                FaviconEntry::Loading(_) => None,
            })
            .min_by_key(|(_, seen)| *seen)
            .map(|(key, _)| key);
        let Some(key) = oldest else { break };
        map.remove(&key);
    }
}
