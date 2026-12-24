package cli

import (
	"archive/tar"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/vibest-dev/vibest/go/internal/testkit"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

func TestADeniedPackageManagerNamesTheSudoCommand(t *testing.T) {
	npm := update.PackageInstall{Program: "npm", Args: []string{"install", "-g", "--prefix", "/opt/node", "@vibest/cli@0.2.0"}, Bin: update.GlobalBin{Dir: "/opt/node/bin"}}
	pnpm := update.PackageInstall{Program: "pnpm", Args: []string{"add", "-g", "@vibest/cli@0.2.0"}, Bin: update.GlobalBin{Ask: true}}
	for _, c := range []struct {
		install update.PackageInstall
		command string
	}{
		{npm, `sudo env PATH=/opt/node/bin:"$PATH" npm install -g --prefix /opt/node @vibest/cli@0.2.0`},
		{pnpm, `sudo env PATH="$PATH" pnpm add -g @vibest/cli@0.2.0`},
	} {
		want := " It may not write there as you; install it as root with: " + c.command + ", then run vibest upgrade to move vibestd and the agents onto it."
		if got := permissionFix(c.install, "npm error code EACCES\nnpm error syscall mkdir"); got != want {
			t.Fatalf("got %q", got)
		}
		if got := permissionFix(c.install, "npm error code E404"); got != "" {
			t.Fatalf("got %q", got)
		}
	}
}

func makeTarGz(t testing.TB, sourceDir, archivePath string) {
	t.Helper()
	out, err := os.Create(archivePath)
	if err != nil {
		t.Fatal(err)
	}
	defer out.Close()
	zipped := gzip.NewWriter(out)
	archive := tar.NewWriter(zipped)
	err = filepath.Walk(sourceDir, func(path string, info os.FileInfo, err error) error {
		if err != nil || path == sourceDir {
			return err
		}
		header, err := tar.FileInfoHeader(info, "")
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(sourceDir, path)
		header.Name = rel
		if info.IsDir() {
			header.Name += "/"
		}
		if err := archive.WriteHeader(header); err != nil || info.IsDir() {
			return err
		}
		file, err := os.Open(path)
		if err != nil {
			return err
		}
		defer file.Close()
		_, err = io.Copy(archive, file)
		return err
	})
	if err == nil {
		err = archive.Close()
	}
	if err == nil {
		err = zipped.Close()
	}
	if err != nil {
		t.Fatal(err)
	}
}

func spawnFileServer(t testing.TB, routes map[string][]byte) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, ok := routes[r.URL.Path]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte("not found"))
			return
		}
		_, _ = w.Write(body)
	}))
	t.Cleanup(server.Close)
	return server.URL
}

type curlLayout struct {
	share  string
	binDir string
	oldBin string
}

func installCurlLayout(t testing.TB, dir, version string) curlLayout {
	t.Helper()
	layout := curlLayout{share: filepath.Join(dir, "share", "vibest"), binDir: filepath.Join(dir, "bin")}
	layout.oldBin = filepath.Join(layout.share, "versions", version, "bin", "vibest")
	data, err := os.ReadFile(vibestBin)
	if err != nil {
		t.Fatal(err)
	}
	testkit.WriteExecutable(t, layout.oldBin, string(data))
	if err := os.MkdirAll(layout.binDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(layout.oldBin, filepath.Join(layout.binDir, "vibest")); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(layout.share, "current"), version+"\n")
	return layout
}

