package cli

import "os"

func stdoutColor() bool {
	if os.Getenv("NO_COLOR") != "" {
		return false
	}
	if os.Getenv("CLICOLOR_FORCE") != "" {
		return true
	}
	clicolor, clicolorSet := os.LookupEnv("CLICOLOR")
	if clicolorSet && clicolor == "0" {
		return false
	}
	if !isTerminal(os.Stdout.Fd()) {
		return false
	}
	term, termSet := os.LookupEnv("TERM")
	_, ci := os.LookupEnv("CI")
	return (termSet && term != "dumb") || (clicolorSet && clicolor != "0") || ci
}
