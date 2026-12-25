# Extensions

A provider transforms a harness or runtime definition (built-ins only). A decider answers a hook that core waits on.
A reaction subscribes to events, reads sessions and sends messages. Only built-ins have `session.sentIn`
and `session.workflowStatus`.
[architecture §7](../../docs/design/architecture.md#7-plugin-architecture).

1. Only core writes the event log, through its commands. A plugin's send is recorded with the plugin as its sender, filled
   in by vibestd.
2. An extension holds no authoritative memory: no plugin storage, no event cursor, no durable delivery. A reaction
   covers reloads and restarts by a pass over current state when it activates, and makes its sends idempotent with
   `requestId`.
3. Core asks: a hook. Nobody asks: a reaction. Do not add a hook for something nobody waits on.
4. Built-ins use the built-in context (`@vibest/plugin/builtin`, Effect form), which is workspace-only: the host builds it
   only for vibest's built-in sources. A user plugin gets the public context (`@vibest/plugin`, the Effect form `{ id, effect }`
   with only `Scope` in its context, or the Promise form `{ id, setup }` adapted over it), whose types are picked from the schema package. A member moves to the public context only with a real outside use,
   named `experimental.` first.
5. If removing an extension would make an accepted command silently do nothing, it is engine and belongs in core, not
   in a plugin.
6. Core never awaits a plugin reaction while holding a session lock.
7. The plugin API stays small: a new context method, hook or event for plugins (`PublicEvents` in
   `@vibest/schema/durable-event-manifest`) comes only with a real use.
8. A hook is `<domain>.hook("<action>.<phase>")`: the domain is the product noun the hook belongs to (`session`,
   `agent`, `tool`, `environment`), the action is the verb the CLI and HTTP operation use for it (`start`, `choose`,
   `execute`, `connect`, `remove`), and the phase is `before` (may change the event or refuse) or `after` (observes).
   An experimental hook's name starts with `experimental.`. An unknown hook name fails the plugin's registration.

Status: in force.
