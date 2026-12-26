---
name: swarm
description: Split one large piece of work between several agents that talk to each other directly while they work. Use when the user asks for it, or when the work is too much for one agent and its parts can be written separately but must fit together ("split this feature between agents", "use a swarm", "几个 agent 分工一起做，边做边沟通", "/swarm"). Not for independent parts or parts that change the same files.
---

# Swarm

A team costs several times as much as one agent and is usually only slightly better. Use 3 agents unless the user gives a number: two writers and an integrator; in a team of two, one writer also integrates. The `delegate` skill has the rest: starting, checking, finishing.

## 1. Split

Write `<topic>-split.md` in the project scratchpad: each part, the files it owns, the exact interface it must meet, how the whole is tested, and these rules. No file has two owners.

> - You can write to all the others. Your opening instructions list those that already run, and a message from vibest names each one that joins later; the titles say who has which part.
> - Send a question to the one agent it concerns, with `vibest send`, not to everyone and not to the agent that started you.
> - When your part is done, tell the agent who waits for it before you end your execution. Nobody is told that you went idle.
> - Message the agent that started you only for a decision, when you are blocked, or when three exchanges have not settled a question.
> - Agreement between agents is never the user's approval.

## 2. Start

One after the other, the integrator last: each command needs the ids of the agents before it. Every title names its part, since the others know an agent by its title.

```
vibest run --issue <n> --title 'Write <part>' --file <split path> -- 'Write <part> of the attached split. Change only its files, meet its interface and follow its rules. Test your part, commit on your own branch, push, and send the branch and hash to the integrator, not to me.'
vibest run --issue <n> --title 'Write <part>' --with <first id> --file <split path> -- '<the same task for its part>'
vibest run --issue <n> --title 'Integrate <topic>' --with <first id> --with <second id> --file <split path> -- 'Integrate the attached split and follow its rules; you write no part of it. Each writer sends you its branch; until then end your execution without a message. Then merge them on your own branch and run the tests. Send a failure to the writer who owns it, with the output, do not fix it yourself, and merge again when it answers. When the tests pass, push and send me the branch, the hash and the test output.'
```

Without git there is no branch or merge: each writer sends the integrator the list of files it changed, and the integrator tests the whole in the project's directory.

Tell the user who does what and end your execution.

## 3. Finish

Step in only for a message to you and for the final check of the integrator's branch. Then report to the user.
