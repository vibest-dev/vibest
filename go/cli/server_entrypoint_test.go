package cli

import (
	"bufio"
	"io"
	"net"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/vibest-dev/vibest/go/internal/testkit"
)

func envWithout(names ...string) []string {
	var env []string
	for _, entry := range hostEnv() {
		name, _, _ := strings.Cut(entry, "=")
		if !strings.Contains(" "+strings.Join(names, " ")+" ", " "+name+" ") {
			env = append(env, entry)
		}
	}
	return env
}

func missingCLI(t testing.TB) string {
	return filepath.Join(testkit.TempDir(t), "does-not-exist")
}

func TestVersionFlagsPrintExactVersionWithoutExecingCLI(t *testing.T) {
	want := "vibest v" + testVersion(t) + "\n"
	env := append(hostEnv(), "VIBEST_SERVER_EXEC="+missingCLI(t))
	for _, flag := range []string{"--version", "-v"} {
		got := invocation{bin: vibestBin, args: []string{flag}, env: env}.run(t)
		if got != (outcome{Stdout: want}) {
			t.Fatalf("%s: %+v", flag, got)
		}
	}
}

func TestHelpFlagsRenderNativelyWithoutExecingCLI(t *testing.T) {
	env := append(hostEnv(), "VIBEST_SERVER_EXEC="+missingCLI(t))
	for _, argv := range [][]string{{"--help"}, {"-h"}, {"ls", "--help"}, {"issue", "update", "-h"}, {"mcp", "rm", "--help"}, {"connect", "--help"}} {
		got := invocation{bin: vibestBin, args: argv, env: env}.run(t)
		if got.Code != 0 || !strings.Contains(got.Stdout, "Usage: vibest") || got.Stderr != "" {
			t.Fatalf("%q: %+v", argv, got)
		}
	}
}

func TestUsageErrorsRenderNativelyWithExit2WithoutExecingCLI(t *testing.T) {
	env := append(envWithout("NO_COLOR", "FORCE_COLOR"), "VIBEST_SERVER_EXEC="+missingCLI(t))
	cases := []struct {
		argv       []string
		problem    string
		suggestion string
	}{
		{[]string{"skill", "list"}, "unrecognized subcommand 'list'", "'ls'"},
		{[]string{"ls", "--al"}, "unexpected argument '--al'", "'--all'"},
		{[]string{"--help", "--help"}, "cannot be used multiple times", ""},
		{[]string{"peek", "-n", "abc"}, "invalid value 'abc'", ""},
		{[]string{"peek", "-n", "5"}, "required arguments were not provided", ""},
	}
	for _, c := range cases {
		got := invocation{bin: vibestBin, args: c.argv, env: env}.run(t)
		if got.Code != 2 || !strings.Contains(got.Stderr, c.problem) || !strings.Contains(got.Stderr, "\nUsage: ") || !strings.Contains(got.Stderr, c.suggestion) || strings.Contains(got.Stderr, "\x1b") {
			t.Fatalf("%q: %+v", c.argv, got)
		}
	}
}

func TestClosedStdoutPipeExitsCleanlyWithoutPanic(t *testing.T) {
	env := append(hostEnv(), "VIBEST_SERVER_EXEC="+missingCLI(t))
	for _, argv := range [][]string{{"--help"}, {"completion", "fish"}} {
		cmd := exec.Command(vibestBin, argv...)
		cmd.Env = env
		stdout, err := cmd.StdoutPipe()
		if err != nil {
			t.Fatal(err)
		}
		stderr, err := cmd.StderrPipe()
		if err != nil {
			t.Fatal(err)
		}
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		head := make([]byte, 16)
		if _, err := io.ReadFull(stdout, head); err != nil {
			t.Fatal(err)
		}
		_ = stdout.Close()
		errText, _ := io.ReadAll(stderr)
		_ = cmd.Wait()
		if code := cmd.ProcessState.ExitCode(); code != 0 || len(errText) != 0 {
			t.Fatalf("%q: exit %d stderr %q", argv, code, errText)
		}
	}
}

