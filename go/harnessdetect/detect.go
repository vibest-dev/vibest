package harnessdetect

type signal struct {
	name  string
	value string
}

type definition struct {
	id         string
	env        []signal
	sessionEnv []string
}

var harnesses = []definition{
	{id: "codex", env: []signal{{"CODEX_CI", "1"}, {"CODEX_SHELL", "1"}, {"CODEX_THREAD_ID", ""}}, sessionEnv: []string{"CODEX_THREAD_ID"}},
	{id: "grok-bot", env: []signal{{"SAND_BOX_BOOT_ID", ""}, {"SAND_BOX_STORE_ID", ""}}, sessionEnv: []string{"CURSOR_CONVERSATION_ID"}},
	{id: "cursor", env: []signal{{"CURSOR_AGENT", "1"}, {"CURSOR_CONVERSATION_ID", ""}}, sessionEnv: []string{"CURSOR_CONVERSATION_ID"}},
	{id: "claude", env: []signal{{"CLAUDECODE", "1"}, {"CLAUDE_CODE_SESSION_ID", ""}, {"CLAUDE_CODE_IS_COWORK", ""}}, sessionEnv: []string{"CLAUDE_CODE_SESSION_ID"}},
	{id: "opencode", env: []signal{{"OPENCODE", "1"}, {"OPENCODE_PID", ""}}},
	{id: "devin", env: []signal{{"DEVIN_DIR", ""}, {"DEVIN_DISABLE_HISTEXPAND", ""}}},
	{id: "droid", env: []signal{{"FACTORY_ENV", "production"}}},
	{id: "gemini", env: []signal{{"GEMINI_CLI", "1"}}},
	{id: "grok", env: []signal{{"GROK_AGENT", "1"}, {"GROK_SESSION_ID", ""}}, sessionEnv: []string{"GROK_SESSION_ID"}},
	{id: "agy", env: []signal{{"ANTIGRAVITY_AGENT", "1"}, {"ANTIGRAVITY_TRAJECTORY_ID", ""}}, sessionEnv: []string{"ANTIGRAVITY_TRAJECTORY_ID"}},
	{id: "bolt", env: []signal{{"BOLT_ENV", ""}, {"BOLT_ORIGIN", ""}, {"BOLT_SERVER_URL", ""}}},
	{id: "pi", env: []signal{{"PI_CODING_AGENT", "true"}}},
	{id: "replit", env: []signal{{"REPLIT_SESSION", ""}}, sessionEnv: []string{"REPLIT_SESSION"}},
	{id: "rork", env: []signal{{"RORK_API_URL", ""}}},
	{id: "kiro", env: []signal{{"KIRO_SESSION_ID", ""}}, sessionEnv: []string{"KIRO_SESSION_ID"}},
	{id: "muse", env: []signal{{"MUSE_RELEASE_INFO", ""}}},
	{id: "muse-agent", env: []signal{{"JARVIS_HATCHLING_ID", ""}, {"HATCH_API_SOCKET", ""}}, sessionEnv: []string{"JARVIS_SESSION_ID"}},
	{id: "cline", env: []signal{{"CLINE_WRAPPER_PATH", ""}}},
	{id: "kilocode", env: []signal{{"KILO", "1"}, {"KILOCODE_VERSION", ""}, {"KILO_RUN_ID", ""}}, sessionEnv: []string{"KILO_RUN_ID"}},
	{id: "copilot", env: []signal{{"COPILOT_CLI", "1"}, {"COPILOT_AGENT_SESSION_ID", ""}, {"COPILOT_RUN_APP", "1"}}, sessionEnv: []string{"COPILOT_AGENT_SESSION_ID"}},
}

var hosts = []definition{
	{id: "claude-cowork", env: []signal{{"CLAUDE_CODE_IS_COWORK", ""}}},
	{id: "conductor", env: []signal{{"CONDUCTOR_SESSION_ID", ""}, {"CONDUCTOR_WORKSPACE_ID", ""}, {"CONDUCTOR_WORKSPACE_PATH", ""}, {"CONDUCTOR_ROOT_PATH", ""}, {"CONDUCTOR_IS_LOCAL", ""}}, sessionEnv: []string{"CONDUCTOR_SESSION_ID"}},
	{id: "t3-code", env: []signal{{"T3CODE_THREAD_ID", ""}, {"T3CODE_CLI_PATH", ""}, {"T3CODE_DESKTOP_HOST_SCOPE", ""}, {"CLAUDE_CODE_ENTRYPOINT", "t3-code"}, {"CODEX_INTERNAL_ORIGINATOR_OVERRIDE", "T3 Code"}}, sessionEnv: []string{"T3CODE_THREAD_ID"}},
}

type Result struct {
	Harness          string
	HarnessSessionID string
	Host             string
	HostSessionID    string
}

func Detect(env map[string]string) Result {
	harness, harnessSession := first(harnesses, env)
	host, hostSession := first(hosts, env)
	return Result{Harness: harness, HarnessSessionID: harnessSession, Host: host, HostSessionID: hostSession}
}

func first(definitions []definition, env map[string]string) (string, string) {
	for _, d := range definitions {
		if matches(d, env) {
			return d.id, sessionOf(d, env)
		}
	}
	return "", ""
}

func matches(d definition, env map[string]string) bool {
	for _, s := range d.env {
		if value, ok := env[s.name]; ok && (s.value == "" || value == s.value) {
			return true
		}
	}
	return false
}

func sessionOf(d definition, env map[string]string) string {
	for _, name := range d.sessionEnv {
		if value := env[name]; value != "" {
			return value
		}
	}
	return ""
}
