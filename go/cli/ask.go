package cli

import (
	"bufio"
	"io"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"
)

const defaultPromptTimeout = 120 * time.Second

type Ui interface {
	IsInteractive() bool
	AskChoice(prompt string, choices []string) (int, bool)
	AskDefault(prompt string, choices []string, preselected int) (int, bool)
	AskConfirm(prompt string, defaultYes bool) bool
	WriteStdout(line string)
	WriteStderr(line string)
}

type TerminalUI struct{}

func (TerminalUI) IsInteractive() bool {
	return isInteractive()
}

func (TerminalUI) AskChoice(prompt string, choices []string) (int, bool) {
	return askChoice(prompt, choices)
}

func (TerminalUI) AskDefault(prompt string, choices []string, preselected int) (int, bool) {
	return askChoiceUsing(prompt, choices, preselected, func(full string) (string, bool) {
		return askLineTimeout(full, defaultPromptTimeout)
	})
}

func (TerminalUI) AskConfirm(prompt string, defaultYes bool) bool {
	return askConfirm(prompt, defaultYes)
}

func (TerminalUI) WriteStdout(line string) {
	WriteStdoutLine(line)
}

func (TerminalUI) WriteStderr(line string) {
	WriteStderrLine(line)
}

func isInteractive() bool {
	return isTerminal(os.Stdin.Fd()) && isTerminal(os.Stdout.Fd())
}

func readLineFDTimeout(fd int, timeout time.Duration) (string, bool) {
	deadline := time.Now().Add(timeout)
	var line []byte
	buf := make([]byte, 1)
	for {
		ready, err := waitReadable(fd, deadline)
		if err != nil || !ready {
			return "", false
		}
		n, err := syscall.Read(fd, buf)
		if err == syscall.EINTR {
			continue
		}
		if err != nil {
			return "", false
		}
		if n == 0 {
			if len(line) == 0 {
				return "", false
			}
			break
		}
		if buf[0] == '\n' {
			break
		}
		line = append(line, buf[0])
	}
	text := strings.TrimSuffix(string(line), "\r")
	return text, utf8.ValidString(text)
}

func waitReadable(fd int, deadline time.Time) (bool, error) {
	for {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			return false, nil
		}
		ready, err := selectReadable(fd, max(remaining.Truncate(time.Millisecond), time.Millisecond))
		if err == syscall.EINTR {
			continue
		}
		return ready, err
	}
}

func askLineTimeout(prompt string, timeout time.Duration) (string, bool) {
	WriteStdout(prompt)
	return readLineFDTimeout(int(os.Stdin.Fd()), timeout)
}

func askLineWith(prompt string, reader *bufio.Reader, writer io.Writer) (string, bool) {
	_, _ = io.WriteString(writer, prompt)
	line, err := reader.ReadString('\n')
	if err != nil && (err != io.EOF || line == "") {
		return "", false
	}
	if !utf8.ValidString(line) {
		return "", false
	}
	if trimmed, ok := strings.CutSuffix(line, "\n"); ok {
		line = strings.TrimSuffix(trimmed, "\r")
	}
	return line, true
}

func askLine(prompt string) (string, bool) {
	return askLineTimeout(prompt, defaultPromptTimeout)
}

func formatChoicePrompt(prompt string, choices []string, preselected int) string {
	var out strings.Builder
	out.WriteString(prompt + "\n")
	for i, choice := range choices {
		out.WriteString("  " + strconv.Itoa(i+1) + ". " + choice + "\n")
	}
	out.WriteString("Choose [" + strconv.Itoa(preselected+1) + "]: ")
	return out.String()
}

func parseChoiceIndex(answer string, count, preselected int) (int, bool) {
	if answer == "" {
		return preselected, count > 0
	}
	for i := 0; i < len(answer); i++ {
		if answer[i] < '0' || answer[i] > '9' {
			return 0, false
		}
	}
	picked, err := strconv.ParseUint(answer, 10, 64)
	if err != nil || picked == 0 || picked > uint64(count) {
		return 0, false
	}
	return int(picked - 1), true
}

