# API Stability

Every vibest API is experimental until vibest declares it stable: the plugin API (`@vibest/plugin`), the HttpApi protocol
and its endpoints, the CLI commands and their JSON output, the configuration file (`vibest.json`) and the database shape.

1. Until an API is declared stable, it may change in any release, without aliases or a deprecation period.
2. During internal testing, `CHANGELOG.md` stays untouched unless the owner explicitly asks for an entry. Once public releases begin, a change that breaks any of these APIs adds a note under `## Unreleased` → `### Breaking changes` in the root `CHANGELOG.md`: what changed, who is affected (plugin authors, scripts reading CLI JSON, users of a command or a config key), and how to migrate. The owner renames `Unreleased` to the version when releasing; agents never release ([release.md](release.md) 5).
3. An endpoint whose shape is still moving is named `experimental.<domain>.<action>` under `/api/experimental/`, as OpenCode
   marks its experimental routes ([http-api-and-naming.md](http-api-and-naming.md) 3); it
   may change in any release and graduates by dropping the prefix.
4. From the moment an API is declared stable (per API, for example "the plugin API is stable as of 1.0"), new hooks,
   domains, HttpApi endpoints, fields and default behaviours on it start experimental and are named `experimental.*` (hooks
   `experimental.<domain>.<name>`, fields under an `experimental` key); they may change or go without aliases and
   graduate by dropping the prefix with a changelog note. A breaking move of a stable name keeps the old one as a
   `@deprecated` alias naming the replacement, removed in the next minor.

5. An HttpApi endpoint whose access level does not admit the user caller (`session`: `hook.*` and `inbox.*` for
   harness integrations; `remote`: `remote.*` for other environments) is internal: it stays in the one OpenAPI document,
   which shows each operation's level as `x-vibest-access`, and it is never declared stable.

Status: in force; no API is declared stable yet.
