# Bot

A bot is one lasting conversation that talks with the person and passes work to their projects. It is a session of
vibestd without a terminal: vibestd runs Claude Code as its own child and talks with it over stdin and stdout
([`packages/core/src/bot`](../../packages/core/src/bot)). Experimental.

## BOT1. A bot has a folder

Each folder `~/.vibest/bots/<name>` with a `soul.md` is a bot. When vibestd starts, a folder that has no session yet
gets one. The head of `soul.md` may give `name`, `program` (only `claude` works) and `model`; the text below it is the
bot's character and is read at each start of its program. What the bot remembers stands in `memory/` in the same folder,
and Claude Code keeps it. A bot whose project is archived is not taken up again.

## BOT2. The person talks with a bot as with any session

A message starts the program, and one that arrives during a turn joins that turn at the next step. The page of
messages holds what the person wrote and what the bot sent them, not its steps.

## BOT3. What the bot sends is what the person sees

A bot answers with `vibest send` to its own session. If the last message of a turn is the person's and the bot has sent
nothing after it, the last text of the turn is shown to them. A turn that nobody asked for and in which it sends nothing
stays silent: no message, no mark.

## BOT4. A permission waits for the person

What Claude Code asks before a tool call waits in the clients like the request of any session, and the answer goes back
to the program. A No with words lets the turn go on, one without words ends it as in a terminal. The guard of tool calls
applies as in a terminal.

Nobody is asked in a turn in which only an automation has spoken: the question is refused at once and never stands in a
client. In any other turn it closes after 30 minutes. Either way the bot reads
`Nobody answered. Go on without it, and tell the user what you left out.` and the turn goes on. A message of the person
into a turn of an automation makes it a turn like any other.

## BOT5. A bot rests and is never archived by itself

[The idle stop](plugins.md#g20-stopping-idle-subagents), where it is on, ends the program of a bot at rest like that of an
agent, and the next message goes on in the same conversation. The archiving after some hours leaves bots alone, and so
does the restart of outdated agents.

## BOT6. A turn goes on after a restart of vibestd

The program ends with vibestd. If a turn was open, the program starts again in the same conversation and the same
execution with `Continue where you left off.` A bot at rest stays at rest.

## BOT7. A bot reads every project and starts no agents

Run by a bot, `vibest project ls`, `vibest issue ls` and `vibest attention ls` show every project of this computer, and
`vibest ls` the main conversations of all of them, resting ones too, each with `projectId` and `activeAt`. It changes
nothing outside its own project. `vibest run`, a launch, and an automation that starts an agent are refused:
`a bot starts no agents`.

## BOT8. A bot and a project's conversation write to each other

A bot may `vibest send` to the main conversation of any project of this computer, not to the agents below it; the person is asked before (BOT9). Its first
message links the two, so that the conversation can write back; one that no bot has written to cannot write to a bot. The
message says that it comes from one:

```
<bot>Juno. It does not see your replies; report with `vibest send ses_… -- '…'`.</bot>
```

## BOT9. A bot does not read the person's own Claude Code setup

It starts with `--strict-mcp-config --setting-sources project,local`, so nothing of `~/.claude` counts for it: settings with
the permission mode, deny rules and hooks, `CLAUDE.md`, skills, agents and plugins. Neither do MCP servers and the connectors
of claude.ai. Vibest's plugin with its guard and skills stays, and so does `vibest mcp`.

Without asking, it searches the web, fetches pages, reads and changes files in its folder and its scratchpad, reads the files
the person sent it, and runs these commands: `vibest ls`, `result`, `read`, `project ls`, `agent ls`, `skill`, `issue`,
`attention`, `automation`, `mcp ls`, `mcp get`, `mcp search`, `mcp types`, `vibest --help` and `vibest send` to its own
session. It asks before an automation with code (`--code-file`, `--code-args`), because the code may call every tool of an MCP
server; before every other `vibest` command, such as `vibest mcp call`, `vibest api`, `vibest secret` and a message to a
project's conversation; before any other command, also one that is joined to a free one; and before it touches any other file. In a turn of an automation it goes without (BOT4). Commands
that Claude Code knows to only read, such as `cat`, `jq` and `date`, need no question inside these folders. What the person allows for good is kept in
`.claude/settings.local.json` in its folder.

A sign-in with `claude auth login` counts for a bot too, one through `env` or `apiKeyHelper` in `~/.claude/settings.json`
does not. The turn then fails, and the page says: `Claude Code is signed out on this computer, or it signs in through env or
apiKeyHelper in ~/.claude/settings.json, which a bot does not read. Run claude auth login, then try again.`
