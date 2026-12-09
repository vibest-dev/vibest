# Runtime plugins and machines: user stories

Stories for `runtime-port.md`. Each becomes an e2e check (e2e) or a contract-suite case. "You" is the user;
"author" writes a plugin.

## Using a runtime

| ID  | Story                  | Steps                                                                          | Expect                                                                                                                                                 |
| --- | ---------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | inside a herdr pane    | `vibest`, then the entry session delegates a task                              | The entry session and the subagent run in herdr, beside each other in the Project's workspace; the result returns; `vibest list` shows runtime `herdr` |
| R2  | Only tern is installed | `cd shop && vibest` outside any terminal, not interactive, no `defaultRuntime` | Refused: no runtime was detected; pass `--runtime tern`. On an interactive terminal the onboarding (entry S69) offers tern instead                     |
| R3  | An old runtime key     | `"runtime": "rex"` left in vibest.json, then `vibest` inside a herdr pane      | The key warns once and is ignored; the agents run in herdr. `vibest --runtime rex` (or `defaultRuntime`, for plain terminals) chooses rex              |
| R4  | No runtime detected    | `vibest` outside any terminal, with no `--runtime`                             | Not interactive: refused before anything starts, saying to pass `--runtime` or run `vibest onboard`. Interactive: offers to install herdr-core (S69)   |
| R5  | Step in on any runtime | While a subagent works in rex (or tern), type into its block                   | That execution, whose input is what you typed, ends once; `vibest api session.get` shows its reply                                                     |
| R6  | A harness dies early   | A harness exits right after start (broken binary, login prompt it cannot pass) | Within seconds the entry session gets the terminal's last lines and the exit code, on every runtime; no endless retry                                  |
| R7  | Restart vibestd        | Stop vibestd while a subagent works; start it again                            | The subagent kept running in its terminal; vibestd finds it again and its result is delivered                                                          |
| R8  | Two runtimes at once   | A terminal has both hc's and herdr's variables; `vibest`, no `--runtime`       | Without `--runtime`, the terminal it was started in. Both variable sets: hc wins because vibest.runtime-herdr-core loads before vibest.runtime-herdr   |

## Machines

Machines are vibest's, not a runtime's: every machine runs its own vibestd, and `vibest machine add`, `vibest api
machine.list|remove` and `vibest run --machine` work through vibest's own ssh pipe ([multi-machine.md](multi-machine.md)). The machine
stories and when each counts as working are in [docs/features/machines.md](../features/machines.md) (M1 to M7); the
part a runtime plays is showing another machine's terminals (P5 below).

## Writing a runtime plugin

| ID  | Story                       | Steps                                                                                                                                                                       | Expect                                                                                                              |
| --- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| P1  | A new product               | The author writes `runtime-foo` with the eight required members, adds it with `context.runtime.transform((editor) => editor.add(definition))`, adds the plugin to `plugins` | `vibest` can run Agents in foo; status, events and presentation fall back as documented                             |
| P2  | Prove it                    | The author runs `runtimeContract(runtime)` from `@vibest/plugin/testing` against a real local foo                                                                           | Every required member passes; each optional member it declares passes; one that is absent is reported as "fallback" |
| P3  | Add a capability later      | The author adds `state` (the product learned to detect agents)                                                                                                              | Core uses it without any change in vibest; `vibest list` shows the runtime's state                                  |
| P4  | Two plugins, one kind       | Two plugins both add `id: "herdr"`                                                                                                                                          | Load fails naming both plugins                                                                                      |
| P5  | Another machine's terminals | The author implements `link` and `locate`, and the `machine.connect`/`remove` hooks that keep foo's own record of the other machine                                         | `vibest list` on A shows the terminal of an agent `vibest run --machine b --runtime foo` started on B               |
| P6  | vibest upgrades the API     | A vibest release changes a required member                                                                                                                                  | The release notes name the change; foo fails to load with a clear message until updated                             |
