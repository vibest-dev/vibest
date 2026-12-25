//! The editors that can open a local file and how their bundled launchers take a line number.

use std::collections::HashMap;

#[derive(Clone, Copy, Debug)]
enum Launcher {
    Code(&'static str),
    Zed,
    Xcode,
    JetBrains,
    Sublime,
}

use Launcher::*;

const EDITORS: &[(&str, &str, Launcher)] = &[
    ("VS Code", "com.microsoft.VSCode", Code("code")),
    ("Cursor", "com.todesktop.230313mzl4w4u92", Code("cursor")),
    ("Zed", "dev.zed.Zed", Zed),
    ("Xcode", "com.apple.dt.Xcode", Xcode),
    ("IntelliJ IDEA", "com.jetbrains.intellij", JetBrains),
    ("IntelliJ IDEA CE", "com.jetbrains.intellij.ce", JetBrains),
    ("Android Studio", "com.google.android.studio", JetBrains),
    ("CLion", "com.jetbrains.CLion", JetBrains),
    ("DataGrip", "com.jetbrains.datagrip", JetBrains),
    ("GoLand", "com.jetbrains.goland", JetBrains),
    ("PhpStorm", "com.jetbrains.PhpStorm", JetBrains),
    ("PyCharm", "com.jetbrains.pycharm", JetBrains),
    ("PyCharm CE", "com.jetbrains.pycharm.ce", JetBrains),
    ("Rider", "com.jetbrains.rider", JetBrains),
    ("RubyMine", "com.jetbrains.rubymine", JetBrains),
    ("RustRover", "com.jetbrains.rustrover", JetBrains),
    ("WebStorm", "com.jetbrains.WebStorm", JetBrains),
    ("Sublime Text", "com.sublimetext.4", Sublime),
    ("Sublime Text 3", "com.sublimetext.3", Sublime),
];

#[derive(Clone, Debug)]
pub struct Editor {
    pub name: &'static str,
    pub app: String,
    launcher: Launcher,
}

pub fn bundles() -> impl Iterator<Item = &'static str> {
    EDITORS.iter().map(|&(_, id, _)| id)
}

pub fn installed(mut apps: HashMap<String, String>) -> Vec<Editor> {
    EDITORS
        .iter()
        .filter_map(|&(name, id, launcher)| {
            let app = apps.remove(id)?;
            Some(Editor { name, app, launcher })
        })
        .collect()
}

impl Editor {
    pub fn launch(&self, path: &str, line: Option<usize>) -> Vec<String> {
        let app = &self.app;
        let Some(line) = line else {
            return vec!["open".into(), "-a".into(), app.clone(), path.into()];
        };
        let at = format!("{path}:{line}");
        match self.launcher {
            Code(bin) => vec![format!("{app}/Contents/Resources/app/bin/{bin}"), "--goto".into(), at],
            Zed => vec![format!("{app}/Contents/MacOS/cli"), at],
            Xcode => vec![
                format!("{app}/Contents/Developer/usr/bin/xed"),
                "--line".into(),
                line.to_string(),
                path.into(),
            ],
            JetBrains => vec![
                "open".into(),
                "-na".into(),
                app.clone(),
                "--args".into(),
                "--line".into(),
                line.to_string(),
                path.into(),
            ],
            Sublime => vec![format!("{app}/Contents/SharedSupport/bin/subl"), at],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_installed_editors_get_a_path_and_a_one_based_line() {
        let editors = installed(HashMap::from([
            ("com.microsoft.VSCode".into(), "/My Apps/VS Code.app".into()),
            ("com.jetbrains.intellij".into(), "/IDEA.app".into()),
            ("other".into(), "/Other.app".into()),
        ]));
        assert_eq!(editors.len(), 2);
        let file = "/work/a b.rs";
        assert_eq!(
            editors[0].launch(file, Some(43)),
            [
                "/My Apps/VS Code.app/Contents/Resources/app/bin/code",
                "--goto",
                "/work/a b.rs:43"
            ]
        );
        assert_eq!(
            editors[1].launch(file, Some(43)),
            ["open", "-na", "/IDEA.app", "--args", "--line", "43", file]
        );
        assert_eq!(editors[1].launch(file, None), ["open", "-a", "/IDEA.app", file]);
    }
}
