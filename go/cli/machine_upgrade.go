package cli

import (
	"archive/tar"
	"bytes"
	"errors"
	"fmt"
	"hash/fnv"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

const loginPath = `r() { t=$(mktemp) || return; "$SHELL" "$1" env >"$t" 2>&1 & s=$!; (sleep 8; kill -9 $s) >/dev/null & w=$!; wait $s && sed -n "s/^PATH=//p" "$t" | tail -n 1; kill $w; rm -f "$t"; }; l=$(r -lic </dev/null 2>/dev/null); [ -n "$l" ] || l=$(r -lc </dev/null 2>/dev/null); PATH=$HOME/.local/bin:${l:+$l:}$PATH; export PATH; `

const pathVibests = `o=$IFS; IFS=:; for d in $PATH; do IFS=$o; p=$d/vibest; [ -f "$p" ] && [ -x "$p" ] || continue; while [ -L "$p" ]; do l=$(readlink "$p"); case $l in /*) p=$l;; *) p=${p%/*}/$l;; esac; done; printf '%s\t%s\n' "$d/vibest" "$(cd -P "${p%/*}" && pwd -P)/${p##*/}"; done`

const probeMark = "vibest-probe"

const probeScript = loginPath + "echo " + probeMark + `; uname -s; uname -m; sysctl -n sysctl.proc_translated 2>/dev/null || echo 0; ` +
	`if [ -f /etc/alpine-release ] || ldd --version 2>&1 | grep -qi musl; then echo musl; else echo glibc; fi; ` +
	`if command -v vibest >/dev/null; then vibest --version 2>/dev/null || echo broken; else echo missing; fi; echo "$HOME"; ` + pathVibests

const installScript = `set -e; command -v curl >/dev/null || { echo "vibest's install.sh needs curl there; nothing was changed" >&2; exit 3; }; n=$1; t=$(mktemp -d); trap 'rm -rf "$t"' EXIT; head -c "$n" > "$t/payload.tar"; ` +
	`[ $(($(wc -c < "$t/payload.tar"))) -eq "$n" ] || { echo "the copy arrived incomplete; nothing was changed" >&2; exit 3; }; ` +
	`tar -xf "$t/payload.tar" -C "$t"; if [ -n "$2" ]; then sh "$t/install.sh" --from "$t" --releases "$2"; else sh "$t/install.sh" --from "$t"; fi`

const takeOverScript = loginPath + `exec vibest upgrade --installed-version "$1"`

var portTarget = regexp.MustCompile(`^(.+):(\d+)$`)

func controlPath(target string) string {
	hash := fnv.New64a()
	hash.Write([]byte(target))
	return filepath.Join(sock.VibestHome(), fmt.Sprintf("ssh-%012x", hash.Sum64()&0xffffffffffff))
}

func sshArgv(target string, person bool, script string, args ...string) []string {
	argv := []string{"-S", controlPath(target), "-o", "ControlMaster=no", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3", "-o", "BatchMode=yes"}
	if person {
		argv = append(argv[:8], "-t")
	}
	host := target
	if port := portTarget.FindStringSubmatch(target); port != nil {
		argv, host = append(argv, "-p", port[2]), port[1]
	}
	remote := "sh -c " + update.ShellQuote(script) + " vibest"
	for _, arg := range args {
		remote += " " + update.ShellQuote(arg)
	}
	return append(argv, "--", host, remote)
}

func plainTarget(target string) bool {
	return target != "" && !strings.HasPrefix(target, "-") && !strings.ContainsFunc(target, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.IsControl(r)
	})
}

type there struct {
	platform *update.PlatformTarget
	version  string
	home     string
	found    []update.PathVibest
}

func (t there) missing() bool {
	return t.version == ""
}

func (t there) packaged() (update.PathVibest, bool) {
	if len(t.found) != 1 {
		return update.PathVibest{}, false
	}
	only := t.found[0]
	return only, update.DetectInstallMethod([]string{only.Link}, only.Real).Kind == update.InstallNpm
}

func (t there) refusal(target string) error {
	if len(t.found) > 1 {
		each := make([]string, len(t.found))
		for i, entry := range t.found {
			each[i] = entry.Link + " (" + removal(entry) + ")"
		}
		return errors.New("MachineUpgradeFailed: " + target + " has " + strconv.Itoa(len(t.found)) + " vibest installs on PATH: " + strings.Join(each, ", ") + ". A machine keeps exactly one, and vibest does not choose which: remove all but one there, then run this again. Nothing was changed there")
	}
	if _, packaged := t.packaged(); len(t.found) == 0 || packaged {
		return nil
	}
	if link, installed := t.found[0].Link, t.home+"/.local/bin/vibest"; link != installed {
		return errors.New("MachineUpgradeFailed: vibest on " + target + " (" + link + ") is neither where install.sh puts it (" + installed + ") nor a link into a bun or npm install (one reached through a wrapper script, such as pnpm's or a version manager's shim, is not recognized), so installing vibest " + Version + " would leave a second vibest beside it. Upgrade it there the way it was installed (vibest upgrade there), or remove it with the tool that put it there and run this again. Nothing was changed there")
	}
	return nil
}

func removal(entry update.PathVibest) string {
	if _, owned := update.OwnerOf(entry.Real); !owned && entry.Link == entry.Real {
		return "not a link: a wrapper script or a copy another tool manages; remove it with that tool"
	}
	return "remove it with: " + update.RemoveCommand(entry.Link, entry.Real)
}

func foundVibests(lines []string) []update.PathVibest {
	var found []update.PathVibest
	for _, line := range lines {
		link, real, ok := strings.Cut(line, "\t")
		if ok && !slices.ContainsFunc(found, func(entry update.PathVibest) bool { return entry.Real == real }) {
			found = append(found, update.PathVibest{Link: link, Real: real})
		}
	}
	return found
}

func probe(target string) (there, error) {
	var stderr bytes.Buffer
	command := exec.Command("ssh", sshArgv(target, false, probeScript)...)
	command.Stderr = &stderr
	out, err := command.Output()
	lines := strings.Split(strings.TrimSpace(string(out)), "\n")
	mark := slices.Index(lines, probeMark)
	lines = lines[mark+1:]
	if err != nil || mark < 0 || len(lines) < 6 {
		return there{}, errors.New("MachineUpgradeFailed: cannot read the vibest version on " + target + " over ssh without a prompt (" + strings.TrimSpace(stderr.String()) + "), so it is not known to be older. Nothing was changed there")
	}
	facts := lines[:6]
	platform, err := update.ResolvePlatformTarget(strings.ToLower(facts[0]), facts[1], facts[2] == "1", facts[3] == "musl")
	if err != nil {
		return there{}, errors.New("MachineUpgradeFailed: " + target + " runs " + facts[0] + " " + facts[1] + ", for which vibest has no build")
	}
	at := there{platform: platform, home: facts[5], found: foundVibests(lines[6:])}
	if facts[4] == "missing" {
		return at, nil
	}
	version, ok := update.ExtractVersionFromOutput(facts[4])
	if !ok {
		return there{}, errors.New("MachineUpgradeFailed: cannot read the vibest version on " + target + " (vibest --version there printed " + strconv.Quote(facts[4]) + "), so it is not known to be older. Nothing was changed there")
	}
	at.version = version
	return at, nil
}

func ownInstall() update.InstallMethod {
	self, err := selfCommand()
	if err != nil {
		return update.InstallMethod{}
	}
	return update.DetectInstallMethod(self, self[0])
}

func releaseURL() (string, string, error) {
	install := ownInstall()
	config := update.ReleaseConfigFor(install)
	url := strings.TrimRight(config.ReleasesURL, "/") + "/download/v" + Version
	platform, err := update.DetectPlatformTarget()
	if err != nil {
		return "", "", errors.New("MachineUpgradeFailed: " + err.Error())
	}
	release, err := update.ResolveCurlRelease(update.BuildHTTPClient(config.Timeout), update.ReleaseConfig{DownloadURL: url, Timeout: config.Timeout}, update.ChannelOf(Version), platform)
	reason := ""
	switch {
	case err != nil:
		reason = err.Error()
	case release.Version != Version:
		reason = url + "/version names " + release.Version
	default:
		return url, update.RecordedReleases(install), nil
	}
	return "", "", errors.New("MachineUpgradeFailed: vibest " + Version + " has no published release to send there (" + reason + "). A development build is not sent to another machine, since no published SHA-256 vouches for it: install a release on both machines, or this build there by hand. Nothing was changed there")
}

func payload(url string, platform *update.PlatformTarget) ([]byte, error) {
	dir, err := os.MkdirTemp("", "vibest-machine-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	client := update.BuildHTTPClient(update.DefaultHTTPTimeout)
	info := update.NewReleaseInfo(Version, update.ChannelOf(Version), url, platform)
	archive, err := update.DownloadAndVerify(client, info.ArchiveURL, info.ChecksumsURL, info.ArchiveName, filepath.Join(dir, info.ArchiveName), func(update.DownloadProgress) {})
	if err != nil {
		return nil, err
	}
	if _, err := update.DownloadFile(client, url+"/install.sh", filepath.Join(dir, "install.sh"), func(update.DownloadProgress) {}); err != nil {
		return nil, err
	}
	sums := archive.SHA256 + "  " + info.ArchiveName + "\n"
	if err := os.WriteFile(filepath.Join(dir, "SHA256SUMS"), []byte(sums), 0o644); err != nil {
		return nil, err
	}
	var packed bytes.Buffer
	writer := tar.NewWriter(&packed)
	for _, name := range []string{"install.sh", "SHA256SUMS", info.ArchiveName} {
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			return nil, err
		}
		if err := writer.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: int64(len(data))}); err != nil {
			return nil, err
		}
		if _, err := writer.Write(data); err != nil {
			return nil, err
		}
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return packed.Bytes(), nil
}

