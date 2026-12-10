package harnessdetect

import "testing"

func TestDetect(t *testing.T) {
	cases := []struct {
		name string
		env  map[string]string
		want Result
	}{
		{"detects an agent from a strong environment variable", map[string]string{"CLAUDECODE": "1"}, Result{Harness: "claude"}},
		{"detects Claude Cowork as the host of Claude Code", map[string]string{"CLAUDECODE": "1", "CLAUDE_CODE_IS_COWORK": "1", "CLAUDE_CODE_SESSION_ID": "session-123"}, Result{Harness: "claude", HarnessSessionID: "session-123", Host: "claude-cowork"}},
		{"detects Claude Code from the Cowork signal alone", map[string]string{"CLAUDE_CODE_IS_COWORK": "1"}, Result{Harness: "claude", Host: "claude-cowork"}},
		{"detects Claude Code without a host", map[string]string{"CLAUDECODE": "1", "CLAUDE_CODE_SESSION_ID": "session-123"}, Result{Harness: "claude", HarnessSessionID: "session-123"}},
		{"detects T3 Code as the host of Claude Code", map[string]string{"CLAUDECODE": "1", "CLAUDE_CODE_ENTRYPOINT": "t3-code", "CLAUDE_CODE_SESSION_ID": "session-123", "T3CODE_CLI_PATH": "/Applications/T3 Code.app/Contents/Resources/bin/t3", "T3CODE_DESKTOP_HOST_SCOPE": "scope-789", "T3CODE_THREAD_ID": "thread-456"}, Result{Harness: "claude", HarnessSessionID: "session-123", Host: "t3-code", HostSessionID: "thread-456"}},
		{"detects T3 Code from the Claude Code entrypoint alone", map[string]string{"CLAUDECODE": "1", "CLAUDE_CODE_ENTRYPOINT": "t3-code"}, Result{Harness: "claude", Host: "t3-code"}},
		{"does not detect a host from other Claude Code entrypoints", map[string]string{"CLAUDECODE": "1", "CLAUDE_CODE_ENTRYPOINT": "cli"}, Result{Harness: "claude"}},
		{"detects T3 Code as the host of Codex", map[string]string{"CLAUDE_AGENT_SDK_VERSION": "0.0.0", "CODEX_CI": "1", "CODEX_INTERNAL_ORIGINATOR_OVERRIDE": "T3 Code", "CODEX_SESSION_ID": "codex-session-123", "CODEX_THREAD_ID": "codex-thread-123", "T3CODE_CLI_PATH": "/Applications/T3 Code.app/Contents/Resources/bin/t3", "T3CODE_DESKTOP_HOST_SCOPE": "scope-789", "T3CODE_THREAD_ID": "thread-456"}, Result{Harness: "codex", HarnessSessionID: "codex-thread-123", Host: "t3-code", HostSessionID: "thread-456"}},
		{"detects T3 Code from the Codex originator alone", map[string]string{"CODEX_THREAD_ID": "codex-thread-123", "CODEX_INTERNAL_ORIGINATOR_OVERRIDE": "T3 Code"}, Result{Harness: "codex", HarnessSessionID: "codex-thread-123", Host: "t3-code"}},
		{"detects Conductor as the host of Claude Code", map[string]string{"CLAUDECODE": "1", "CLAUDE_CODE_SESSION_ID": "session-123", "CONDUCTOR_DEFAULT_BRANCH": "main", "CONDUCTOR_IS_LOCAL": "1", "CONDUCTOR_ROOT_PATH": "/Users/me/repo", "CONDUCTOR_SESSION_ID": "conductor-session-123", "CONDUCTOR_WORKSPACE_ID": "workspace-123", "CONDUCTOR_WORKSPACE_NAME": "lisbon", "CONDUCTOR_WORKSPACE_PATH": "/Users/me/conductor/workspaces/repo/lisbon"}, Result{Harness: "claude", HarnessSessionID: "session-123", Host: "conductor", HostSessionID: "conductor-session-123"}},
		{"does not detect Conductor when it runs Codex", map[string]string{"CODEX_CI": "1", "CODEX_SESSION_ID": "codex-session-123", "CODEX_THREAD_ID": "codex-thread-123"}, Result{Harness: "codex", HarnessSessionID: "codex-thread-123"}},
		{"reports a host without an agent", map[string]string{"T3CODE_THREAD_ID": "thread-456"}, Result{Host: "t3-code", HostSessionID: "thread-456"}},
		{"normalizes session ids across agent-specific environment variables", map[string]string{"CURSOR_AGENT": "1", "CURSOR_CONVERSATION_ID": "conversation-123"}, Result{Harness: "cursor", HarnessSessionID: "conversation-123"}},
		{"detects kiro and normalizes its session id", map[string]string{"KIRO_SESSION_ID": "a537a99b-b87d-450b-ace9-74231e3f4fe8"}, Result{Harness: "kiro", HarnessSessionID: "a537a99b-b87d-450b-ace9-74231e3f4fe8"}},
		{"detects replit and normalizes its session id", map[string]string{"REPLIT_SESSION": "session-123"}, Result{Harness: "replit", HarnessSessionID: "session-123"}},
		{"detects grok and normalizes its session id", map[string]string{"GROK_AGENT": "1", "GROK_SESSION_ID": "01a035a8-166c-7771-8e5e-f67e0dd98c83"}, Result{Harness: "grok", HarnessSessionID: "01a035a8-166c-7771-8e5e-f67e0dd98c83"}},
		{"detects Grok Bot from SAND_BOX_BOOT_ID and normalizes the conversation id", map[string]string{"CURSOR_AGENT": "1", "CURSOR_CONVERSATION_ID": "conversation-123", "SAND_BOX_BOOT_ID": "boot-456"}, Result{Harness: "grok-bot", HarnessSessionID: "conversation-123"}},
		{"detects Grok Bot from SAND_BOX_STORE_ID alone", map[string]string{"SAND_BOX_STORE_ID": "store-789"}, Result{Harness: "grok-bot"}},
		{"detects Devin from DEVIN_DIR", map[string]string{"DEVIN_DIR": "/opt/.devin"}, Result{Harness: "devin"}},
		{"detects Devin from DEVIN_DISABLE_HISTEXPAND", map[string]string{"DEVIN_DISABLE_HISTEXPAND": "1"}, Result{Harness: "devin"}},
		{"detects Factory Droid from FACTORY_ENV", map[string]string{"FACTORY_ENV": "production"}, Result{Harness: "droid"}},
		{"detects rork from RORK_API_URL", map[string]string{"RORK_API_URL": "https://api.rork.com"}, Result{Harness: "rork"}},
		{"detects Muse Code from MUSE_RELEASE_INFO", map[string]string{"MUSE_RELEASE_INFO": `{"channel":"muse-stable","version":"0.1.0-R708.1"}`}, Result{Harness: "muse"}},
		{"detects Muse from JARVIS_HATCHLING_ID and normalizes its session id", map[string]string{"JARVIS_HATCHLING_ID": "hatchling-123", "JARVIS_SESSION_ID": "session-456"}, Result{Harness: "muse-agent", HarnessSessionID: "session-456"}},
		{"detects Muse from HATCH_API_SOCKET alone", map[string]string{"HATCH_API_SOCKET": "/run/hatch/daemon/http-api.sock"}, Result{Harness: "muse-agent"}},
		{"detects bolt from BOLT_ENV", map[string]string{"BOLT_ENV": "1"}, Result{Harness: "bolt"}},
		{"detects bolt from BOLT_ORIGIN", map[string]string{"BOLT_ORIGIN": "1"}, Result{Harness: "bolt"}},
		{"detects bolt from BOLT_SERVER_URL", map[string]string{"BOLT_SERVER_URL": "1"}, Result{Harness: "bolt"}},
		{"detects opencode from OPENCODE", map[string]string{"OPENCODE": "1"}, Result{Harness: "opencode"}},
		{"detects opencode from OPENCODE_PID", map[string]string{"OPENCODE_PID": "12345"}, Result{Harness: "opencode"}},
		{"does not detect unrelated environment variables", map[string]string{"PATH": "/usr/bin"}, Result{}},
		{"names Antigravity agy", map[string]string{"ANTIGRAVITY_AGENT": "1", "ANTIGRAVITY_TRAJECTORY_ID": "trajectory-1"}, Result{Harness: "agy", HarnessSessionID: "trajectory-1"}},
		{"detects pi", map[string]string{"PI_CODING_AGENT": "true"}, Result{Harness: "pi"}},
	}
	for _, c := range cases {
		if got := Detect(c.env); got != c.want {
			t.Errorf("%s: got %+v, want %+v", c.name, got, c.want)
		}
	}
}

func TestNoHarnessUsesTheIdOfAHost(t *testing.T) {
	for _, host := range hosts {
		for _, harness := range harnesses {
			if harness.id == host.id {
				t.Errorf("%s is both a harness and a host", host.id)
			}
		}
	}
}
