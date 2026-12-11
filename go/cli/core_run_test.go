package cli

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"bufio"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
)

func TestReadAttachmentsEncodesBase64AndRejectsDirectoriesMissingAndOversized(t *testing.T) {
	dir := testkit.TempDir(t)
	if err := os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("hello\x00world"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "subdir"), 0o755); err != nil {
		t.Fatal(err)
	}
	ok, err := readAttachments(dir, []string{"notes.txt"})
	if err != nil || len(ok) != 1 || ok[0].Name != "notes.txt" || ok[0].Content != base64.StdEncoding.EncodeToString([]byte("hello\x00world")) {
		t.Errorf("%v %v", ok, err)
	}
	if _, err := readAttachments(dir, []string{"subdir"}); err == nil || err.Error() != "InvalidInput: --file subdir is not a regular file" {
		t.Error(err)
	}
	if _, err := readAttachments(dir, []string{"missing.txt"}); err == nil || !strings.HasPrefix(err.Error(), "FileReadFailed: cannot read --file missing.txt: ") {
		t.Error(err)
	}
	big, err := os.Create(filepath.Join(dir, "big.bin"))
	if err != nil {
		t.Fatal(err)
	}
	_ = big.Truncate(fileCap + 1)
	_ = big.Close()
	if _, err := readAttachments(dir, []string{"big.bin"}); err == nil || err.Error() != "InvalidInput: --file big.bin is larger than 10 MiB" {
		t.Error(err)
	}
}

func TestRunValidationAttachmentsCapabilityGatesAndHarnessGuard(t *testing.T) {
	h := newHarness(t, false)
	noSession := h.run(t, []string{"run", "do work"})
	if noSession.Code != 1 || noSession.Stderr != noCallingSession+"\n" || h.sentinelRan() {
		t.Errorf("%+v", noSession)
	}
	empty := h.run(t, []string{"run", "   "}, "VIBEST_SESSION_ID=ses_parent")
	if empty.Code != 1 || empty.Stderr != "InvalidInput: the prompt is empty\nNext: Give the prompt; nothing was sent.\n" {
		t.Errorf("%+v", empty)
	}
	if err := os.Mkdir(filepath.Join(h.dir, "folder"), 0o755); err != nil {
		t.Fatal(err)
	}
	folder := h.run(t, []string{"run", "--file", "folder", "do work"}, "VIBEST_SESSION_ID=ses_parent")
	if folder.Code != 1 || folder.Stderr != "InvalidInput: --file folder is not a regular file\n" {
		t.Errorf("%+v", folder)
	}
	stopped := h.run(t, []string{"run", "do work"}, "VIBEST_SESSION_ID=ses_parent")
	if stopped.Code != 1 || !strings.HasPrefix(stopped.Stderr, "ServerUnavailable: vibestd is unreachable on ") || h.sentinelRan() {
		t.Errorf("%+v", stopped)
	}
	list := `{"data":[{"harnessId":"claude","binary":"claude","status":{"type":"available"},"listing":{"type":"listed","listedAt":1}}],"cursor":{}}`
	server := spawnScriptedServer(t, h.sock, ok200(fullPing()), ok200(list))
	guard := h.run(t, []string{"run", "claude"}, "VIBEST_SESSION_ID=ses_parent")
	reqs := server.wait(t)
	if len(reqs) != 2 || reqs[1].Route != "/api/harness" || guard.Code != 1 || guard.Stderr != "InvalidInput: the prompt is missing: claude is a harness\nNext: Give the prompt after it: `vibest run claude -- <prompt>`; nothing was started.\n" || h.sentinelRan() {
		t.Errorf("%+v %+v", guard, reqs)
	}
}

