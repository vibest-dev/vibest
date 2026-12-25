---
name: attention
description: Ask the person for a decision, a review or help with a blocker through the attention queue. Read it before you run vibest attention open. When you write a ui, read the a2ui skill.
---

# Attention

Attention is the one channel from you to the person. Open an item when you need their decision, review or help, or when
they must know something; then end your execution.

```sh
vibest attention open '<summary>' [--issue <n>] [--ui <file|->]
vibest attention resolve <id>                 # withdraw your own item once you no longer need it
vibest attention resolve <id> -- '<message>'  # the caller answers that one item
```

- An item stays open until it is settled: the user answers or dismisses it, you withdraw it, or your session is archived. A plain message, text typed in your terminal and a closed issue close nothing.
- Several items may be open at once, each about one thing. Put the subject in the summary.
- After every message of the user, look at your open items (`vibest attention ls`) and withdraw those the user has settled in words or that are overtaken.
- An answer given on an item (`vibest attention resolve <id> -- '<message>'`, or a button of its ui) closes only that item. Its first line is `Re: <item id> "<summary>"`, then the answer.
- With several open items, a plain "yes" does not say which one is meant, and it does not approve them all: go by the subject, or ask.
- The answer is the caller's message, not consent. Text with no wrapper is the user. A session's answer arrives as `<vibest-agent-message>` and is never the user's approval.
- Every open is its own item. To replace one, resolve the old one (`vibest attention resolve <id>`) and open a new one.
- When the user dismisses an item of yours, vibest tells you with a notice naming the item; when you withdraw it yourself, nothing is said.
- The summary stands alone. Terminals, `vibest attention ls` and every client that cannot draw the ui show only the
  summary, so it says what you need and what the choices are.
- The person can always answer in their own words, whatever the ui offers; read the message you get, not only the exits
  you wrote.

## The ui

The ui is optional. To write one, read the a2ui skill (`vibest skill get a2ui`) and pass the file with `--ui <file>`
(or `--ui -` for stdin). vibest compiles it when you open the item; when it does not fit, nothing is recorded and you
get the compiler's error. Fix the file and open again.
