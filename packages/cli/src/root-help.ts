export const ROOT_HELP_FOOTER = `PATHS
  Home      ~/.vibest (override with VIBEST_HOME)
  Config    ~/.vibest/vibest.json
  Logs      ~/.vibest/vibestd.log

FOR AI AGENTS
  Skills matching this vibest ship inside it. SKIP if the relevant vibest skill is already in your context.
  Otherwise read a skill instead of guessing flags:
  vibest skill list                  List built-in skills
  vibest skill get core              Core workflow guide (routes to delegate, pipeline, mcp)
  vibest skill get <name> [--full]   Load a skill (--ref <topic> for one reference)
  vibest skill path [name]           Print the skill directory`