func runThere(target string, person bool, stdin []byte, script string, args ...string) error {
	command := exec.Command("ssh", sshArgv(target, person, script, args...)...)
	command.Stdout, command.Stderr = os.Stderr, os.Stderr
	command.Stdin = os.Stdin
	if stdin != nil {
		command.Stdin = bytes.NewReader(stdin)
	}
	err := command.Run()
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		return errors.New("exited " + strconv.Itoa(exitErr.ExitCode()) + "; what it said is above")
	}
	if err != nil {
		return errors.New("cannot run ssh: " + err.Error())
	}
	return nil
}

func sendTo(target string, at there, url, releases string) error {
	WriteStderrLine("Sending vibest " + Version + " (" + at.platform.ID + ") from " + url + " to " + target + "…")
	sent, err := payload(url, at.platform)
	if err != nil {
		return errors.New("MachineUpgradeFailed: vibest " + Version + " for " + at.platform.ID + " could not be fetched here (" + err.Error() + "). Nothing was changed there")
	}
	if err := runThere(target, false, sent, installScript, strconv.Itoa(len(sent)), releases); err != nil {
		return errors.New("MachineUpgradeFailed: installing vibest " + Version + " on " + target + " " + err.Error())
	}
	return nil
}

func packageInstallOn(target string, at there, owned update.PathVibest) error {
	shown := update.InstallCommandElsewhere(owned.Real, Version, at.platform).Shown()
	WriteStderrLine("vibest on " + target + " (" + owned.Link + ") is a package-manager install, so it is upgraded the way it was installed: " + target + " fetches vibest " + Version + " from its npm registry, nothing is sent from here. Running there: " + shown + "…")
	if err := runThere(target, false, nil, loginPath+shown); err != nil {
		return errors.New("MachineUpgradeFailed: " + shown + " on " + target + " " + err.Error() + ". Fix that there and run this again; or, to have this machine send the release archive instead, remove that install there (" + update.RemoveCommand(owned.Link, owned.Real) + ") and run this again")
	}
	return nil
}

