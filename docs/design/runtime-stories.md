# Runtime plugins and environments: user stories

Stories for `runtime-port.md`. Each becomes an e2e check (e2e) or a unit test. "You" is the user;
"author" adds a builtin runtime plugin to vibest: a user plugin cannot add a runtime ([G7](../features/plugins.md#g7-a-built-in-plugin-adds-a-runtime)).

## Using a runtime

| ID  | Story                  | Steps                                                                                | Expect                                                                                                                                                                                 |
| --- | ---------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | inside a herdr pane    | `vibest`, then the entry session delegates a task                                    | The entry session and the subagent run in herdr, beside each other in the Project's workspace; the result returns; `vibest ls` shows runtime `herdr`                                   |
| R2  | Only tern is installed | `cd shop && vibest` outside any terminal, not interactive, no `defaultVibestRuntime` | Refused: no runtime was detected; pass `--runtime tern`. On an interactive terminal bare `vibest` (entry S69) takes tern instead                                                       |
| R3  | An old runtime key     | `"runtime": "rex"` left in vibest.json, then `vibest` inside a herdr pane            | The key warns once and is ignored; the agents run in herdr. `vibest --runtime rex` (or `defaultVibestRuntime`, for plain terminals) chooses rex                                        |
| R4  | No runtime detected    | `vibest` outside any terminal, with no `--runtime`                                   | Not interactive: refused before anything starts, saying to pass `--runtime` or run `vibest config set defaultVibestRuntime <runtime>`. Interactive: offers to install herdr-core (S69) |
| R5  | Step in on any runtime | While a subagent works in rex (or tern), type into its block                         | That execution, whose input is what you typed, ends once; `vibest result` shows its reply                                                                                              |
| R6  | A harness dies early   | A harness exits right after start (broken binary, login prompt it cannot pass)       | Within seconds the entry session gets the terminal's last lines and the exit code, on every runtime; no endless retry                                                                  |
| R7  | Restart vibestd        | Stop vibestd while a subagent works; start it again                                  | The subagent kept running in its terminal; vibestd finds it again and its result is delivered                                                                                          |
| R8  | Two runtimes at once   | A terminal has both hc's and herdr's variables; `vibest`, no `--runtime`             | Without `--runtime`, the terminal it was started in. Both variable sets: hc wins because vibest.runtime-herdr-core loads before vibest.runtime-herdr                                   |

## Environments

Vibest connects environments over SSH. Each environment has its own vibestd and UUID. A runtime may show
another environment’s terminals (P5 below); it does not route Vibest requests. See the
[design](multi-environment.md) and [capabilities](../features/environments.md).

## Writing a runtime plugin

| ID  | Story                            | Steps                                                                                                                                                                                                                 | Expect                                                                                                                |
| --- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| P1  | A new product                    | The author writes `packages/runtime-foo` with the required members, adds it with `context.runtime.transform((editor) => editor.add(definition))`, adds the plugin to `pre` in `packages/plugin-builtins/src/index.ts` | `vibest` can run Agents in foo; status, events and presentation fall back as documented                               |
| P2  | Prove it                         | The author exercises the adapter against a fake foo client                                                                                                                                                            | Required and implemented optional members work; core falls back for absent ones                                       |
| P3  | Add a capability later           | The author adds `agentStatus` (the product learned to detect agents)                                                                                                                                                  | Core uses it with no change of its own; `vibest ls` shows the agent's status                                          |
| P4  | Two plugins, one id              | Two builtin plugins both add `id: "herdr"`                                                                                                                                                                            | The one loaded later replaces the other; removing it restores the first                                               |
| P5  | Terminals in another environment | The author implements `link`, `locate` and the `environment.connect.after` and `environment.remove.after` hooks for foo’s native mirror.                                                                              | `vibest ls` on A shows the terminal that `vibest run --environment-id <uuid> --runtime foo -- <prompt>` started on B. |
| P6  | vibest changes the API           | A change to `RuntimeDefinition` adds or changes a required member                                                                                                                                                     | The typecheck fails for every builtin runtime that does not follow, so one change updates them all                    |
