package update

import (
	"bytes"
	"context"
	"errors"
	"os/exec"
	"strings"
	"time"
)

func ServerStartFailure(vibestd string, target PlatformTarget, timeout time.Duration) string {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, vibestd, "--version")
	cmd.WaitDelay = time.Second
	var out bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &out
	err := cmd.Run()
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) && exitErr.ExitCode() == 2 {
		return ""
	}
	first, _, _ := strings.Cut(strings.TrimSpace(out.String()), "\n")
	if first == "" {
		if err == nil {
			first = "exit status 0"
		} else {
			first = err.Error()
		}
	}
	needs := ""
	if target.Libc == Musl {
		needs = "; on musl it needs libstdc++ and libgcc (on Alpine: apk add libstdc++ libgcc)"
	}
	return "vibestd cannot start on this system (" + first + ")" + needs
}
