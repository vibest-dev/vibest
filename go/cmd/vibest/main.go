package main

import (
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/vibest-dev/vibest/go/cli"
	"github.com/vibest-dev/vibest/go/sock"
)

func main() {
	sock.WalkTrace("vibest main reached", time.Now())
	signal.Notify(make(chan os.Signal, 1), syscall.SIGPIPE)
	os.Exit(cli.Main(os.Args[1:], homeFromEnv()))
}

func homeFromEnv() cli.Home {
	user := os.Getenv("HOME")
	vibest := os.Getenv("VIBEST_HOME")
	if vibest == "" {
		vibest = filepath.Join(user, ".vibest")
	}
	return cli.Home{User: user, Vibest: vibest}
}