func TestHarnessHookFastPathHitsUnixSocketWithoutExecingCLI(t *testing.T) {
	h := newHarness(t, false)
	listener, err := net.Listen("unix", h.sock)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	captured := make(chan testkit.Request, 1)
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			close(captured)
			return
		}
		defer conn.Close()
		request, _ := testkit.ReadHTTPRequest(bufio.NewReader(conn))
		_, _ = conn.Write([]byte("HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\n{\"ok\":123}"))
		captured <- request
	}()

	got := h.cmd("harness", "hook", "/api/hook/test", "vibest-harness: claude").with("VIBEST_SESSION_ID=ses_hook", "VIBEST_PROJECT_ID=prj_hook").input([]byte(`{"event":"ping"}`)).run(t)
	request := <-captured
	if got.Code != 0 || h.sentinelRan() || got.Stdout != `{"ok":123}` {
		t.Fatalf("hook: %+v", got)
	}
	if request.Line != "POST /api/hook/test HTTP/1.1" || request.Headers["vibest-harness"] != "claude" || request.Body != `{"event":"ping"}` {
		t.Fatalf("request: %+v", request)
	}
}

func TestLocalChecksFailNativelyWithoutExecingCLI(t *testing.T) {
	cases := []struct {
		argv   []string
		agent  bool
		prefix string
	}{
		{[]string{"project", "create", "/tmp/c", "--from", "/a"}, true, "Forbidden: an agent may not run vibest project create;"},
		{[]string{"project", "add"}, true, "Forbidden: an agent may not run vibest project add;"},
		{[]string{"project", "move", "/old"}, true, "Forbidden: an agent may not run vibest project move;"},
		{[]string{"project", "archive"}, true, "Forbidden: an agent may not run vibest project archive;"},
		{[]string{"machine", "add", "mini", "user@host"}, true, "Forbidden: an agent may not run vibest machine add;"},
		{[]string{"mcp", "add", "srv"}, false, "McpConfigError: Provide either --url or a local command"},
		{[]string{"mcp", "call", "srv"}, false, "McpConfigError: Specify <server> <tool> [json] or <server.tool> [json]"},
		{[]string{"mcp", "exec"}, false, "McpConfigError: Provide JavaScript code or --file <script.js>"},
		{[]string{"automation", "create", "job"}, false, "AutomationInvalidError: Specify exactly one trigger:"},
	}
	env := append(hostEnv(), "VIBEST_SERVER_EXEC="+missingCLI(t))
	for _, c := range cases {
		t.Run(strings.Join(c.argv, " "), func(t *testing.T) {
			if unported(c.argv) {
				t.Skip("handler not ported yet")
			}
			call := invocation{bin: vibestBin, args: c.argv, env: env}
			if c.agent {
				call = call.with("VIBEST_SESSION_ID=ses_agent1")
			}
			got := call.run(t)
			if got.Code != 1 || !strings.HasPrefix(got.Stderr, c.prefix) {
				t.Fatalf("%+v", got)
			}
		})
	}
}

func TestAnArgumentThatIsNotUTF8Exits2BeforeAnyFastPath(t *testing.T) {
	bad := "\xff"
	env := append(hostEnv(), "VIBEST_HOME="+testkit.TempDir(t), "VIBEST_SERVER_EXEC=/usr/bin/true")
	for _, argv := range [][]string{
		{"daemon", "--foreground", bad},
		{"connect", bad},
		{"harness", "hook", bad},
		{"-v", bad},
		{"ls", bad},
		{bad, "--help"},
		{"send", "ses_1", bad},
	} {
		got := invocation{bin: vibestBin, args: argv, env: env, stdin: []byte{}}.run(t)
		if got != (outcome{Code: 2, Stderr: "vibest: arguments must be valid UTF-8\n"}) {
			t.Fatalf("%q: %+v", argv, got)
		}
	}
}