func askChoiceWith(prompt string, choices []string, reader *bufio.Reader, writer io.Writer) (int, bool) {
	return askChoiceUsing(prompt, choices, 0, func(full string) (string, bool) {
		return askLineWith(full, reader, writer)
	})
}

func askChoiceTimeout(prompt string, choices []string, timeout time.Duration) (int, bool) {
	return askChoiceUsing(prompt, choices, 0, func(full string) (string, bool) {
		return askLineTimeout(full, timeout)
	})
}

func askChoiceUsing(prompt string, choices []string, preselected int, ask func(string) (string, bool)) (int, bool) {
	if len(choices) == 0 {
		return 0, false
	}
	if preselected < 0 || preselected >= len(choices) {
		preselected = 0
	}
	full := formatChoicePrompt(prompt, choices, preselected)
	for {
		line, ok := ask(full)
		if !ok {
			return 0, false
		}
		if picked, ok := parseChoiceIndex(strings.TrimSpace(line), len(choices), preselected); ok {
			return picked, true
		}
	}
}

func askChoice(prompt string, choices []string) (int, bool) {
	return askChoiceTimeout(prompt, choices, defaultPromptTimeout)
}

func parseConfirmAnswer(line string, answered bool, defaultYes bool) bool {
	if !answered {
		return false
	}
	answer := strings.TrimSpace(line)
	if answer == "" {
		return defaultYes
	}
	return strings.EqualFold(answer, "y") || strings.EqualFold(answer, "yes")
}

func confirmPrompt(prompt string, defaultYes bool) string {
	if defaultYes {
		return prompt + " [Y/n]: "
	}
	return prompt + " [y/N]: "
}

func askConfirmWith(prompt string, defaultYes bool, reader *bufio.Reader, writer io.Writer) bool {
	line, ok := askLineWith(confirmPrompt(prompt, defaultYes), reader, writer)
	return parseConfirmAnswer(line, ok, defaultYes)
}

func askConfirmTimeout(prompt string, defaultYes bool, timeout time.Duration) bool {
	line, ok := askLineTimeout(confirmPrompt(prompt, defaultYes), timeout)
	return parseConfirmAnswer(line, ok, defaultYes)
}

func askYesNo(question string, timeout time.Duration, defaultYes bool) bool {
	line, ok := askLineTimeout(question, timeout)
	return parseConfirmAnswer(line, ok, defaultYes)
}

func askConfirm(prompt string, defaultYes bool) bool {
	return askConfirmTimeout(prompt, defaultYes, defaultPromptTimeout)
}

func lineDiff(before, after string) []string {
	split := func(text string) []string {
		return strings.Split(strings.TrimSuffix(text, "\n"), "\n")
	}
	var a []string
	if before != "" {
		a = split(before)
	}
	b := split(after)
	cols := len(b) + 1
	common := make([]int, (len(a)+1)*cols)
	for i := len(a) - 1; i >= 0; i-- {
		for j := len(b) - 1; j >= 0; j-- {
			if a[i] == b[j] {
				common[i*cols+j] = common[(i+1)*cols+j+1] + 1
			} else {
				common[i*cols+j] = max(common[(i+1)*cols+j], common[i*cols+j+1])
			}
		}
	}
	var lines []string
	i, j := 0, 0
	for i < len(a) || j < len(b) {
		switch {
		case i < len(a) && j < len(b) && a[i] == b[j]:
			lines = append(lines, " "+a[i])
			i, j = i+1, j+1
		case j < len(b) && (i == len(a) || common[i*cols+j+1] >= common[(i+1)*cols+j]):
			lines = append(lines, "+"+b[j])
			j++
		default:
			lines = append(lines, "-"+a[i])
			i++
		}
	}
	return lines
}
