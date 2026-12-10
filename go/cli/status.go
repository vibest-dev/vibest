package cli

import (
	"encoding/json"
	"os"
	"path/filepath"
	"time"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
	"github.com/vibest-dev/vibest/go/update"
)

func statusCommand() *Command {
	return &Command{
		Name:      "status",
		About:     "This vibest, vibestd and the terminal runtimes",
		LongAbout: "This vibest, whether vibestd is running, this machine's load when vibestd is running, and the terminal runtimes it has. Does not start vibestd",
		Run:       statusRun,
	}
}

const loadTimeout = time.Second

func updateNoticeLine(ping *sock.Object, currentVersion string, suppressSession, suppressNoUpdate bool) (string, bool) {
	if suppressSession || suppressNoUpdate || ping == nil {
		return "", false
	}
	latest, ok := member(member(ping, "update"), "latest").(string)
	if !ok || latest == "" || update.CompareVersions(currentVersion, latest) >= 0 {
		return "", false
	}
	return "vibest " + latest + " is available (current: " + currentVersion + "); upgrade with: vibest upgrade", true
}

func isJSONNumber(value any) bool {
	_, ok := value.(json.Number)
	return ok
}

func readRecordedPid(path string) any {
	data, err := os.ReadFile(path)
	if err != nil || !utf8.Valid(data) {
		return nil
	}
	parsed, err := sock.ParseJSON(data)
	if err != nil {
		return nil
	}
	if _, ok := parsed.(*sock.Object); !ok {
		return nil
	}
	pid := member(parsed, "pid")
	if !isJSONNumber(pid) || !isString(member(parsed, "version")) || !isString(member(parsed, "socket")) || !isJSONNumber(member(parsed, "startedAt")) {
		return nil
	}
	return pid
}

func fetchLoad(socket string) any {
	headers := sock.VibestHeaders{}.ToHeaders()
	response, err := sock.Get(socket, "/api/machine/load", headers, loadTimeout)
	if err != nil || !response.IsSuccess() {
		return nil
	}
	value, err := sock.ParseJSON(response.Body)
	if err != nil {
		return nil
	}
	if _, ok := value.(*sock.Object); !ok {
		return nil
	}
	_, cpu := member(value, "cpu").(*sock.Object)
	_, memory := member(value, "memory").(*sock.Object)
	_, executions := member(value, "executions").(*sock.Object)
	if !isJSONNumber(member(value, "sampledAt")) || !cpu || !memory || !executions {
		return nil
	}
	return value
}

func clientCommand() []any {
	if exe, err := api.CanonicalCurrentExe(); err == nil {
		return []any{exe}
	}
	return []any{"vibest"}
}

func vibestdStatus(socket, log, version string, ping *sock.Object, recordedPid any, load any) *sock.Object {
	if ping == nil {
		return sock.NewObject().Set("status", "stopped").Set("socket", socket).Set("log", log)
	}
	pingVersion, _ := member(ping, "version").(string)
	server := sock.NewObject().
		Set("status", "running").
		Set("pid", member(ping, "pid")).
		Set("instance", member(ping, "instance")).
		Set("command", member(ping, "command")).
		Set("startedAt", member(ping, "startedAt")).
		Set("version", pingVersion).
		Set("sameVersion", pingVersion == version).
		Set("protocol", member(ping, "protocol")).
		Set("machineKind", member(ping, "machineKind")).
		Set("update", member(ping, "update")).
		Set("socket", socket).
		Set("log", log).
		Set("recordedPid", recordedPid)
	if load != nil {
		server.Set("load", load)
	}
	return server
}

func probeVibestd(version string, withLoad bool) (*sock.Object, *sock.Object) {
	home := sock.VibestHome()
	socket := sock.SocketPathIn(home)
	recordedPid := readRecordedPid(filepath.Join(home, "vibestd.pid"))
	ping, _ := probePing(socket)
	var load any
	if ping != nil && withLoad {
		load = fetchLoad(socket)
	}
	return ping, vibestdStatus(socket, sock.LogPathIn(home), version, ping, recordedPid, load)
}

func buildStatusValue(version string, command []any, ping, server *sock.Object) *sock.Object {
	var runtimes any
	if ping != nil {
		runtimes = member(ping, "runtimes")
	}
	return sock.NewObject().
		Set("client", sock.NewObject().Set("version", version).Set("command", command)).
		Set("server", server).
		Set("runtimes", runtimes)
}

func statusRun(m *Matches) int {
	ping, server := probeVibestd(Version, true)
	_, isSession := sock.AgentSessionFromEnv()
	_, noUpdateCheck := sock.NonEmptyEnv("VIBEST_NO_UPDATE_CHECK")
	if notice, ok := updateNoticeLine(ping, Version, isSession, noUpdateCheck); ok {
		WriteStderrLine(notice)
	}
	writeJSONLine(buildStatusValue(Version, clientCommand(), ping, server))
	return 0
}
