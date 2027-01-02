# @vibest/harness-qwen: the vibest Qwen Code hooks

Vibest passes `settings.json` to one launch of Qwen Code through `QWEN_CODE_SYSTEM_SETTINGS_PATH`. Vibest writes nothing
under `~/.qwen`; Qwen Code keeps its chats, logs and state there. Each hook runs `vibest.sh`, which posts to `vibest.sock` through `"$VIBEST_CLI_PATH" harness hook` and
does nothing outside a vibest session:

- `SessionStart`: ready.
- `UserPromptSubmit`: a typed prompt.
- `PreToolUse`: the tool guard, with `onFailure: "block"` because a hook that only fails does not refuse.
  `ask_user_question` also reports the question, as do its `PostToolUse` and `PostToolUseFailure`.
- `Stop`, `StopFailure`: the execution end.
- `Notification` `idle_prompt`: a cancelled turn fires no `Stop`, only this. The script keeps a file from the prompt to
  `Stop` or `StopFailure`, and reports the turn interrupted only when the file of that same turn still stands. It waits a
  second first, because Qwen Code does not await `StopFailure`.
