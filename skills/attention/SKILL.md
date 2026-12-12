---
name: attention
description: Ask the person for a decision, a review or help with a blocker through the attention queue. Read it before you run vibest attention open. When you write a ui, read the a2ui skill.
---

# Attention

Attention is the one channel from you to the person. Open an item when you need their decision, review or help, or when
they must know something; then end your execution. Their answer arrives as a message from the user.

```sh
vibest attention open '<summary>' [--issue <n>] [--ui <file|->]
vibest attention resolve <id>      # withdraw your own item once you no longer need it
```

- Every open is its own item. To replace an item, resolve the old one (`vibest attention resolve <id>`) and open a new one.
- When the user dismisses an item of yours or its issue closes, vibest tells you with a notice naming the item; when you withdraw it yourself, nothing is said.
- The summary stands alone. Terminals, `vibest attention ls` and every client that cannot draw the ui show only the
  summary, so it says what you need and what the choices are.
- The person can always answer in their own words, whatever the ui offers; read the message you get, not only the exits
  you wrote.
- The person answers with `vibest attention resolve <id> '<message>'` or from a client; you get that message.

## The ui

The ui is optional. To write one, read the a2ui skill (`vibest skill get a2ui`) and pass the file with `--ui <file>`
(or `--ui -` for stdin). vibest compiles it when you open the item; when it does not fit, nothing is recorded and you
get the compiler's error. Fix the file and open again.
