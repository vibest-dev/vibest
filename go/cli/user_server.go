package cli

import (
	"errors"
	"syscall"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/api"
	"github.com/vibest-dev/vibest/go/sock"
)

func checkProtocol(socket string, ping api.PingResult) error {
	if pingMatchesProtocol(ping) {
		return nil
	}
	return errors.New(formatIncompatibleServer(socket, ping))
}

func connectServerAt(socket string, headers api.CallerHeaders, startOnUnreachable bool) (*api.Client, api.PingResult, error) {
	client := api.Unix(socket)
	ping, err := client.Ping()
	if err != nil {
		apiErr, ok := asAPIError(err)
		if !startOnUnreachable || !ok || !apiErr.IsConnectError() {
			return nil, api.PingResult{}, err
		}
		options, err := api.ServerOptionsFor(homes.Vibest)
		if err != nil {
			return nil, api.PingResult{}, err
		}
		if ping, err = api.EnsureServer(options); err != nil {
			return nil, api.PingResult{}, err
		}
	}
	if err := checkProtocol(socket, ping); err != nil {
		return nil, api.PingResult{}, err
	}
	return client.WithHeaders(headers), ping, nil
}

func connectServer(headers api.CallerHeaders) (*api.Client, api.PingResult, error) {
	return connectServerAt(socketPath(), headers, true)
}

func runUserServer(command string, action func(*api.Client, api.PingResult, string) error) error {
	cwd, err := syscall.Getwd()
	if err != nil {
		return errors.New(launchFailed("could not read current directory: " + sock.OSErrorText(err)))
	}
	if !utf8.ValidString(cwd) {
		return errors.New(launchFailed("current directory is not valid UTF-8"))
	}
	client, ping, err := connectServer(api.UserHeaders(nil))
	if err != nil {
		return err
	}
	return action(client, ping, cwd)
}

func runUserCommand(command string, action func(*api.Client, api.PingResult, string) error) int {
	if err := runUserServer(command, action); err != nil {
		return exitWith(err)
	}
	return 0
}
