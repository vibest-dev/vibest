package cli

import (
	"os"
	"strings"

	"rsc.io/qr"

	"github.com/vibest-dev/vibest/go/api"
)

func deviceCommand() *Command {
	return &Command{
		Name:      "device",
		About:     "Phones that are signed in to this computer",
		LongAbout: "The phones that are signed in to vibestd on this computer. A phone reaches it from anywhere over an encrypted connection of its own: no port is open, and neither side needs an account or another program. Only the user may add, list or remove them",
		Subcommands: []*Command{
			{
				Name:      "add",
				About:     "Show the code that signs in the Vibest app on a phone",
				LongAbout: "Prints a QR code and its link. Scan the code with the Vibest app, or with the phone's camera, which opens the app. The code works once, within 5 minutes. A phone stays signed in until it is not used for 30 days or vibest device remove signs it out",
				Run:       deviceAdd,
				Prints:    "plain text: the QR code when stdout is a terminal, then the link, one line",
			},
		},
	}
}

func deviceAdd(m *Matches) int {
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		_, invite, err := answerAs[api.ExperimentalDeviceAddResponse](client.Answer("POST", api.EndpointExperimentalDeviceAdd.Path, nil, nil))
		if err != nil {
			return 1, err
		}
		if isTerminal(os.Stdout.Fd()) {
			drawn, err := qrText(invite.Url)
			if err != nil {
				return 1, err
			}
			WriteStdout(drawn)
		}
		WriteStdoutLine(invite.Url)
		notice("Scan it with the Vibest app or the phone's camera. It works once, within 5 minutes")
		return 0, nil
	})
}

const qrMargin = 2

func qrText(text string) (string, error) {
	code, err := qr.Encode(text, qr.L)
	if err != nil {
		return "", err
	}
	var out strings.Builder
	for y := -qrMargin; y < code.Size+qrMargin; y += 2 {
		out.WriteString("\x1b[38;5;16;48;5;231m")
		for x := -qrMargin; x < code.Size+qrMargin; x++ {
			switch top, bottom := code.Black(x, y), code.Black(x, y+1); {
			case top && bottom:
				out.WriteString("█")
			case top:
				out.WriteString("▀")
			case bottom:
				out.WriteString("▄")
			default:
				out.WriteString(" ")
			}
		}
		out.WriteString("\x1b[0m\n")
	}
	return out.String(), nil
}
