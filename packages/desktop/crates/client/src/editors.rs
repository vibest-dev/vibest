//! Ask Launch Services about the supported bundles, away from the window thread.

use vibest_state::editors::{Editor, bundles, installed};

use crate::exec::Command;
use crate::store::Store;
use crate::work::Job;

const APPLICATIONS: &str = r#"ObjC.import('AppKit');
function run(ids) {
  const apps = {};
  for (const id of ids) {
    const url = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(id);
    if (url && !url.isNil()) apps[id] = ObjC.unwrap(url.path);
  }
  return JSON.stringify(apps);
}"#;

#[derive(Default)]
pub struct Editors {
    pub installed: Vec<Editor>,
    reading: Option<Job<Vec<Editor>>>,
    last: Option<&'static str>,
}

impl Editors {
    pub(crate) fn discover(&mut self, store: &Store) {
        if !cfg!(target_os = "macos") {
            return;
        }
        let mut argv = vec!["/usr/bin/osascript", "-l", "JavaScript", "-e", APPLICATIONS];
        argv.extend(bundles());
        let read = store.exec().run(Command::new(None, None, &argv));
        self.reading = Some(store.work().start(async move {
            let Ok(output) = read.await else { return vec![] };
            installed(serde_json::from_slice(&output.stdout).unwrap_or_default())
        }));
    }

    pub(crate) fn has_news(&self) -> bool {
        self.reading.as_ref().is_some_and(Job::is_ready)
    }

    pub(crate) fn poll(&mut self) {
        if let Some(editors) = self.reading.as_mut().and_then(Job::take) {
            self.reading = None;
            self.installed = editors;
            self.order();
        }
    }

    fn order(&mut self) {
        self.installed.sort_by_key(|editor| Some(editor.name) != self.last);
    }

    pub fn choose(&mut self, name: &'static str) {
        self.last = Some(name);
        self.order();
    }
}

pub fn open(store: &Store, editor: &Editor, path: &str, line: Option<usize>) {
    let exec = store.exec().clone();
    let launch = |line| Command {
        argv: editor.launch(path, line),
        ..Command::new(None, None, &[])
    };
    let (command, fallback) = (launch(line), launch(None));
    let title = format!("Cannot open in {}", editor.name);
    let run = async move {
        let result = exec.run(command).await;
        if line.is_some() && !result.as_ref().is_ok_and(|output| output.ok()) {
            exec.run(fallback).await
        } else {
            result
        }
    };
    store
        .after(run, move |store, result| match result {
            Ok(output) if output.ok() => (),
            Ok(output) => store.fail(title, output.stderr),
            Err(why) => store.fail(title, why),
        })
        .detach();
}