func TestRunPostsFullPayloadBase64AttachmentsUUIDAndDropRetry(t *testing.T) {
	h := newHarness(t, false)
	_ = os.WriteFile(filepath.Join(h.dir, "spec.bin"), []byte("\x00abc\xff"), 0o644)
	_ = os.WriteFile(filepath.Join(h.dir, "b.txt"), []byte("second"), 0o644)
	server := spawnScriptedServer(t, h.sock, ok200(fullPing()), nil, ok200(fullPing()), ok200(`{"sessionId":"ses_child","machine":"mini","harness":"claude","routing":{"decisions":{},"trace":[]}}`))
	args := strings.Split("run claude - --title Fix --provider anthropic --model opus --env K=V --env=BAZ=a=b --worktree ses_dir --split ses_pane --runtime hc --machine mini --project prj_remote --agent reviewer --file spec.bin --file=b.txt --from ses_a --to ses_b --with ses_c --issue I-43 --runtime-session rt_1", " ")
	out := h.cmd(args...).with("VIBEST_SESSION_ID=ses_parent", "HC_TERMINAL_ID=t1", "AWS_SECRET_ACCESS_KEY=secret").input([]byte("prompt from stdin\n")).run(t)
	reqs := server.wait(t)
	if out.Code != 0 || h.sentinelRan() || out.Stderr != "" || out.Stdout != "{\"sessionId\":\"ses_child\",\"machine\":\"mini\"}\n" || len(reqs) != 4 {
		t.Fatalf("%+v %d", out, len(reqs))
	}
	if reqs[1].Method != "POST" || reqs[1].Route != "/api/session/run" || reqs[3].Route != "/api/session/run" {
		t.Errorf("%+v", reqs)
	}
	var first, second map[string]any
	_ = json.Unmarshal([]byte(reqs[1].Body), &first)
	_ = json.Unmarshal([]byte(reqs[3].Body), &second)
	id, _ := first["requestId"].(string)
	if !isUUIDv4(id) || second["requestId"] != id {
		t.Errorf("%v %v", first["requestId"], second["requestId"])
	}
	for key, want := range map[string]string{"harness": "claude", "prompt": "prompt from stdin\n", "title": "Fix", "provider": "anthropic", "model": "opus", "worktreeSessionId": "ses_dir", "splitSessionId": "ses_pane", "runtime": "hc", "machine": "mini", "projectId": "prj_remote", "agent": "reviewer", "issueId": "I-43", "runtimeSessionId": "rt_1"} {
		if first[key] != want {
			t.Errorf("%s: %v", key, first[key])
		}
	}
	for key, want := range map[string]string{
		"env":   `{"BAZ":"a=b","K":"V"}`,
		"files": `[{"name":"spec.bin","content":"` + base64.StdEncoding.EncodeToString([]byte("\x00abc\xff")) + `"},{"name":"b.txt","content":"` + base64.StdEncoding.EncodeToString([]byte("second")) + `"}]`,
		"from":  `[{"sessionId":"ses_a"}]`,
		"to":    `[{"sessionId":"ses_b"}]`,
		"with":  `[{"sessionId":"ses_c"}]`,
	} {
		if got, _ := json.Marshal(first[key]); !sameJSON(t, string(got), want) {
			t.Errorf("%s: %s", key, got)
		}
	}
	env, _ := first["callerEnv"].(map[string]any)
	if env["HC_TERMINAL_ID"] != "t1" || env["VIBEST_SESSION_ID"] != nil || env["AWS_SECRET_ACCESS_KEY"] != nil {
		t.Errorf("callerEnv: %v", env)
	}
	for key := range env {
		if !recognisedCallerEnv(key) {
			t.Errorf("callerEnv keeps %s", key)
		}
	}
	_ = os.Remove(h.sock)
	mismatchServer := spawnScriptedServer(t, h.sock, ok200(`{"protocol":999,"version":"9.0.0"}`))
	mismatch := h.cmd("run", "-").with("VIBEST_SESSION_ID=ses_parent").input([]byte("preserved stdin")).run(t)
	mismatchServer.wait(t)
	if mismatch.Code != 1 || mismatch.Stdout != "" || !strings.HasPrefix(mismatch.Stderr, "IncompatibleServer: ") || !strings.Contains(mismatch.Stderr, "protocol 999") || h.sentinelRan() {
		t.Errorf("%+v", mismatch)
	}
}

