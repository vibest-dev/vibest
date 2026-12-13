package cli

import (
	"encoding/json"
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
		LongAbout: "This vibest, whether vibestd is running, this environment's load when vibestd is running, and the terminal runtimes it has. Does not start vibestd",
		Run:       statusRun,
		Returns:   []string{"Status"},
	}
}

const loadTimeout = time.Second

func updateNoticeLine(ping *sock.Object, currentVersion string, suppressSession bool) (string, bool) {
	if suppressSession || ping == nil {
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

func readRecordedPid(home string) any {
	data, err := sock.ReadServerInfo(home)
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
	response, err := sock.Get(socket, api.EndpointExperimentalEnvironmentLoad.Path, headers, loadTimeout)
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

func vibestdStatus(socket, log, version string, ping *sock.Object, recordedPid any) *sock.Object {
	if ping == nil {
		return sock.NewObject().Set("status", "stopped").Set("socket", socket).Set("log", log)
	}
	pingVersion, _ := member(ping, "version").(string)
	return sock.NewObject().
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
}

func probeVibestd(version string) *sock.Object {
	home := sock.VibestHome()
	socket := sock.SocketPathIn(home)
	ping, _ := probePing(socket)
	return vibestdStatus(socket, sock.LogPathIn(home), version, ping, readRecordedPid(home))
}

func buildStatusValue(version string, command []any, ping *sock.Object, load any) *sock.Object {
	value := sock.NewObject().Set("client", sock.NewObject().Set("version", version).Set("command", command))
	if ping == nil {
		return value.Set("server", nil).Set("load", nil)
	}
	return value.Set("server", ping).Set("load", load)
}

func statusRun(m *Matches) int {
	socket := sock.SocketPathIn(sock.VibestHome())
	ping, _ := probePing(socket)
	_, isSession := sock.AgentSessionFromEnv()
	if line, ok := updateNoticeLine(ping, Version, isSession); ok {
		notice(line)
	}
	var load any
	if ping != nil {
		load = fetchLoad(socket)
	}
	writeJSONLine(buildStatusValue(Version, clientCommand(), ping, load))
	return 0
}
