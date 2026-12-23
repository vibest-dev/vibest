//! git-refs.ts: the branch that commits are compared with.

/// What `git for-each-ref --format='%(refname)%09%(symref)'` is asked for.
pub const BASE_REFS: [&str; 3] = [
    "refs/heads/main",
    "refs/remotes/origin/HEAD",
    "refs/remotes/origin/main",
];

/// Local main, else the default branch of origin, else its main.
pub fn compare_base(for_each_ref: &str) -> Option<&str> {
    let target = |name: &str| {
        for_each_ref
            .lines()
            .filter_map(|line| line.split_once('\t'))
            .find(|(each, _)| *each == name)
            .map(|(_, target)| target)
    };
    let [local, default, main] = BASE_REFS;
    if target(local).is_some() {
        return Some(short_ref(local));
    }
    target(default)
        .filter(|target| !target.is_empty())
        .or_else(|| target(main).map(|_| main))
        .map(short_ref)
}

fn short_ref(name: &str) -> &str {
    name.strip_prefix("refs/heads/")
        .or_else(|| name.strip_prefix("refs/remotes/"))
        .unwrap_or(name)
}
