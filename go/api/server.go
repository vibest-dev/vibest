package api

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode"

	"github.com/vibest-dev/vibest/go/sock"
)

const (
	ShutdownDeadline   = 10 * time.Second
	ShutdownFlush      = 1500 * time.Millisecond
	ServerStartTimeout = 21500 * time.Millisecond
	ServerPollInterval = 200 * time.Millisecond
)

func unavailable(socket, message string) *ApiError {
	return &ApiError{Kind: ErrServerUnavailable, Socket: socket, Message: message}
}

func CanonicalCurrentExe() (string, error) {
	raw, err := os.Executable()
	if err != nil {
		return "", err
	}
	if canonical, err := filepath.EvalSymlinks(raw); err == nil {
		if absolute, err := filepath.Abs(canonical); err == nil {
			return absolute, nil
		}
	}
	return raw, nil
}

func VibestdExecOverride() (string, bool) {
	return sock.NonEmptyEnv("VIBEST_SERVER_PATH")
}

func isFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

func ResolveVibestdExecFrom(selfExe, overrideExec string) (string, error) {
	if overrideExec != "" {
		if isFile(overrideExec) {
			return overrideExec, nil
		}
		return "", errors.New("could not find vibestd (searched: " + overrideExec + ")")
	}
	exeDir := filepath.Dir(selfExe)
	packaged := filepath.Join(filepath.Dir(exeDir), "libexec", "vibestd")
	if isFile(packaged) {
		return packaged, nil
	}
	sibling := filepath.Join(exeDir, "vibestd")
	if isFile(sibling) {
		return sibling, nil
	}
	return "", errors.New("could not find vibestd (searched: " + packaged + ", " + sibling + "); reinstall vibest or run pnpm build")
}

type ServerOptions struct {
	VibestHome   string
	SocketPath   string
	LogPath      string
	Program      string
	Arg0         string
	Args         []string
	Env          [][2]string
	Timeout      time.Duration
	PollInterval time.Duration
}

func ServerOptionsFromEnv() (ServerOptions, error) {
	selfExe, err := CanonicalCurrentExe()
	if err != nil {
		return ServerOptions{}, unavailable(sock.SocketPathIn(sock.VibestHome()), "could not locate current executable: "+sock.OSErrorText(err))
	}
	return ServerOptionsForExecutable(selfExe)
}

func ServerOptionsForExecutable(selfExe string) (ServerOptions, error) {
	home := sock.VibestHome()
	overrideExec, _ := VibestdExecOverride()
	program, err := ResolveVibestdExecFrom(selfExe, overrideExec)
	if err != nil {
		return ServerOptions{}, unavailable(sock.SocketPathIn(home), err.Error())
	}
	options := ServerOptionsForCommand(home, program, selfExe, nil)
	if os.Getenv("VIBEST_CLI_PATH") == "" {
		options.Env = append(options.Env, [2]string{"VIBEST_CLI_PATH", selfExe})
	}
	return options, nil
}

func ServerOptionsForCommand(vibestHome, program, arg0 string, args []string) ServerOptions {
	return ServerOptions{
		VibestHome:   vibestHome,
		SocketPath:   sock.SocketPathIn(vibestHome),
		LogPath:      sock.LogPathIn(vibestHome),
		Program:      program,
		Arg0:         arg0,
		Args:         args,
		Timeout:      ServerStartTimeout,
		PollInterval: ServerPollInterval,
	}
}

func spawnDetachedServer(options ServerOptions) (<-chan struct{}, error) {
	if err := os.MkdirAll(options.VibestHome, 0o777); err != nil {
		return nil, unavailable(options.SocketPath, "failed to create "+options.VibestHome+": "+sock.OSErrorText(err))
	}
	if parent := filepath.Dir(options.LogPath); parent != "" {
		if err := os.MkdirAll(parent, 0o777); err != nil {
			return nil, unavailable(options.SocketPath, "failed to create "+parent+": "+sock.OSErrorText(err))
		}
	}
	logFile, err := os.OpenFile(options.LogPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o666)
	if err != nil {
		return nil, unavailable(options.SocketPath, "failed to open "+options.LogPath+": "+sock.OSErrorText(err))
	}
	defer logFile.Close()
	env := append(os.Environ(), "VIBEST_HOME="+options.VibestHome)
	for _, pair := range options.Env {
		env = append(env, pair[0]+"="+pair[1])
	}
	command := &exec.Cmd{
		Path:        options.Program,
		Args:        append([]string{options.Arg0}, options.Args...),
		Dir:         "/",
		Env:         env,
		Stdout:      logFile,
		Stderr:      logFile,
		SysProcAttr: &syscall.SysProcAttr{Setsid: true},
	}
	if err := command.Start(); err != nil {
		return nil, unavailable(options.SocketPath, "vibestd was not started ("+options.Program+"): "+sock.OSErrorText(err))
	}
	exited := make(chan struct{})
	go func() {
		_ = command.Wait()
		close(exited)
	}()
	return exited, nil
}

func extractTaggedLogLine(logPath string, logAt int64) (string, bool) {
	data, err := os.ReadFile(logPath)
	if err != nil {
		return "", false
	}
	if int64(len(data)) >= logAt {
		data = data[logAt:]
	}
	text := strings.TrimSuffix(lossyUTF8(data), "\n")
	last, found := "", false
	for _, raw := range strings.Split(text, "\n") {
		line := strings.TrimSpace(strings.TrimSuffix(raw, "\r"))
		tag, rest, ok := strings.Cut(line, ": ")
		if !ok || rest == "" || !isErrorTag(tag) {
			continue
		}
		last, found = tag+": "+rest, true
	}
	return last, found
}

func isErrorTag(tag string) bool {
	if tag == "" || tag[0] < 'A' || tag[0] > 'Z' {
		return false
	}
	for _, r := range tag[1:] {
		if r > unicode.MaxASCII || !(unicode.IsLetter(r) || unicode.IsDigit(r)) {
			return false
		}
	}
	return true
}

func StartServer(options ServerOptions) (PingResult, error) {
	client := Unix(options.SocketPath)
	var logAt int64
	if info, err := os.Stat(options.LogPath); err == nil {
		logAt = info.Size()
	}
	exited, err := spawnDetachedServer(options)
	if err != nil {
		return PingResult{}, err
	}
	deadline := time.Now().Add(options.Timeout)
	childExited := false
	for {
		if ping, err := client.Ping(); err == nil {
			return ping, nil
		}
		select {
		case <-exited:
			if ping, err := client.Ping(); err == nil {
				return ping, nil
			}
			childExited = true
		default:
		}
		now := time.Now()
		if childExited || !now.Before(deadline) {
			break
		}
		time.Sleep(min(options.PollInterval, deadline.Sub(now)))
	}
	message, ok := extractTaggedLogLine(options.LogPath, logAt)
	if !ok {
		message = "vibestd did not come up; see " + options.LogPath
	}
	return PingResult{}, &ApiError{Kind: ErrServerUnavailable, Socket: options.SocketPath, Message: message, Exited: childExited}
}

func EnsureServer(options ServerOptions) (PingResult, error) {
	if ping, err := Unix(options.SocketPath).Ping(); err == nil {
		return ping, nil
	}
	return StartServer(options)
}
