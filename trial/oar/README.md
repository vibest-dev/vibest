# OAR trial (I-605)

Thrown-away code, never merged. It runs only in `.github/workflows/oar-trial.yml`, on a hosted machine.

- `entry.ts`, `entry-no-pi.ts`: vibestd's entry with the OAR host as a second one, compiled by `build.ts`.
- `host.ts`: one program per chat session; it holds the OAR session and answers on a unix socket.
- `model.ts`: the scripted model. A prompt carries its own answer (`script({ say: "…" })`).
- `vibestd.ts`: a stand-in for vibestd's hook routes, with the repository's guard rule.
- `term.ts`: an agent's terminal program in a pty.
- `ui.ts`: OAR events to AI SDK chunks.
- `trial.ts`: the checks, one agent per run.
