---
name: bug-hunt
description: Several agents each follow a different possible cause of one hard bug and tell each other what they find. Use when the cause is unknown and one agent has not found it, or when several causes are likely ("nobody can find the root cause", "we keep failing to fix this bug", "it only fails sometimes and nobody knows why", "put several agents on this bug", "这个 bug 一直找不到原因", "多找几个 agent 一起查这个 bug", "/bug-hunt"). For a bug with one likely cause start one `general`.
---

# Bug hunt

Write down → start → prove → fix. The `delegate` skill has the run and link syntax. Use 3 agents unless the user gives a number.

## 1. Write down

Write `<topic>-bug.md` in the project scratchpad: the symptom, how to reproduce it, what is already known, what was tried, and these rules. Then choose one possible cause per agent.

> - You can write to all the others. Your opening instructions list those that already run, and a message from vibest names each one that joins later; the titles say who follows which cause.
> - When you find something that matters to another agent, tell it at once with `vibest send`.
> - When you have proved your cause, send the proof to one other agent, not to the agent that started you. That agent repeats it and tries to break it. If it holds, it sends the cause and the proof to the agent that started you; if not, it tells you why and you go on.
> - When you have ruled out your cause, send the evidence to the agent that started you.
> - Otherwise message the agent that started you only when you are blocked.

## 2. Start

One after the other: each command needs the ids of the agents before it. Every title names its cause, since the others know an agent by its title.

```
vibest run --issue <n> --title 'Check <cause>' --file <absolute bug path> -- 'Find out whether <cause> causes the attached bug. Prove it or rule it out with evidence, such as a reproduction, a log or a failing test. Change no code beyond what you need to observe, and do not fix the bug. Other agents follow other causes at the same time; follow the rules in the attached file.'
vibest run --issue <n> --title 'Check <cause>' --with <first id> --file <absolute bug path> -- '<the same task for its cause>'
vibest run --issue <n> --title 'Check <cause>' --with <first id> --with <second id> --file <absolute bug path> -- '<the same task for its cause>'
```

Tell the user which causes are being followed and end your execution.

## 3. Fix

When a checked proof arrives, stop the agents that still work with `vibest interrupt <id>` and tell the user the cause. Then one agent fixes it, normally the one that proved it: `vibest send <id> -- 'Fix it. Remove what you added to observe, show that the reproduction no longer fails, run the tests, commit, push, and send me the branch and hash.'` Check the result as `delegate` says.

When every cause is ruled out, send the same agents new ones that fit the evidence, or tell the user where it stands.
