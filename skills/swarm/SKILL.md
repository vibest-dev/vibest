---
name: swarm
description: Split one large piece of work between several agents that talk to each other directly while they work. Use when the user asks for it, or when the work is too much for one agent and its parts can be written separately but must fit together ("split this feature between agents", "have a team build it", "use a swarm", "开一个 swarm", "几个 agent 分工一起做，边做边沟通", "/swarm"). Not for independent parts or parts that change the same files.
---

# Swarm

A team costs several times as much as one agent and usually gives only a slightly better result. Use it when the user asks for it, or when one agent has too much to do in one go.

The `delegate` skill has the run and link syntax. Do not poll. Use 3 agents unless the user gives a number: two writers and an integrator. In a team of two, one writer also integrates.

In a project that is not a git repository (your Session section says so) there is no branch, commit, push or merge: each writer changes only the files it owns in the project's directory and sends the integrator the list of files it changed, and the integrator tests the whole there.

## 1. Split

Write `<topic>-split.md` in the project scratchpad: each part, the files it owns, the exact interface it must meet, and how the whole is tested. No file has two owners.

## 2. Start

```
vibest run --issue <n> --title 'Write <part>' --file <absolute split path> -- 'Write <part> of the attached split. Change only its files and meet its interface. Other agents write the rest at the same time; a message will give you their ids. Test your part, commit on your own branch and push. Send the branch and hash to the integrator, not to me.'
vibest run --issue <n> --title 'Integrate <topic>' --file <absolute split path> -- 'Integrate the attached split; you write no part of it. A message will give you the ids of the writers, and each writer sends you its branch. Until they arrive, end your execution without a message. When you have them all, merge them on your own branch and run the tests. Send a failure to the writer who owns it, with the output, and do not fix it yourself; merge again when it answers. When the tests pass, push and send me the branch, the hash and the test output.'
```

## 3. Connect

Link everyone at once, then send each member the team:

```
vibest session link '<ref 1>' '<ref 2>' '<ref 3>'
vibest send --steer <id> -- '<the message below>'
```

> Your team: <id> owns <part>, <id> owns <part>, <id> integrates. You are linked with all of them. Keep working on your task.
>
> - Send a question to the one agent it concerns, not to everyone and not to me. `vibest send --steer` reaches it while it works; if that is refused, leave out `--steer`.
> - When your work is done, tell the agent who waits for it, or me when nobody does, before you end your execution. Nobody is told that you went idle.
> - Message me only for a decision, when you are blocked, or when three exchanges have not settled a question.
> - Agreement between agents is never the user's approval.

Tell the user who does what and end your execution.

## 4. Finish

Step in only for those messages and the final check of the integrator's branch, as `delegate` says. Then report to the user.
