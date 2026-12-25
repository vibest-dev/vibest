---
name: deep-research
description: Several agents research one large question at the same time, then check each other's findings before you write the answer. Use when the answer is spread over many places and a wrong answer is costly ("research this thoroughly", "deep research", "compare the options and verify the facts", "check the sources, this has to be right", "深入调研一下", "多找几个 agent 查，互相核对", "/deep-research"). For a simple lookup start one `explorer`.
---

# Deep research

Collect → check each other → report. The `delegate` skill has the run and link syntax. Do not poll. Use 3 agents unless the user gives a number.

## 1. Collect

Split the question into one independent part per agent and start them all in one message, with no links, so that they do not influence each other:

```
vibest run --title 'Research <part>' -- 'Research <part> of this question: <question>. Change no code. Write each finding to <scratchpad>/research-<topic>-<k>.md as you go: numbered, with its source, the exact quote that supports it, and "important" or "minor". Skip a source you cannot open or would need approval for, and list it as not checked. End with what you could not find, then send me the path.'
```

With many equal parts, a workflow collects for you and brings all findings in one message: `vibest workflow run --help`.

`<scratchpad>` is the project scratchpad in your Session section. Tell the user what is running and end your execution.

## 2. Check

When all notes are in, link the agents and send each one the notes to check. In a fixed order, each checks the notes of the next two, wrapping round; in a team of two, each checks the other's. From three agents on, every important finding has two checkers other than its author.

```
vibest session link '<ref 1>' '<ref 2>' '<ref 3>'
vibest send <id> -- '<the message below, filled in>'
```

> Check the important findings in <path> by <id> and <path> by <id>. Try to prove each one wrong: does the quote really say this, is it out of date, does a credible source disagree, is the source strong enough for the claim? A finding you cannot confirm is an objection. Send each author one message with `vibest send`: confirmed or objection for each finding, with the reason and source.
>
> <id> and <id> check your notes. When they have all answered, settle each of your findings. No objection: kept. Two objections: dropped. One objection: answer that checker once with better evidence; if it still objects, the finding is disputed. A checker replies to such an answer once. Message me once, when all your findings are settled: what is kept, disputed (both sides) and dropped.

## 3. Report

Write it yourself: the answer first, then the kept findings with their sources, then what is disputed, dropped or not found. Mark a minor finding you use as unchecked. The reader must not need to know how the research was run: no agents, rounds or finding numbers.

There is one round of collecting and one of checking. You may send one follow-up to one agent for a gap that would change the answer. Then archive the agents.