func TestEnsureServerAutoStartsNativelyForCLINeverForAgentOrStatus(t *testing.T) {
	if _, err := exec.LookPath("python3"); err != nil {
		t.Skip("python3 not on PATH")
	}
	dir := testkit.TempDir(t)
	script := filepath.Join(dir, "mock-vibestd")
	testkit.WriteExecutable(t, script, `#!/usr/bin/env python3
import os, socket, sys

home = os.environ["VIBEST_HOME"]
with open(os.path.join(home, "mock-server.args"), "w") as f:
    f.write(" ".join(sys.argv[1:]))
with open(os.path.join(home, "mock-server.pid"), "w") as f:
    f.write(str(os.getpid()))

sock_path = os.path.join(home, "vibest.sock")
if os.path.exists(sock_path):
    os.unlink(sock_path)
srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
srv.bind(sock_path)
srv.listen(8)
srv.settimeout(5.0)

ping_body = b'{"protocol":`+sock.Protocol+`,"version":"0.0.2-dev","capabilities":{"requests":true}}'
ls_body = b'{"data":[],"cursor":{},"machines":[]}'
locate_body = b'{"projectId":"prj_mock0000","directory":"/repo","archivedAt":null,"repositories":[]}'

def respond(conn, body):
    conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n" + f"Content-Length: {len(body)}\r\n".encode() + b"Connection: close\r\n\r\n" + body)

try:
    for _ in range(4):
        conn, _ = srv.accept()
        raw = conn.recv(4096).decode("utf-8", "ignore")
        first = raw.splitlines()[0] if raw else ""
        if "/api/server/ping" in first:
            respond(conn, ping_body)
        elif "/api/project/location" in first:
            respond(conn, locate_body)
        elif "/api/session" in first:
            respond(conn, ls_body)
        conn.close()
finally:
    srv.close()
`)
	defer func() {
		if text, err := os.ReadFile(filepath.Join(dir, "mock-server.pid")); err == nil {
			if pid, err := strconv.Atoi(strings.TrimSpace(string(text))); err == nil {
				_ = syscall.Kill(pid, syscall.SIGKILL)
			}
		}
	}()
	status := baseCommand(dir, installedWith(t, script), dir, "status").run(t)
	if status.Code != 0 {
		t.Fatalf("%+v", status)
	}
	if _, err := os.Stat(filepath.Join(dir, "mock-server.args")); err == nil {
		t.Fatal("status started a server")
	}
	ls := baseCommand(dir, installedWith(t, script), dir, "ls").run(t)
	if ls.Code != 0 || ls.Stdout != "{\"data\":[],\"cursor\":{},\"machines\":[]}\n" {
		t.Errorf("%+v", ls)
	}
	if args, err := os.ReadFile(filepath.Join(dir, "mock-server.args")); err != nil || string(args) != "" {
		t.Errorf("%q %v", args, err)
	}
}

