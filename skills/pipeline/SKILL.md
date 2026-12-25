---
name: pipeline
description: Plan, implement, review, then open a pull request, with the user approving the plan first. Use when the user wants a plan or design before code, a review before merging, or a pull request at the end ("plan it first, then build it", "write a design, then implement", "implement it and have someone review it", "先出方案再写，写完找人 review 后提 PR", "do it as a pipeline", "/pipeline").
---

# Pipeline

Plan → the user agrees → implement → review until the reviewer approves → pull request. Follow delegate: do not poll; each agent sends its message when it decides to; check it yourself. The user stays in the loop and may step into any pane. What they say overrides the next step.

In a project that is not a git repository (your Session section says so) there is no branch, commit, push or pull request. Leave them out of the tasks below: the implementer sends the list of files it changed, the reviewer gets that list in its task and reads those files against the plan, and the pipeline ends when it approves.

## 1. Plan

```
vibest run [--harness <harness>] --agent planner --issue <n> --title 'Plan <topic>' -- 'Write an implementation plan for: <goal, paths, constraints>. Read the code. Send me the approach, the files to change, the steps, how to verify, and open questions.'
```

Create the issue first: `vibest issue create 'Pipeline: <topic>' --status in_progress` prints JSON; `<n>` is `.number`. `--issue <n>` puts each session of the pipeline on it. Keep both `environmentId` and `sessionId` from each `vibest run` result. The commands below use local session IDs (e.g. `ses_dd76e9ebaffeNVCBHFjryFYsB0` for `<planner id>`) because the reviewer shares the implementer's worktree. Tell the user the plan is being written and end your execution.

## 2. Agree

Show the plan in full, including open questions. Do not implement until the user agrees. If they change it, `vibest send <planner id> -- '<their changes>'` while the planner is open, or edit the plan text yourself before you save it. When the text is agreed, `vibest archive <planner id>`. The agreed text is the plan.

## 3. Implement

Save the agreed plan, verbatim, with your file tool as `artifacts/pipeline-<topic>-plan.md` in the project folder (a new file name if that one exists), and link it: `vibest issue update <n> --add-artifact artifacts/pipeline-<topic>-plan.md`. Then:

```
vibest run [--harness <harness>] --issue <n> --title 'Implement <topic>' --file <absolute plan path> -- 'Implement the attached plan exactly. Run the tests and typecheck, commit on a branch, push, and send me the branch and hash. Do not open a pull request. A reviewer will then message you directly: fix its comments or answer why one is wrong, run the tests, commit, push, and send the hash to the reviewer, not to me.'
```

Its session id is `<implementer id>`. The absolute plan path is the project folder named in your Session section plus `/artifacts/` and the file name; vibest copies the file for the session and names the copy in an `<attachment>` tag of the task's message, outside the task text. When it sends its message, check the diff and the tests yourself before review. For a large feature, do this step with the `swarm` skill; its integrator is then `<implementer id>`, and its task gets the last sentence above, with each fix going to the writer who owns the file.

## 4. Review

Start the reviewer in the implementer's directory and linked with it, so that the two work directly with each other:

```
vibest run [--harness <harness>] --agent reviewer --issue <n> --title 'Review <topic>' --worktree <implementer id> --with '<implementer ref>' --file <absolute plan path> -- 'Review the change on this branch against the attached plan. Run git diff main...HEAD and the tests. Look for bugs, missing tests, and departures from the plan. Send your comments, each with file and line, to the implementer <implementer id>, not to me, and end your execution. It fixes them, pushes and messages you; then review again. Message me only when you approve, after 3 reviews without approval, or when a comment needs a judgment. Start that message with "verdict: approve" or "verdict: not approved", then sum up what was found, what was fixed and what is still open.'
```

`<implementer ref>` is its JSON reference, as `delegate` shows. The session id of the new run is `<reviewer id>`. Set `vibest issue update <n> --status in_review`, tell the user in one line that the review started, and end your execution. Do not relay comments or report single reviews.

`--worktree <implementer id>` works on every runtime, and archiving the reviewer never removes that directory. `--split <implementer id>` is optional: it opens a pane beside the implementer's, and hc, which has no split, refuses it.

## 5. The reviewer's message

- `verdict: approve` → tell the user in one or two lines what was found and fixed, and open the pull request.
- `verdict: not approved` → stop and show the user the open comments. The user decides: another review, accept, or change the plan. Send the decision with `vibest send <reviewer id> -- '<decision>'`, or to the implementer when it changes the code.

## 6. Pull request

```
vibest send <implementer id> -- 'The review approved the change. Open a pull request against main with gh pr create. Title: <title>. Body: the plan, the change, and how it was verified. Send me the URL.'
```

Give the user the URL, add it to the issue (`--add-artifact <url>`), and set `--status done` once it is merged. Then `vibest archive <reviewer id>`. Keep the implementer until the user is done; follow-ups are `vibest send <implementer id> -- '<message>'`.
