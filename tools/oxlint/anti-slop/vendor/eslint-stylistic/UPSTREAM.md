# padding-line-between-statements, specialised

`../../rules/require-readable-spacing.ts` is derived from [ESLint Stylistic](https://github.com/eslint-stylistic/eslint-stylistic)
`padding-line-between-statements` at commit `435c3ea0fd26a5fef9042c4b36b6e165fbbf8d08`, as vendored by
dmmulroy/anti-slop at `13909c9e07590f5a85d93c62712259fe14a883f7`. The rule is MIT-licensed; `LICENSE` here is the upstream
license, retained verbatim, and both OpenJS Foundation and ESLint Stylistic notices apply.

The general engine (every statement type, the `never` padding and the option schema) was specialised to the one fixed
policy anti-slop configures: only the statement matchers, selectors, scope tracking, padding-line detection, report
location and blank-line insertion that policy uses are kept, with the upstream semantics unchanged.