func TestRequestedTimeoutDoesNotRetrySessionRun(t *testing.T) {
	socket := filepath.Join(testkit.TempDir(t), "vibest.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	var hits atomic.Int32
	done := make(chan struct{})
	go func() {
		defer close(done)
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		request, _ := testkit.ReadHTTPRequest(bufio.NewReader(conn))
		if request.Method == "POST" && request.Route == api.EndpointSessionRun.Path {
			hits.Add(1)
		}
		time.Sleep(120 * time.Millisecond)
		_ = testkit.WriteJSONResponse(conn, "200 OK", "{}")
		_ = conn.Close()
		_ = listener.(*net.UnixListener).SetDeadline(time.Now().Add(100 * time.Millisecond))
		if extra, err := listener.Accept(); err == nil {
			_, _ = testkit.ReadHTTPRequest(bufio.NewReader(extra))
			hits.Add(1)
			_ = extra.Close()
		}
	}()
	client := api.Unix(socket).WithTimeout(35 * time.Millisecond)
	protocol, _ := strconv.ParseFloat(sock.Protocol, 64)
	ping := api.PingResult{Protocol: (*api.Float)(&protocol), Version: "0.0.2-dev", Capabilities: map[string]bool{api.CapabilityRequests: true}}
	_, ok := withRequestedOnClient(client, ping, func(c *api.Client, _ api.PingResult, requestID string) (any, error) {
		var out any
		err := c.PostJSON(api.EndpointSessionRun.Path, map[string]string{"prompt": "slow", "requestId": requestID}, &out)
		return out, err
	})
	<-done
	_ = listener.Close()
	if ok || hits.Load() != 1 {
		t.Errorf("ok=%v hits=%d", ok, hits.Load())
	}
}

func TestSkillLsAndGetExecuteNativelyWithoutExecingCLIOrServer(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	ls := h.run(t, []string{"skill", "ls"})
	var listed struct{ Data []map[string]any }
	if ls.Code != 0 || ls.Stderr != "" || json.Unmarshal([]byte(ls.Stdout), &listed) != nil {
		t.Fatalf("%+v", ls)
	}
	var names []string
	for _, item := range listed.Data {
		names = append(names, item["name"].(string))
	}
	if strings.Join(names, ",") != "attention,core,delegate,mcp,pipeline" {
		t.Error(names)
	}
	core := h.run(t, []string{"skill", "get", "core"})
	if core.Code != 0 || core.Stderr != "" || !strings.HasPrefix(core.Stdout, "---\nname: core\n") || !strings.HasSuffix(core.Stdout, "\n") || strings.HasSuffix(core.Stdout, "\n\n") {
		t.Errorf("%+v", core.Code)
	}
	for _, bad := range []string{"nonexistent", "../core", ""} {
		out := h.run(t, []string{"skill", "get", bad})
		quoted, _ := json.Marshal(bad)
		if out.Code != 1 || out.Stdout != "" || out.Stderr != "UnknownSkill: no built-in skill "+string(quoted)+"; the skills are attention, core, delegate, mcp, pipeline\n" {
			t.Errorf("%q: %+v", bad, out)
		}
	}
	if _, err := os.Stat(filepath.Join(h.home, "vibestd.json")); err == nil || h.sentinelRan() {
		t.Error("server touched")
	}
}

func TestCompletionRendersSupportedShellsAndRejectsInvalidNatively(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	for shell, opening := range map[string]string{"bash": "# bash completion V2 for vibest", "zsh": "#compdef vibest\n", "fish": "# fish completion for vibest"} {
		out := h.run(t, []string{"completion", shell})
		if out.Code != 0 || out.Stderr != "" || !strings.HasPrefix(out.Stdout, opening) {
			t.Errorf("%s: %d %q", shell, out.Code, out.Stderr)
		}
	}
	for _, args := range [][]string{{"completion"}, {"completion", "tcsh"}, {"completion", "powershell"}} {
		out := h.run(t, args)
		if out.Code != 2 || !strings.Contains(out.Stderr, "Error: ") {
			t.Errorf("%q: %+v", args, out)
		}
	}
	if h.sentinelRan() {
		t.Error("cli ran")
	}
}

func cliVersion(t *testing.T) string {
	t.Helper()
	version, err := packageVersion()
	if err != nil {
		t.Fatal(err)
	}
	return version
}

func TestStatusReportsStoppedNativelyWithoutStartingServer(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	out := h.run(t, []string{"status"})
	var parsed map[string]map[string]any
	_ = json.Unmarshal([]byte(out.Stdout), &parsed)
	if out.Code != 0 || out.Stderr != "" || h.sentinelRan() || parsed["client"]["version"] != cliVersion(t) || parsed["server"]["status"] != "stopped" || parsed["server"]["socket"] != h.sock || !strings.HasSuffix(out.Stdout, "\"runtimes\":null}\n") {
		t.Errorf("%+v", out)
	}
}

func TestStatusReportsRunningServerLoadRecordedPidAndUpdateNotice(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	version := cliVersion(t)
	_ = os.WriteFile(filepath.Join(h.home, "vibestd.json"), []byte(`{"pid":4242,"version":"`+version+`","socket":"`+h.sock+`","startedAt":1700000000000}`), 0o644)
	ping := `{"protocol":` + sock.Protocol + `,"version":"` + version + `","machineKind":"mac-mini","runtimes":[{"kind":"hc","status":"online"}],"update":{"checked":1,"latest":"99.0.0","checking":false},"pid":4242,"instance":"ins_1","command":["/bin/vibest"],"startedAt":1700000000000,"capabilities":{"load":true}}`
	load := `{"sampledAt":1700000001000,"cpu":{"count":8,"utilization":0.15},"memory":{"total":16000,"available":8000},"executions":{"working":0}}`
	server := spawnScriptedServer(t, h.sock, ok200(ping), ok200(load))
	out := h.run(t, []string{"status"})
	reqs := server.wait(t)
	if out.Code != 0 || h.sentinelRan() || len(reqs) != 2 || reqs[0].Route != "/api/server/ping" || reqs[1].Route != "/api/machine/load" || reqs[1].Headers["vibest-caller"] != "" {
		t.Fatalf("%+v %+v", out, reqs)
	}
	if out.Stderr != "vibest 99.0.0 is available (current: "+version+"); upgrade with: vibest upgrade\n" {
		t.Error(out.Stderr)
	}
	for _, want := range []string{`"status":"running","pid":4242`, `"recordedPid":4242`, `"sameVersion":true`, `"load":{"sampledAt":1700000001000,"cpu":{"count":8`, `"runtimes":[{"kind":"hc"`} {
		if !strings.Contains(out.Stdout, want) {
			t.Errorf("missing %s in %s", want, out.Stdout)
		}
	}
}

func TestStatusOmitsLoadWhenUnreadAndSuppressesNoticeInSession(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	server := spawnOneShotServer(t, h.sock, "200 OK", `{"protocol":51,"version":"0.0.0","update":{"checked":1,"latest":"99.0.0","checking":false}}`)
	out := h.run(t, []string{"status"}, "VIBEST_SESSION_ID=ses_test")
	req := server.one(t)
	if out.Code != 0 || req.Route != "/api/server/ping" || out.Stderr != "" || h.sentinelRan() {
		t.Fatalf("%+v", out)
	}
	for _, want := range []string{`"status":"running"`, `"sameVersion":false`, `"recordedPid":null`} {
		if !strings.Contains(out.Stdout, want) {
			t.Errorf("missing %s", want)
		}
	}
	if strings.Contains(out.Stdout, `"load"`) {
		t.Error(out.Stdout)
	}
}

func TestStatusEmptySessionEnvDoesNotSuppressUpdateNotice(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	server := spawnOneShotServer(t, h.sock, "200 OK", `{"protocol":51,"version":"0.0.0","update":{"checked":1,"latest":"99.0.0","checking":false}}`)
	out := h.run(t, []string{"status"}, "VIBEST_SESSION_ID=")
	req := server.one(t)
	if out.Code != 0 || req.Route != "/api/server/ping" || h.sentinelRan() || out.Stderr != "vibest 99.0.0 is available (current: "+cliVersion(t)+"); upgrade with: vibest upgrade\n" {
		t.Errorf("%+v", out)
	}
}

func vibestdStub() string {
	return "#!/bin/sh\nprintf 'CLI:%s\\n' \"$VIBEST_CLI_PATH\"\nprintf 'ARGC:%s\\n' \"$#\"\nfor a in \"$@\"; do printf 'ARG:%s\\n' \"$a\"; done\n"
}

func TestServerForegroundExecsVibestdWithExactArgvAndVibestCLI(t *testing.T) {
	dir := testkit.TempDir(t)
	stub := filepath.Join(dir, "stub-server")
	testkit.WriteExecutable(t, stub, vibestdStub())
	installed := installedWith(t, stub)
	bin, err := filepath.EvalSymlinks(installed)
	if err != nil {
		t.Fatal(err)
	}
	out := baseCommand(dir, installed, dir, "server", "--foreground").run(t)
	if out.Code != 0 || out.Stdout != "CLI:"+bin+"\nARGC:0\n" {
		t.Errorf("%+v", out)
	}
	preserved := baseCommand(dir, installed, dir, "server", "--foreground").with("VIBEST_CLI_PATH=/custom/bin/vibest").run(t)
	if preserved.Code != 0 || !strings.HasPrefix(preserved.Stdout, "CLI:/custom/bin/vibest\n") {
		t.Errorf("%+v", preserved)
	}
}

func packagedLayout(t *testing.T) (dir, pkgBin, libexec, link string) {
	t.Helper()
	dir = testkit.TempDir(t)
	pkgBin = filepath.Join(dir, "pkg", "bin", "vibest")
	libexec = filepath.Join(dir, "pkg", "libexec", "vibestd")
	link = filepath.Join(dir, "usr-bin", "vibest")
	for _, path := range []string{pkgBin, libexec, link} {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	data, err := os.ReadFile(vibestBin)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(pkgBin, data, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(pkgBin, link); err != nil {
		t.Fatal(err)
	}
	pkgBin, _ = filepath.EvalSymlinks(pkgBin)
	return dir, pkgBin, libexec, link
}

func TestSymlinkedBinResolvesPackagedLibexecVibestd(t *testing.T) {
	dir, pkgBin, libexec, link := packagedLayout(t)
	testkit.WriteExecutable(t, libexec, vibestdStub())
	out := invocation{bin: link, args: []string{"server", "--foreground"}, env: append(hostEnv(), "VIBEST_HOME="+dir), dir: dir}.run(t)
	if out.Code != 0 || out.Stdout != "CLI:"+pkgBin+"\nARGC:0\n" {
		t.Errorf("%+v", out)
	}
}

func TestExecServerPreservesCanonicalBinPathAsArgv0InPackagedLayout(t *testing.T) {
	dir, pkgBin, libexec, link := packagedLayout(t)
	if err := os.Symlink("/bin/sh", libexec); err != nil {
		t.Fatal(err)
	}
	out := invocation{bin: link, args: []string{"server", "--foreground"}, env: append(hostEnv(), "VIBEST_HOME="+dir), dir: dir, stdin: []byte("printf 'PS:%s\\n' \"$(ps -p $$ -o command=)\"\n")}.run(t)
	line, _, _ := strings.Cut(out.Stdout, "\n")
	if out.Code != 0 || !strings.HasPrefix(line, "PS:"+pkgBin) || strings.Contains(line, "libexec/vibestd") {
		t.Errorf("%+v", out)
	}
}

func TestVibestdAndWhatItStartsDoNotSeeTheHarnessDetectionVariablesOfTheShellThatStartedIt(t *testing.T) {
	dir, _, libexec, link := packagedLayout(t)
	if err := os.Symlink("/bin/sh", libexec); err != nil {
		t.Fatal(err)
	}
	env := append(hostEnv(), "VIBEST_HOME="+dir, "HOME=/home/kept", "MCP_TOKEN=kept", "CLAUDECODE=1", "CLAUDE_CODE_SESSION_ID=c1", "CONDUCTOR_SESSION_ID=w1", "CURSOR_CONVERSATION_ID=x1")
	script := "sh -c 'printf \"%s %s %s %s %s %s %s\\n\" \"$HOME\" \"${PATH:+path}\" \"$MCP_TOKEN\" \"${CLAUDECODE-none}\" \"${CLAUDE_CODE_SESSION_ID-none}\" \"${CONDUCTOR_SESSION_ID-none}\" \"${CURSOR_CONVERSATION_ID-none}\"'\n"
	out := invocation{bin: link, args: []string{"server", "--foreground"}, env: env, dir: dir, stdin: []byte(script)}.run(t)
	if out.Code != 0 || out.Stdout != "/home/kept path kept none none none none\n" {
		t.Errorf("%+v", out)
	}
}

func TestMissingVibestdExits127WithClearError(t *testing.T) {
	dir := testkit.TempDir(t)
	out := baseCommand(dir, vibestBin, dir, "server", "--foreground").run(t)
	if out.Code != 127 || out.Stdout != "" || !strings.Contains(out.Stderr, "could not find vibestd") {
		t.Errorf("%+v", out)
	}
}

func TestConnectFastPathSpeaksVBHTTP01DirectlyWithoutExecingCLI(t *testing.T) {
	h := newHarness(t, false)
	listener, err := net.Listen("unix", h.sock)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	go func() {
		if conn, err := listener.Accept(); err == nil {
			_ = conn.Close()
		}
	}()
	cmd := exec.Command(h.bin, "connect")
	cmd.Env = append(hostEnv(), "VIBEST_HOME="+h.home)
	stdin, _ := cmd.StdinPipe()
	stdout, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	frame := func(kind byte) []byte {
		return append(append([]byte("VBHTTP01"), kind), 0, 0, 0, 0, 0, 0, 0, 0)
	}
	_, _ = stdin.Write(frame(8))
	received := make([]byte, len(frame(9)))
	_, readErr := io.ReadFull(stdout, received)
	_ = stdin.Close()
	err = cmd.Wait()
	if readErr != nil || err != nil || !bytes.Equal(received, frame(9)) || h.sentinelRan() {
		t.Errorf("%v %v %q", readErr, err, received)
	}
}

func TestConnectAutostartsServerOnUnavailableAndReportsFailureWithCleanStdout(t *testing.T) {
	dir := testkit.TempDir(t)
	record := filepath.Join(dir, "server-started")
	stub := filepath.Join(dir, "stub-server")
	testkit.WriteExecutable(t, stub, "#!/bin/sh\nprintf '%s\\n' \"$*\" > '"+record+"'\necho 'BootFailed: mock server declined to bind'\nexit 1\n")
	out := baseCommand(dir, installedWith(t, stub), dir, "connect").run(t)
	recorded, err := os.ReadFile(record)
	if out.Code != 1 || out.Stdout != "" || err != nil || strings.TrimSpace(string(recorded)) != "" || !strings.Contains(out.Stderr, "BootFailed: mock server declined to bind") {
		t.Errorf("%+v %v", out, err)
	}
}

func TestConnectRefusesAgentSessionWithoutExecingCLI(t *testing.T) {
	h := newHarness(t, false)
	out := h.run(t, []string{"connect"}, "VIBEST_SESSION_ID=ses_blocked")
	if out.Code != 1 || h.sentinelRan() || out.Stdout != "" || !strings.Contains(out.Stderr, "Forbidden") {
		t.Errorf("%+v", out)
	}
}