func installOn(target string, at there, url, releases string) error {
	var err error
	if owned, packaged := at.packaged(); packaged {
		err = packageInstallOn(target, at, owned)
	} else {
		err = sendTo(target, at, url, releases)
	}
	if err != nil {
		return err
	}
	if err := runThere(target, isInteractive(), nil, takeOverScript, Version); err != nil {
		return errors.New("MachineUpgradeFailed: vibest " + Version + " is installed on " + target + ", but replacing its vibestd " + err.Error())
	}
	return nil
}

func installOffer(target string) (string, there) {
	if !plainTarget(target) {
		return "", there{}
	}
	at, err := probe(target)
	switch {
	case err != nil:
		return "", at
	case at.missing():
		return target + " has no vibest", at
	case update.CompareVersions(at.version, Version) < 0:
		return target + " runs vibest " + at.version + ", older than this vibest " + Version, at
	}
	return "", at
}

type savedMachine struct {
	Name   string            `json:"name"`
	Target api.MachineTarget `json:"target"`
}

type connectedMachine struct {
	Status  string  `json:"status"`
	Why     *string `json:"why"`
	Version *string `json:"version"`
}

func machineUpgrade(m *Matches) int {
	if refusedToAgent("machine upgrade") {
		return 1
	}
	name, _ := m.Value("name")
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		target, err := savedTarget(client, name)
		if err != nil {
			return 1, err
		}
		at, err := probe(target)
		if err != nil {
			return 1, bridgeError(err.Error())
		}
		if !at.missing() && update.CompareVersions(at.version, Version) > 0 {
			return 1, bridgeError("MachineUpgradeFailed: " + name + " runs vibest " + at.version + ", newer than this vibest " + Version + "; update this machine instead (vibest upgrade). Nothing was changed there")
		}
		if err := at.refusal(target); err != nil {
			return 1, bridgeError(err.Error())
		}
		url, releases, err := releaseURL()
		if err != nil {
			return 1, bridgeError(err.Error())
		}
		if err := installOn(target, at, url, releases); err != nil {
			return 1, bridgeError(err.Error())
		}
		var now connectedMachine
		if err := client.PostEmptyJSON("/api/machine/"+sock.EncodeURIComponent(name)+"/connect", &now); err != nil {
			return 1, err
		}
		if now.Status != "connected" {
			return 1, bridgeError("MachineUpgradeFailed: vibest " + Version + " is installed on " + name + ", which is " + now.Status + ": " + valueOr(now.Why, "no reason given"))
		}
		WriteStdoutLine(name + " now runs vibest " + valueOr(now.Version, Version) + "; connected")
		return 0, nil
	})
}