func writeFile(t testing.TB, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func releaseArchive(t testing.TB, dir, name, reported string) (string, []byte, string) {
	t.Helper()
	return releaseArchiveBinary(t, dir, name, "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo 'vibest v"+reported+"'; exit 0; fi\nexit 0\n")
}

func releaseArchiveBinary(t testing.TB, dir, name, vibest string) (string, []byte, string) {
	t.Helper()
	release := filepath.Join(dir, "release-"+name)
	testkit.WriteExecutable(t, filepath.Join(release, "bin", "vibest"), vibest)
	testkit.WriteExecutable(t, filepath.Join(release, "libexec", "vibestd"), "#!/bin/sh\necho 'vibestd takes no arguments; start it with vibest server start' >&2\nexit 2\n")
	target, err := update.DetectPlatformTarget()
	if err != nil {
		t.Fatal(err)
	}
	archivePath := filepath.Join(dir, name+"-"+target.ArchiveName())
	makeTarGz(t, release, archivePath)
	data, err := os.ReadFile(archivePath)
	if err != nil {
		t.Fatal(err)
	}
	digest, err := update.SHA256File(archivePath)
	if err != nil {
		t.Fatal(err)
	}
	return target.ArchiveName(), data, digest
}

func releaseSource(latest string, files map[string][]byte) map[string][]byte {
	routes := map[string][]byte{
		"/releases/latest/download/version": []byte(latest + "\n"),
		"/releases.atom":                    []byte("<link href=\"https://github.com/vibest-dev/vibest/releases/tag/v" + latest + "\"/>\n"),
	}
	for name, body := range files {
		routes["/releases/download/v"+latest+"/"+name] = body
	}
	return routes
}

func curlUpdate(t testing.TB, h *harness, layout curlLayout, url string) invocation {
	writeFile(t, filepath.Join(layout.share, "releases"), url+"/releases\n")
	return invocation{bin: layout.oldBin, args: []string{"upgrade"}, dir: h.workdir, env: append(hostEnv(), "VIBEST_HOME="+h.home, "PATH=/usr/bin:/bin")}
}

func readTrimmed(t testing.TB, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(string(data))
}

func TestUpdateHandlesDevCheckoutFlagConflictAndPinnedHTTPInstallFlows(t *testing.T) {
	version := testVersion(t)
	h := harnessWithHomeAndWorkdir(t)

	conflict := h.run(t, []string{"upgrade", "--beta", "--stable"})
	if conflict.Code != 2 || !strings.HasPrefix(conflict.Stderr, "Error: --beta cannot be used with --stable") {
		t.Fatalf("conflict: %+v", conflict)
	}

	dev := h.run(t, []string{"upgrade"}, "PATH=/usr/bin:/bin")
	if dev.Code != 0 || h.sentinelRan() || !strings.Contains(dev.Stdout, "was not installed by npm or install.sh; nothing to install.") {
		t.Fatalf("dev checkout: %+v", dev)
	}

	layout := installCurlLayout(t, h.dir, version)
	archiveName, archive, digest := releaseArchive(t, h.dir, "999", "999.0.0")

	sameURL := spawnFileServer(t, releaseSource(version, nil))
	same := curlUpdate(t, h, layout, sameURL).run(t)
	if same.Code != 0 || same.Stdout != "Checking for a newer vibest…\nAlready up to date: vibest "+version+"\n" {
		t.Fatalf("up to date: %+v", same)
	}

	badURL := spawnFileServer(t, releaseSource("999.0.0", map[string][]byte{
		"SHA256SUMS": []byte(strings.Repeat("0", 64) + "  " + archiveName + "\n"),
		archiveName:  archive,
	}))
	bad := curlUpdate(t, h, layout, badURL).run(t)
	if bad.Code != 1 || !strings.Contains(bad.Stderr, "checksum mismatch") {
		t.Fatalf("bad checksum: %+v", bad)
	}
	if _, err := os.Stat(filepath.Join(layout.share, "versions", "999.0.0")); err == nil {
		t.Fatal("bad checksum installed 999.0.0")
	}

	okURL := spawnFileServer(t, releaseSource("999.0.0", map[string][]byte{
		"SHA256SUMS": []byte(digest + "  " + archiveName + "\n"),
		archiveName:  archive,
	}))
	ok := curlUpdate(t, h, layout, okURL).run(t)
	if ok.Code != 0 {
		t.Fatalf("pinned update: %+v", ok)
	}
	rest := ok.Stdout
	for _, stage := range []string{"Checking for a newer vibest…", "Downloading vibest 999.0.0…", "Verifying vibest 999.0.0…", "Installing vibest 999.0.0…", "Installed vibest 999.0.0 (was " + version + ")"} {
		at := strings.Index(rest, stage)
		if at < 0 {
			t.Fatalf("missing stage %q in:\n%s", stage, ok.Stdout)
		}
		rest = rest[at+len(stage):]
	}
	if got := readTrimmed(t, filepath.Join(layout.share, "current")); got != "999.0.0" {
		t.Fatalf("current: %q", got)
	}
	share, _ := filepath.EvalSymlinks(layout.share)
	link, err := os.Readlink(filepath.Join(layout.binDir, "vibest"))
	if err != nil || link != filepath.Join(share, "versions", "999.0.0", "bin", "vibest") {
		t.Fatalf("link: %q %v", link, err)
	}
}

func TestUpgradeToInstallsExactlyThatVersion(t *testing.T) {
	version := testVersion(t)
	h := harnessWithHomeAndWorkdir(t)
	for to, reason := range map[string]string{"998.0.0": "was not installed by npm or install.sh", "../latest": "is not a vibest version"} {
		refused := h.run(t, []string{"upgrade", "--to", to}, "PATH=/usr/bin:/bin")
		if refused.Code != 1 || !strings.Contains(refused.Stderr, reason) {
			t.Fatalf("--to %s: %+v", to, refused)
		}
	}

	layout := installCurlLayout(t, h.dir, version)
	archiveName, archive, digest := releaseArchive(t, h.dir, "998", "998.0.0")
	routes := releaseSource("999.0.0", nil)
	routes["/releases/download/v998.0.0/"+archiveName] = archive
	routes["/releases/download/v998.0.0/SHA256SUMS"] = []byte(digest + "  " + archiveName + "\n")
	call := curlUpdate(t, h, layout, spawnFileServer(t, routes))
	call.args = []string{"upgrade", "--to", "998.0.0"}
	if out := call.run(t); out.Code != 0 {
		t.Fatalf("--to: %+v", out)
	}
	if got := readTrimmed(t, filepath.Join(layout.share, "current")); got != "998.0.0" {
		t.Fatalf("current: %q", got)
	}
}

func TestUpgradeOfAPackageInstallHandsOverTheVersionItInstalledAndRestartsTheAgents(t *testing.T) {
	for _, args := range [][]string{{"upgrade", "--to", "998.0.0", "--yes"}, {"upgrade", "--yes"}} {
		t.Run(strings.Join(args, " "), func(t *testing.T) { upgradePackageInstall(t, args) })
	}
}

func upgradePackageInstall(t *testing.T, args []string) {
	version := testVersion(t)
	h := harnessWithHomeAndWorkdir(t)
	command, err := filepath.EvalSymlinks(h.bin)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(vibestBin)
	if err != nil {
		t.Fatal(err)
	}
	bunHome := filepath.Join(h.dir, "bun")
	installed := filepath.Join(bunHome, "install", "global", "node_modules", "@vibest", "cli", "bin", "vibest")
	testkit.WriteExecutable(t, installed, string(data))
	added, handed, next := filepath.Join(h.dir, "added"), filepath.Join(h.dir, "handed"), filepath.Join(h.dir, "next-vibest")
	testkit.WriteExecutable(t, next, "#!/bin/sh\nif [ \"$1\" = --version ]; then echo 'vibest v998.0.0'; exit 0; fi\necho \"$*\" > "+update.ShellQuote(handed)+"\nexec "+update.ShellQuote(command)+" upgrade --installed-version "+version+" \"$4\"\n")
	testkit.WriteExecutable(t, filepath.Join(bunHome, "bin", "bun"), "#!/bin/sh\nif [ \"$1\" = pm ]; then echo '\"998.0.0\"'; exit 0; fi\necho \"$*\" > "+update.ShellQuote(added)+"\ncp "+update.ShellQuote(next)+" "+update.ShellQuote(filepath.Join(bunHome, "bin", "vibest"))+"\n")
	var stopped, restarted atomic.Bool
	spawnLifecycleRouter(t, h.sock, func(method, route string) (string, string) {
		switch {
		case method == "GET" && route == "/api/server/ping" && stopped.Load():
			return "200 OK", `{"protocol":` + sock.Protocol + `,"version":"` + version + `","pid":2002,"instance":"inst_new","command":[` + sock.JSON(command) + `]}`
		case method == "GET" && route == "/api/server/ping":
			return "200 OK", `{"protocol":19,"version":"0.0.0","pid":1001,"instance":"inst_old","command":[` + sock.JSON(installed) + `]}`
		case method == "POST" && route == "/api/server/stop":
			stopped.Store(true)
			return "200 OK", `{"instance":"inst_old"}`
		case method == "GET" && route == "/api/experimental/agent/outdated?current=true":
			return "200 OK", `{"data":[{"sessionId":"ses_old1","agent":"general","harness":"pi","integration":"0.0.0","working":false,"blocked":null}],"cursor":{}}`
		case method == "POST" && route == "/api/experimental/agent/restart":
			restarted.Store(true)
			return "204 No Content", ""
		}
		return "404 Not Found", "{}"
	})

	out := invocation{bin: installed, args: args, dir: h.workdir, env: append(hostEnv(), "VIBEST_HOME="+h.home, "PATH=/usr/bin:/bin")}.run(t)
	if out.Code != 0 || !stopped.Load() || !restarted.Load() {
		t.Fatalf("%+v stopped %t restarted %t", out, stopped.Load(), restarted.Load())
	}
	if got := readTrimmed(t, added); !strings.HasPrefix(got, "add -g @vibest/cli@998.0.0 ") {
		t.Fatalf("installed with: %q", got)
	}
	if got := readTrimmed(t, handed); got != "upgrade --installed-version 998.0.0 --yes" {
		t.Fatalf("handed over with: %q", got)
	}
}

func TestUpdateRefusesVersionMismatchWithoutInstalling(t *testing.T) {
	version := testVersion(t)
	h := harnessWithHomeAndWorkdir(t)
	layout := installCurlLayout(t, h.dir, version)
	archiveName, archive, digest := releaseArchive(t, h.dir, "bad", "0.0.1")
	url := spawnFileServer(t, releaseSource("998.0.0", map[string][]byte{
		archiveName:  archive,
		"SHA256SUMS": []byte(digest + "  " + archiveName + "\n"),
	}))
	ping := `{"protocol":` + sock.Protocol + `,"version":"` + version + `","pid":8888,"instance":"inst_old","command":["/old/vibest"]}`
	spawnLifecycleRouter(t, h.sock, func(_, route string) (string, string) {
		if route == "/api/server/ping" {
			return "200 OK", ping
		}
		return "404 Not Found", "{}"
	})

	refused := curlUpdate(t, h, layout, url).run(t)
	if refused.Code != 1 {
		t.Fatalf("refused: %+v", refused)
	}
	for _, part := range []string{"reports 0.0.1, not 998.0.0", "Nothing was installed: vibest " + version + " stays", "was not stopped and keeps working", "run vibest upgrade again"} {
		if !strings.Contains(refused.Stderr, part) {
			t.Fatalf("stderr lacks %q: %s", part, refused.Stderr)
		}
	}
	if _, err := os.Stat(filepath.Join(layout.share, "versions", "998.0.0")); err == nil {
		t.Fatal("mismatch installed 998.0.0")
	}
	if got := readTrimmed(t, filepath.Join(layout.share, "current")); got != version {
		t.Fatalf("current: %q", got)
	}
}

func TestUpdateReplacesRunningServerAndChecksOutdatedAgents(t *testing.T) {
	version := testVersion(t)
	h := harnessWithHomeAndWorkdir(t)
	newCommand, err := filepath.EvalSymlinks(h.bin)
	if err != nil {
		t.Fatal(err)
	}
	var stopped, restarted atomic.Bool
	spawnLifecycleRouter(t, h.sock, func(method, route string) (string, string) {
		switch {
		case method == "GET" && route == "/api/server/ping" && stopped.Load():
			return "200 OK", `{"protocol":` + sock.Protocol + `,"version":"` + version + `","pid":2002,"instance":"inst_new","command":[` + sock.JSON(newCommand) + `]}`
		case method == "GET" && route == "/api/server/ping":
			return "200 OK", `{"protocol":19,"version":"0.0.0","pid":1001,"instance":"inst_old","command":["/old/bin/vibest"]}`
		case method == "POST" && route == "/api/server/stop":
			stopped.Store(true)
			return "200 OK", `{"instance":"inst_old"}`
		case method == "GET" && route == "/api/experimental/agent/outdated?current=true":
			return "200 OK", `{"data":[{"sessionId":"ses_old1","agent":"general","harness":"pi","integration":"0.0.0","working":false,"blocked":null}],"cursor":{}}`
		case method == "POST" && route == "/api/experimental/agent/restart":
			restarted.Store(true)
			return "204 No Content", ""
		}
		return "404 Not Found", "{}"
	})

	out := h.run(t, []string{"upgrade", "--agents"}, "PATH=/usr/bin:/bin")
	if out.Code != 0 || h.sentinelRan() || !stopped.Load() || !restarted.Load() {
		t.Fatalf("update: %+v", out)
	}
	for _, part := range []string{"Replaced vibestd.\n", "Restarting 1 agent once this command exits."} {
		if !strings.Contains(out.Stdout, part) {
			t.Fatalf("stdout lacks %q: %s", part, out.Stdout)
		}
	}
}

func TestUpgradeAsksAboutTheAgentsOnlyAfterReplacingVibestd(t *testing.T) {
	version := testVersion(t)
	for _, replaces := range []bool{true, false} {
		t.Run(fmt.Sprintf("replaces=%t", replaces), func(t *testing.T) {
			h := harnessWithHomeAndWorkdir(t)
			command, err := filepath.EvalSymlinks(h.bin)
			if err != nil {
				t.Fatal(err)
			}
			var stopped, listed atomic.Bool
			stopped.Store(!replaces)
			spawnLifecycleRouter(t, h.sock, func(method, route string) (string, string) {
				switch {
				case method == "GET" && route == "/api/server/ping" && stopped.Load():
					return "200 OK", `{"protocol":` + sock.Protocol + `,"version":"` + version + `","pid":2002,"instance":"inst_new","command":[` + sock.JSON(command) + `]}`
				case method == "GET" && route == "/api/server/ping":
					return "200 OK", `{"protocol":19,"version":"0.0.0","pid":1001,"instance":"inst_old","command":["/old/bin/vibest"]}`
				case method == "POST" && route == "/api/server/stop":
					stopped.Store(true)
					return "200 OK", `{"instance":"inst_old"}`
				case method == "GET" && route == "/api/experimental/agent/outdated?current=true":
					listed.Store(true)
					return "200 OK", `{"data":[{"sessionId":"ses_a","agent":"general","harness":"pi","integration":"0.0.0","working":true,"blocked":null},{"sessionId":"ses_b","agent":"general","harness":"pi","integration":"0.0.0","working":false,"blocked":null}],"cursor":{}}`
				}
				return "404 Not Found", "{}"
			})

			out := h.run(t, []string{"upgrade"}, "PATH=/usr/bin:/bin")
			offer := "Replaced vibestd.\nNo agent was restarted: no terminal to ask on.\n"
			if out.Code != 0 || listed.Load() != replaces || strings.HasSuffix(out.Stdout, offer) != replaces {
				t.Fatalf("upgrade: %+v listed %t", out, listed.Load())
			}
		})
	}
}

func TestUpdateRestartAgentsAfterRejectsAPidOutsideU32(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	for _, pid := range []string{"-1", "4294967296"} {
		out := h.run(t, []string{"upgrade", "--restart-agents-after", pid})
		if out != (outcome{Code: 2, Stderr: "Error: invalid --restart-agents-after\n"}) {
			t.Fatalf("%s: %+v", pid, out)
		}
	}
}

func TestUpgradeRestartAgentsAfterPassesThePid(t *testing.T) {
	version := testVersion(t)
	h := harnessWithHomeAndWorkdir(t)
	var restartBody atomic.Value
	listenLifecycle(t, h.sock, func(method, route, body string) (string, string) {
		switch {
		case method == "GET" && route == "/api/server/ping":
			return "200 OK", `{"protocol":` + sock.Protocol + `,"version":"` + version + `","pid":1001,"instance":"inst","command":["/bin/vibest"]}`
		case method == "GET" && route == "/api/experimental/agent/outdated?current=true":
			return "200 OK", `{"data":[{"sessionId":"ses_old1","agent":"general","harness":"pi","integration":"0.0.2-beta.17","working":false,"blocked":null}],"cursor":{}}`
		case method == "POST" && route == "/api/experimental/agent/restart":
			restartBody.Store(body)
			return "204 No Content", ""
		}
		return "404 Not Found", "{}"
	})

	out := h.run(t, []string{"upgrade", "--restart-agents-after", "4242", "--yes"}, "PATH=/usr/bin:/bin")
	if out.Code != 0 || h.sentinelRan() || !strings.Contains(out.Stdout, "Restarting 1 agent once this command exits.") {
		t.Fatalf("restart: %+v", out)
	}
	got, _ := restartBody.Load().(string)
	var sent struct {
		SessionIds []string `json:"sessionIds"`
		AfterPid   uint32   `json:"afterPid"`
	}
	if json.Unmarshal([]byte(got), &sent) != nil || sent.AfterPid != 4242 || !slices.Equal(sent.SessionIds, []string{"ses_old1"}) {
		t.Fatalf("restart body: %q", got)
	}
}

func TestUpgradeHandsRestartToTheInstalledBinary(t *testing.T) {
	version := testVersion(t)
	for _, yes := range []bool{false, true} {
		t.Run(fmt.Sprintf("yes=%t", yes), func(t *testing.T) {
			h := harnessWithHomeAndWorkdir(t)
			layout := installCurlLayout(t, h.dir, version)
			record := filepath.Join(h.dir, "argv")
			if strings.ContainsAny(record, " \t\n'\"\\") {
				t.Fatal(record)
			}
			script := "#!/bin/sh\nif [ \"$1\" = \"--version\" ]; then echo 'vibest v999.0.0'; exit 0; fi\n{ printf '%s\\n' \"$PPID\"; printf '%s\\n' \"$@\"; } > " + record + "\nexit 0\n"
			archiveName, archive, digest := releaseArchiveBinary(t, h.dir, "999-"+fmt.Sprintf("%t", yes), script)
			url := spawnFileServer(t, releaseSource("999.0.0", map[string][]byte{
				archiveName:  archive,
				"SHA256SUMS": []byte(digest + "  " + archiveName + "\n"),
			}))
			share, err := filepath.EvalSymlinks(layout.share)
			if err != nil {
				t.Fatal(err)
			}
			installed := filepath.Join(share, "versions", "999.0.0", "bin", "vibest")
			var stopped atomic.Bool
			listenLifecycle(t, h.sock, func(method, route, _ string) (string, string) {
				switch {
				case method == "GET" && route == "/api/server/ping" && stopped.Load():
					return "200 OK", `{"protocol":` + sock.Protocol + `,"version":"999.0.0","pid":2002,"instance":"inst_new","command":[` + sock.JSON(installed) + `]}`
				case method == "GET" && route == "/api/server/ping":
					return "200 OK", `{"protocol":19,"version":"0.0.0","pid":1001,"instance":"inst_old","command":["/old/bin/vibest"]}`
				case method == "POST" && route == "/api/server/stop":
					stopped.Store(true)
					return "200 OK", `{"instance":"inst_old"}`
				}
				return "404 Not Found", "{}"
			})
			writeFile(t, filepath.Join(layout.share, "releases"), url+"/releases\n")
			args := []string{"upgrade"}
			if yes {
				args = append(args, "--yes")
			}
			out := invocation{bin: layout.oldBin, args: args, dir: h.workdir, env: append(hostEnv(), "VIBEST_HOME="+h.home, "PATH=/usr/bin:/bin")}.run(t)
			if out.Code != 0 || !stopped.Load() || strings.Contains(out.Stdout, "Restarting ") {
				t.Fatalf("handover: %+v", out)
			}
			recorded, err := os.ReadFile(record)
			if err != nil {
				t.Fatalf("no handover argv (%v); output: %+v", err, out)
			}
			lines := strings.Split(strings.TrimSuffix(string(recorded), "\n"), "\n")
			if len(lines) < 2 {
				t.Fatalf("argv:\n%s", recorded)
			}
			parent := lines[0]
			if _, err := strconv.ParseUint(parent, 10, 32); err != nil || parent == "0" {
				t.Fatalf("parent pid %q\n%s", parent, recorded)
			}
			want := []string{"upgrade", "--restart-agents-after", parent}
			if yes {
				want = append(want, "--yes")
			}
			if !slices.Equal(lines[1:], want) {
				t.Fatalf("argv %q, want %q", lines[1:], want)
			}
		})
	}
}

func TestUpgradeRunsNoProcessInTheCallerDirectory(t *testing.T) {
	h := harnessWithHomeAndWorkdir(t)
	writeFile(t, filepath.Join(h.workdir, "package.json"), "{\"name\":\"project\"}\n")
	writeFile(t, filepath.Join(h.workdir, ".npmrc"), "registry=http://127.0.0.1:9/\n")
	writeFile(t, filepath.Join(h.workdir, "bunfig.toml"), "[install]\nregistry = \"http://127.0.0.1:9/\"\n")
	bunHome := filepath.Join(h.dir, "bun")
	installed := filepath.Join(bunHome, "install", "global", "node_modules", "@vibest", "cli", "bin", "vibest")
	data, err := os.ReadFile(vibestBin)
	if err != nil {
		t.Fatal(err)
	}
	testkit.WriteExecutable(t, installed, string(data))
	record := filepath.Join(h.dir, "dirs")
	next := filepath.Join(h.dir, "next-vibest")
	testkit.WriteExecutable(t, next, "#!/bin/sh\nif [ \"$1\" = --version ]; then echo 'vibest v999.0.0'; exit 0; fi\nprintf '%s handover\\n' \"$(pwd -P)\" >> "+update.ShellQuote(record)+"\n")
	testkit.WriteExecutable(t, filepath.Join(bunHome, "bin", "bun"), "#!/bin/sh\nprintf '%s %s\\n' \"$(pwd -P)\" \"$1\" >> "+update.ShellQuote(record)+"\ncase \"$1\" in\npm) echo '\"999.0.0\"' ;;\nadd) cp "+update.ShellQuote(next)+" "+update.ShellQuote(filepath.Join(bunHome, "bin", "vibest"))+" ;;\nesac\n")
	out := invocation{bin: installed, args: []string{"upgrade"}, dir: h.workdir, env: append(hostEnv(), "VIBEST_HOME="+h.home, "PATH=/usr/bin:/bin")}.run(t)
	if out.Code != 0 {
		t.Fatalf("upgrade: %+v", out)
	}
	global, err := filepath.EvalSymlinks(filepath.Join(bunHome, "install", "global"))
	if err != nil {
		t.Fatal(err)
	}
	home, err := filepath.EvalSymlinks(h.home)
	if err != nil {
		t.Fatal(err)
	}
	recorded, err := os.ReadFile(record)
	if err != nil {
		t.Fatalf("no processes recorded (%v); output: %+v", err, out)
	}
	lines := strings.Split(strings.TrimSuffix(string(recorded), "\n"), "\n")
	for _, want := range []string{global + " pm", global + " add", home + " handover"} {
		if !slices.Contains(lines, want) {
			t.Fatalf("no %q in:\n%s", want, recorded)
		}
	}
	for _, line := range lines {
		if !strings.HasPrefix(line, global+" ") && !strings.HasPrefix(line, home+" ") {
			t.Fatalf("a process ran outside the install and the vibest home: %q", line)
		}
	}
}

func TestUpgradeKeepsItsNameForOlderReleases(t *testing.T) {
	if subcommand(rootCommand(), "upgrade") == nil {
		t.Fatal("no upgrade command: an older vibest that installed this one by a package manager hands its update over to <new vibest> upgrade")
	}
}

func TestReinstallLineNamesTheReleaseItInstalls(t *testing.T) {
	for version, want := range map[string]string{
		"0.0.2-beta.16": "curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v0.0.2-beta.16/install.sh | sh -s -- --beta",
		"0.0.2":         "curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v0.0.2/install.sh | sh",
	} {
		if got := reinstallLine(version); got != want {
			t.Errorf("reinstallLine(%q) = %q, want %q", version, got, want)
		}
	}
}
