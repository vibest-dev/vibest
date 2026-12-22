---
name: swarm
description: Split one large piece of work between several agents that talk to each other directly while they work. Use when the parts can be written separately but must fit together, or when a hard bug has several possible causes ("split this feature between agents", "have a team build it", "use a swarm", "put several agents on this bug", "开一个 swarm", "几个 agent 分工一起做，边做边沟通", "/swarm"). Not for independent parts, and not for parts that change the same files.
---

# Swarm

Independent parts are plain parallel `vibest run`; parts that change the same files are one agent. The `delegate` skill has the run and link syntax. Do not poll. Use 3 agents unless the user gives a number: two writers and an integrator. In a team of two, one writer also integrates.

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

Step in only for those messages and the final check: read the integrator's branch and run the proving check yourself, as `delegate` says. Then report to the user.

## A hard bug

Skip the split and the integrator. Start each agent on a different possible cause, connect them the same way, and add to the message: "Tell the others as soon as you find something that matters to them." The one who proves the cause tells you and the others; then one agent fixes it.
