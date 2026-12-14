#!/bin/sh
# pnpm install's prepare step. Writes the pre-commit and pre-push hooks into the repository's common hooks directory,
# which every worktree shares; each runs hk (pinned in mise.toml) on hk.pkl through mise, so no activated shell is needed.
# The hooks are hk's own shims (`HK=0` skips them) plus HK_STASH_UNTRACKED=0: without it hk's pre-commit stash moves the
# worktree's untracked files away while it runs. The variable lives here because a mise.toml [env] would make every
# worktree's mise.toml untrusted until `mise trust`.
# Before hk, prepare pointed core.hooksPath at .githooks; that setting is removed, and only when it still names .githooks.
git rev-parse --git-dir >/dev/null 2>&1 || exit 0
if [ "$(git config --local --get core.hooksPath)" = .githooks ]; then
  git config --local --unset core.hooksPath
fi
mise=$(command -v mise) || {
  echo "git hooks not installed: mise is not on PATH" >&2
  exit 0
}
hooks=$(git rev-parse --path-format=absolute --git-common-dir)/hooks
mkdir -p "$hooks"
for hook in pre-commit pre-push; do
  if [ -e "$hooks/$hook" ] && ! grep -q 'hk run' "$hooks/$hook"; then
    echo "git hooks: $hooks/$hook is not hk's; left as it is" >&2
    continue
  fi
  printf '#!/bin/sh\ntest "${HK:-1}" = "0" || HK_STASH_UNTRACKED=0 exec "%s" x -- hk run %s --from-hook "$@"\n' "$mise" "$hook" >"$hooks/$hook"
  chmod +x "$hooks/$hook"
done