func machineLogin(m *Matches) int {
	if refusedToAgent("machine login") {
		return 1
	}
	name, _ := m.Value("name")
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		target, err := savedTarget(client, name)
		if err != nil {
			return 1, err
		}
		argv := []string{"-S", controlPath(target), "-o", "ControlMaster=auto", "-o", "ControlPersist=600", "-o", "BatchMode=no"}
		host := target
		if port := portTarget.FindStringSubmatch(target); port != nil {
			argv, host = append(argv, "-p", port[2]), port[1]
		}
		login := exec.Command("ssh", append(argv, "--", host, "exit")...)
		login.Stdin, login.Stdout, login.Stderr = os.Stdin, os.Stderr, os.Stderr
		login.Env = append(withoutEnv(os.Environ(), "SSH_ASKPASS"), "SSH_ASKPASS_REQUIRE=never")
		if err := login.Run(); err != nil {
			return 1, bridgeError("MachineLoginFailed: logging in to " + target + " failed; ssh said why, above")
		}
		var now connectedMachine
		if err := client.PostEmptyJSON("/api/machine/"+sock.EncodeURIComponent(name)+"/connect", &now); err != nil {
			return 1, err
		}
		line := "logged in to " + name + ": " + now.Status
		if now.Status != "connected" {
			line += " (" + valueOr(now.Why, "no reason given") + ")"
		}
		WriteStdoutLine(line)
		if now.Status != "connected" {
			return 1, nil
		}
		return 0, nil
	})
}

func withoutEnv(env []string, key string) []string {
	kept := env[:0:0]
	for _, entry := range env {
		if !strings.HasPrefix(entry, key+"=") {
			kept = append(kept, entry)
		}
	}
	return kept
}

func savedTarget(client *api.Client, name string) (string, error) {
	var machines struct {
		Data []savedMachine `json:"data"`
	}
	if err := client.GetJSON(api.EndpointMachineList.Path, &machines); err != nil {
		return "", err
	}
	for _, machine := range machines.Data {
		if machine.Name == name {
			return machine.Target.Destination, nil
		}
	}
	return "", bridgeError(guidance("MachineNotFound", "unknown machine "+strconv.Quote(name), "Run `vibest machine ls` and use a listed name.", "caller"))
}
