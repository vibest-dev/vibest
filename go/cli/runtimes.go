package cli

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

const (
	hcInstallVersion        = "0.1.22"
	hcRuntime               = "hc"
	defaultHerdrReleasesURL = "https://releases.herdr.dev"
	hcInstallScript         = "curl -fsSL https://releases.herdr.dev/core/install.sh | sh"
	noRuntimeHelp           = "no terminal runtime is installed. Install herdr-core with " + hcInstallScript + ", or install Rex or Herdr, then run vibest again"
	installerFetchTimeout   = 30 * time.Second
)

var (
	hcBinaries   = []string{"hc", "herdr-core"}
	runtimeOrder = []string{hcRuntime, "rex", "herdr"}
)

type HostEnv struct {
	Home        string
	ConfigDir   string
	PathEnv     string
	BinDir      string
	HCVersion   string
	ReleasesURL string
}

func localBinFrom(hcInstallDir, homeEnv string) string {
	if hcInstallDir != "" {
		return hcInstallDir
	}
	return pathJoin(pathJoin(homeEnv, ".local"), "bin")
}

func currentHostEnv() HostEnv {
	pathEnv, _ := sock.NonEmptyEnv("PATH")
	installDir, _ := sock.NonEmptyEnv("HC_INSTALL_DIR")
	version, ok := sock.NonEmptyEnv("HC_VERSION")
	if !ok {
		version = hcInstallVersion
	}
	releases, ok := sock.NonEmptyEnv("HERDR_RELEASES_URL")
	if !ok {
		releases = defaultHerdrReleasesURL
	}
	return HostEnv{
		Home:        homes.Vibest,
		ConfigDir:   homes.Config,
		PathEnv:     pathEnv,
		BinDir:      localBinFrom(installDir, homes.User),
		HCVersion:   version,
		ReleasesURL: strings.TrimRight(releases, "/"),
	}
}

func hcDefaultDetachKey(configDir string) bool {
	if configDir == "" {
		return true
	}
	data, err := os.ReadFile(filepath.Join(configDir, "herdr-core", "config.toml"))
	if err != nil {
		return errors.Is(err, os.ErrNotExist)
	}
	inTable := false
	for _, rawLine := range strings.Split(string(data), "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if strings.HasPrefix(line, "[") {
			inTable = true
			continue
		}
		if inTable {
			continue
		}
		key, rest, ok := strings.Cut(line, "=")
		if !ok || strings.TrimSpace(key) != "detach_key" {
			continue
		}
		value, valid := parseTOMLString(strings.TrimSpace(rest))
		return valid && strings.EqualFold(strings.TrimSpace(value), `ctrl+\`)
	}
	return true
}

func parseTOMLString(raw string) (string, bool) {
	if strings.HasPrefix(raw, "'") {
		rest := raw[1:]
		end := strings.IndexByte(rest, '\'')
		if end < 0 {
			return "", false
		}
		after := strings.TrimSpace(rest[end+1:])
		if after != "" && !strings.HasPrefix(after, "#") {
			return "", false
		}
		return rest[:end], true
	}
	if !strings.HasPrefix(raw, `"`) {
		return "", false
	}
	var out strings.Builder
	escaped := false
	for i := 1; i < len(raw); i++ {
		ch := raw[i]
		if escaped {
			switch ch {
			case '\\', '"':
				out.WriteByte(ch)
			case 'n':
				out.WriteByte('\n')
			case 'r':
				out.WriteByte('\r')
			case 't':
				out.WriteByte('\t')
			default:
				return "", false
			}
			escaped = false
			continue
		}
		if ch == '\\' {
			escaped = true
			continue
		}
		if ch == '"' {
			after := strings.TrimSpace(raw[i+1:])
			if after != "" && !strings.HasPrefix(after, "#") {
				return "", false
			}
			return out.String(), true
		}
		out.WriteByte(ch)
	}
	return "", false
}

func runtimeName(kind string) string {
	if kind == hcRuntime {
		return "herdr-core"
	}
	return kind
}

func runtimeNoted(kind, note string) string {
	if name := runtimeName(kind); name != kind {
		note = name + ", " + note
	}
	return kind + " (" + note + ")"
}

func runtimeLabel(kind string) string {
	if kind == hcRuntime {
		return runtimeNoted(kind, "current terminal")
	}
	return kind
}

func runtimeRank(kind string) int {
	for i, entry := range runtimeOrder {
		if entry == kind {
			return i
		}
	}
	return len(runtimeOrder)
}

func isExecutableFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0o111 != 0
}

func findHCIn(pathEnv, binDir string) string {
	var dirs []string
	for _, dir := range strings.Split(pathEnv, ":") {
		if dir != "" {
			dirs = append(dirs, dir)
		}
	}
	for _, dir := range append(dirs, binDir) {
		for _, binary := range hcBinaries {
			if candidate := pathJoin(dir, binary); isExecutableFile(candidate) {
				return candidate
			}
		}
	}
	return ""
}

