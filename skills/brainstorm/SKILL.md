---
name: brainstorm
description: Several agents answer the same question separately, each from a different angle, and you compare their proposals. Use when there is more than one reasonable way to do something and the choice matters ("brainstorm this", "give me a few options", "how else could we do this", "get several opinions before we decide", "出几个方案比较一下", "多找几个 agent 出主意", "/brainstorm"). For finding facts use `deep-research`.
---

# Brainstorm

Ask → compare → the user chooses. The `delegate` skill has the run syntax. Use 3 agents unless the user gives a number.

## 1. Ask

Write the question once, with the facts and constraints that every agent needs. Name one angle per agent, for example the smallest change, the cleanest design and the lowest risk. Start them all in one message, not linked, so that the proposals stay independent:

```
# <id>: from `vibest agent ls`, one that plans and changes nothing
vibest run --agent <id> --title 'Propose <angle>' -- '<question, facts and constraints>. Start from this angle: <angle>. Other agents answer the same question from other angles. Send me your proposal in short, not a full plan: what to do, what it costs and its weakest point.'
```

Tell the user which angles are being tried and end your execution.

## 2. Compare

When all proposals are in, check in the code the claims that decide between them. Treat two proposals that come to the same thing as one. To clear up a point, ask its author with `vibest send <id> -- '<question>'`.

Show the user the real differences in a few lines: what each proposal does, its cost and its weakest point. Give one recommendation and the reason. The user chooses.

It ends there: archive the agents. The chosen proposal can go into `pipeline` as the goal of the plan.
