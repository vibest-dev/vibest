package main

import (
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"github.com/vibest-dev/vibest/go/cli"
)

func main() {
	signal.Notify(make(chan os.Signal, 1), syscall.SIGPIPE)
	os.Exit(cli.Main(os.Args[1:], homeFromEnv()))
}

func homeFromEnv() cli.Home {
	user := os.Getenv("HOME")
	vibest := os.Getenv("VIBEST_HOME")
	if vibest == "" {
		vibest = filepath.Join(user, ".vibest")
	}
	config := os.Getenv("XDG_CONFIG_HOME")
	if config == "" && user != "" {
		config = filepath.Join(user, ".config")
	}
	return cli.Home{User: user, Vibest: vibest, Config: config}
}