func attachCommand(argv []string, hc string) []string {
	out := append([]string(nil), argv...)
	at := -1
	if len(out) > 0 && out[0] == "env" {
		for i := 1; i < len(out); i++ {
			if !strings.Contains(out[i], "=") {
				at = i
				break
			}
		}
	} else if len(out) > 0 {
		at = 0
	}
	if at >= 0 && out[at] == hcRuntime && hc != "" {
		out[at] = hc
	}
	return out
}

func runtimeDoctor(client *api.Client) ([]api.RuntimeCheck, error) {
	var rows api.ExperimentalRuntimeDoctorResponse
	err := client.PostJSON(api.EndpointExperimentalRuntimeDoctor.Path, api.ExperimentalRuntimeDoctorRequest{Harnesses: []string{}}, &rows)
	return rows.Data, err
}

func availableRuntimes(client *api.Client, env HostEnv) ([]string, error) {
	rows, err := runtimeDoctor(client)
	if err != nil {
		return nil, err
	}
	hc := findHCIn(env.PathEnv, env.BinDir)
	var found []string
	for _, row := range rows {
		if row.Status == "online" || (row.Runtime == hcRuntime && row.Status == "offline" && hc != "") {
			found = append(found, row.Runtime)
		}
	}
	sort.SliceStable(found, func(i, j int) bool { return runtimeRank(found[i]) < runtimeRank(found[j]) })
	return found, nil
}

func hcOnline(client *api.Client) (bool, error) {
	rows, err := runtimeDoctor(client)
	if err != nil {
		return false, err
	}
	for _, row := range rows {
		if row.Runtime == hcRuntime && row.Status == "online" {
			return true, nil
		}
	}
	return false, nil
}

func exitCodeOf(err error) int {
	if err == nil {
		return 0
	}
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		return exitErr.ExitCode()
	}
	return -1
}

func withOutput(failed error, output []byte) error {
	if len(output) == 0 {
		return failed
	}
	return fmt.Errorf("%w\n%s", failed, bytes.TrimSuffix(output, []byte("\n")))
}

func ensureRuntime(client *api.Client, kind string, env HostEnv) error {
	if kind != hcRuntime {
		return nil
	}
	if online, err := hcOnline(client); err != nil || online {
		return err
	}
	hc := findHCIn(env.PathEnv, env.BinDir)
	if hc == "" {
		return errors.New(launchFailed("herdr-core is not running and no hc was found to start it"))
	}
	if output, err := exec.Command(hc, "server", "start").CombinedOutput(); err != nil {
		return withOutput(errors.New(launchFailed(hc+" server start failed")), output)
	}
	return nil
}

func installFailed(detail string) error {
	return errors.New(launchFailed("installing herdr-core failed (" + detail + ")"))
}

func fetchInstallerScript(rawURL string) ([]byte, error) {
	request, err := http.NewRequest(http.MethodGet, rawURL, nil)
	if err != nil || request.URL.Host == "" || (request.URL.Scheme != "http" && request.URL.Scheme != "https") {
		return nil, installFailed("builder error")
	}
	shown := request.URL.String()
	response, err := update.BuildHTTPClient(installerFetchTimeout).Do(request)
	if err != nil {
		return nil, installFailed("error sending request for url (" + shown + ")")
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode > 299 {
		return nil, installFailed("HTTP " + strconv.Itoa(response.StatusCode))
	}
	body, err := io.ReadAll(response.Body)
	if err != nil {
		return nil, installFailed("error decoding response body for url (" + shown + ")")
	}
	return body, nil
}

func runInstallerScript(script []byte, env HostEnv) error {
	command := exec.Command("/bin/sh")
	command.Stdin = bytes.NewReader(script)
	command.Env = append(os.Environ(), "HC_VERSION="+env.HCVersion, "HC_INSTALL_DIR="+env.BinDir, "HERDR_RELEASES_URL="+env.ReleasesURL)
	output, err := command.CombinedOutput()
	if err == nil {
		return nil
	}
	return withOutput(installFailed("exit "+strconv.Itoa(exitCodeOf(err))), output)
}

func installHC(client *api.Client, ui Ui, env HostEnv) (string, error) {
	if _, err := exec.LookPath("curl"); err != nil {
		return "", errors.New(launchFailed("vibest opens agents in terminals of herdr-core, and installing it needs curl. Install curl (Ubuntu, Debian: sudo apt install curl), then run vibest again"))
	}
	prompt := "vibest opens agents in terminals of herdr-core, which is not installed. Install it now?"
	if !ui.AskConfirm(prompt, true) {
		return "", errors.New(launchFailed(noRuntimeHelp))
	}
	ui.WriteStdout("Installing herdr-core…")
	script, err := fetchInstallerScript(env.ReleasesURL + "/core/install.sh")
	if err != nil {
		return "", err
	}
	if err := runInstallerScript(script, env); err != nil {
		return "", err
	}
	if err := ensureRuntime(client, hcRuntime, env); err != nil {
		return "", err
	}
	line := "herdr-core is installed and running."
	if !slices.Contains(strings.Split(env.PathEnv, ":"), env.BinDir) {
		line += " Add " + env.BinDir + " to your PATH to run hc directly."
	}
	ui.WriteStdout(line)
	return hcRuntime, nil
}
