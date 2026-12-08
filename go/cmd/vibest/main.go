package main

import (
	"os"
	"os/signal"
	"syscall"

	"github.com/vibest-dev/vibest/go/cli"
)

func main() {
	signal.Notify(make(chan os.Signal, 1), syscall.SIGPIPE)
	os.Exit(cli.Main(os.Args[1:]))
}
