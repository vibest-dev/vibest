//! git-refs.ts: the branch that commits are compared with.

/// What `git for-each-ref --format='%(refname)%09%(symref)'` is asked for.
pub const BASE_REFS: [&str; 3] = [
    "refs/remotes/origin/HEAD",
    "refs/remotes/origin/main",
    "refs/heads/main",
];

/// The default branch of origin, else its main, else local main, which is as old as the last pull.
pub fn compare_base(for_each_ref: &str) -> Option<&str> {
    let target = |name: &str| {
        for_each_ref
            .lines()
            .filter_map(|line| line.split_once('\t'))
            .find(|(each, _)| *each == name)
            .map(|(_, target)| target)
    };
    let [default, main, local] = BASE_REFS;
    target(default)
        .filter(|target| !target.is_empty())
        .or_else(|| [main, local].into_iter().find(|name| target(name).is_some()))
        .map(short_ref)
}

fn short_ref(name: &str) -> &str {
    name.strip_prefix("refs/heads/")
        .or_else(|| name.strip_prefix("refs/remotes/"))
        .unwrap_or(name)
}
