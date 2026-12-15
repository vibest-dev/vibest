package cli

import (
	"errors"
	"os"
	"slices"
	"syscall"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/connect"
	"github.com/vibest-dev/vibest/go/hook"
	"github.com/vibest-dev/vibest/go/sock"
)

func connectCommand() *Command {
	return &Command{
		Name:   "connect",
		About:  "What another environment's vibestd runs over ssh. Joins stdin and stdout to this environment's vibestd, and starts it when it is not running. Not for direct use",
		Hide:   true,
		Run:    connectRun,
		Prints: "nothing of its own: it carries a vibestd connection over stdin and stdout for vibest in another environment",
	}
}

func connectRun(m *Matches) int {
	return runConnect()
}

type Home struct {
	User   string
	Vibest string
}

var homes Home

func Main(args []string, resolved Home) int {
	homes = resolved
	for _, arg := range args {
		if !utf8.ValidString(arg) {
			return usageFailure("Error: arguments must be valid UTF-8")
		}
	}
	switch {
	case len(args) == 2 && args[0] == "server" && args[1] == "--foreground":
		return execVibestd()
	case len(args) == 1 && args[0] == "connect":
		return runConnect()
	case len(args) >= 2 && args[0] == "harness" && args[1] == "hook" && !slices.Contains(args[2:], "-h") && !slices.Contains(args[2:], "--help"):
		return runHarnessHook(args[2:])
	}
	return Run(args)
}

func currentExeError(err error) string {
	return "ServerUnavailable: could not locate current executable: " + sock.OSErrorText(err)
}

func execVibestd() int {
	selfExe, err := api.CanonicalCurrentExe()
	if err != nil {
		exitText(currentExeError(err))
		return 127
	}
	target, err := api.ResolveVibestdExecFrom(selfExe)
	if err != nil {
		exitText("ServerUnavailable: " + err.Error())
		return 127
	}
	env := api.ServerEnv(os.Environ())
	if os.Getenv("VIBEST_CLI_PATH") == "" {
		env = append(env, "VIBEST_CLI_PATH="+selfExe)
	}
	err = syscall.Exec(target, []string{selfExe}, env)
	exitText("ServerUnavailable: failed to exec " + target + ": " + sock.OSErrorText(err))
	if errors.Is(err, syscall.ENOENT) {
		return 127
	}
	return 126
}

func runConnect() int {
	err := connect.Run(socketPath(), os.Stdin, os.Stdout)
	var connectErr *connect.Error
	if errors.As(err, &connectErr) && connectErr.Kind == connect.ServerUnavailable {
		err = startThenConnect()
	}
	if err != nil {
		return exitWith(err)
	}
	return 0
}

func startThenConnect() error {
	options, err := api.ServerOptionsFor(homes.Vibest)
	if err != nil {
		return err
	}
	if _, err := api.EnsureServer(options); err != nil {
		return err
	}
	return connect.Run(options.SocketPath, os.Stdin, os.Stdout)
}

func runHarnessHook(tail []string) int {
	return hook.Run(homes.Vibest, tail, os.Stdin, os.Stdout, os.Stderr)
}

func WriteStdout(text string) {
	_, _ = os.Stdout.WriteString(text)
}

func WriteStderr(text string) {
	_, _ = os.Stderr.WriteString(text)
}

func WriteStdoutLine(text string) {
	WriteStdout(text + "\n")
}

func WriteStderrLine(text string) {
	WriteStderr(text + "\n")
}

func notice(line string) {
	WriteStderrLine(line)
}

func progress(line string) {
	if isTerminal(os.Stderr.Fd()) {
		WriteStderrLine(line)
	}
}

func printThenNotice(data []byte, notices []string) (int, error) {
	if code, err := printAnswer(data); err != nil {
		return code, err
	}
	for _, line := range notices {
		notice(line)
	}
	return 0, nil
}

func usageFailure(line string) int {
	WriteStderrLine(line)
	return 2
}
