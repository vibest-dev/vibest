package cli

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

const notInstalledThere = "vibest is not installed here"

const loginPath = `l=$("$SHELL" -lc env </dev/null 2>/dev/null | sed -n "s/^PATH=//p" | tail -n 1); PATH=$HOME/.local/bin:${l:+$l:}$PATH; export PATH; `

const probeScript = loginPath + `command -v vibest >/dev/null || { echo "` + notInstalledThere + `" >&2; exit 127; }; vibest --version`

const installScript = `set -e; ` + loginPath + `u=$1; i=$(curl -fsSL "$u/install.sh") || { echo "cannot read $u/install.sh" >&2; exit 1; }; ` +
	`printf "%s\n" "$i" | VIBEST_DOWNLOAD_URL="$u" sh; b=$(cat "${VIBEST_INSTALL:-$HOME/.local/share/vibest}/bin"); ` +
	`VIBEST_DOWNLOAD_URL="$u" "$b/vibest" update`

var portTarget = regexp.MustCompile(`^(.+):(\d+)$`)

func sshArgv(target string, person bool, script string, args ...string) []string {
	argv := []string{"ssh", "-o", "BatchMode=yes"}
	if person {
		argv = []string{"ssh", "-t"}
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

type found struct {
	version string
	missing bool
}

func vibestThere(target string) (found, bool) {
	command := exec.Command("ssh", sshArgv(target, false, probeScript)[1:]...)
	var stderr bytes.Buffer
	command.Stderr = &stderr
	out, err := command.Output()
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) && strings.Contains(stderr.String(), notInstalledThere) {
		return found{missing: true}, true
	}
	if err != nil {
		return found{}, false
	}
	version, ok := update.ExtractVersionFromOutput(string(out))
	return found{version: version}, ok
}

func releaseURL() (string, error) {
	config := update.ReleaseConfigFromEnv()
	url := config.DownloadURL
	if url == "" {
		url = strings.TrimRight(config.ReleasesURL, "/") + "/download/v" + Version
	}
	platform, err := update.DetectPlatformTarget()
	if err != nil {
		return "", errors.New("MachineUpdateFailed: " + err.Error())
	}
	release, err := update.ResolveCurlRelease(update.BuildHTTPClient(config.Timeout), update.ReleaseConfig{DownloadURL: url, Timeout: config.Timeout}, update.ChannelOf(Version), platform)
	reason := ""
	switch {
	case err != nil:
		reason = err.Error()
	case release.Version != Version:
		reason = url + "/version names " + release.Version
	default:
		return url, nil
	}
	return "", errors.New("MachineUpdateFailed: vibest " + Version + " has no published release to install there (" + reason + "). A development build is not sent to another machine: install a release on both machines, or this build there by hand. Nothing was changed there")
}

func installOn(target string) error {
	url, err := releaseURL()
	if err != nil {
		return err
	}
	WriteStderrLine("Installing vibest " + Version + " on " + target + " from " + url + "…")
	command := exec.Command("ssh", sshArgv(target, isInteractive(), installScript, url)[1:]...)
	command.Stdin, command.Stdout, command.Stderr = os.Stdin, os.Stderr, os.Stderr
	err = command.Run()
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) {
		return errors.New("MachineUpdateFailed: installing vibest " + Version + " on " + target + " exited " + strconv.Itoa(exitErr.ExitCode()) + "; what it said is above")
	}
	if err != nil {
		return errors.New("MachineUpdateFailed: cannot run ssh: " + err.Error())
	}
	return nil
}

func installOffer(target string) string {
	if !plainTarget(target) {
		return ""
	}
	there, ok := vibestThere(target)
	switch {
	case !ok:
		return ""
	case there.missing:
		return target + " has no vibest"
	case update.CompareVersions(there.version, Version) < 0:
		return target + " runs vibest " + there.version + ", older than this vibest " + Version
	}
	return ""
}

type savedMachine struct {
	Name   string `json:"name"`
	Target string `json:"target"`
}

type connectedMachine struct {
	State   string  `json:"state"`
	Reason  *string `json:"reason"`
	Version *string `json:"version"`
}

func machineUpdate(m *Matches) int {
	if refusedToAgent("machine update") {
		return 1
	}
	name, _ := m.Value("name")
	return runVibest(func(client *api.Client, _ api.PingResult) (int, error) {
		var machines []savedMachine
		if err := client.GetJSON(api.EndpointMachineList.Path, &machines); err != nil {
			return 1, err
		}
		target := ""
		for _, machine := range machines {
			if machine.Name == name {
				target = machine.Target
			}
		}
		if target == "" {
			return 1, bridgeError("UnknownMachine: unknown machine " + strconv.Quote(name) + "; vibest machine ls lists them")
		}
		if there, ok := vibestThere(target); ok && !there.missing && update.CompareVersions(there.version, Version) > 0 {
			return 1, bridgeError("MachineUpdateFailed: " + name + " runs vibest " + there.version + ", newer than this vibest " + Version + "; update this machine instead (vibest update). Nothing was changed there")
		}
		if err := installOn(target); err != nil {
			return 1, bridgeError(err.Error())
		}
		var now connectedMachine
		if err := client.PostEmptyJSON("/api/machine/"+sock.EncodeURIComponent(name)+"/connect", &now); err != nil {
			return 1, err
		}
		if now.State != "connected" {
			return 1, bridgeError("MachineUpdateFailed: vibest " + Version + " is installed on " + name + ", which is " + now.State + ": " + valueOr(now.Reason, "no reason given"))
		}
		WriteStdoutLine(name + " now runs vibest " + valueOr(now.Version, Version) + "; connected")
		return 0, nil
	})
}
