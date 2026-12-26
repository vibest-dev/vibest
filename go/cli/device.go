package cli

import (
	"errors"
	"os"
	"strings"

	"rsc.io/qr"

	"github.com/vibest-dev/vibest/go/api"
)

func portValue(text string) error {
	if number, err := integer(text); err != nil || number < 1 || number > 65535 {
		return errors.New("expected a port from 1 to 65535")
	}
	return nil
}

func deviceCommand() *Command {
	return &Command{
		Name:      "device",
		About:     "Phones that are signed in to this computer",
		LongAbout: "The phones that are signed in to vibestd on this computer. A phone reaches it through Tailscale, which must be installed and signed in on both; nothing is open to the internet. Only the user may add, list or remove them",
		Subcommands: []*Command{
			{
				Name:      "add",
				About:     "Show the code that signs in the Vibest app on a phone through Tailscale",
				LongAbout: "Has Tailscale serve Vibest to your own Tailscale network (tailscale serve, https) and prints a QR code and its link. Scan the code with the Vibest app, or with the phone's camera, which leads to the app. The code works once, within 5 minutes. A phone stays signed in until it is not used for 30 days or vibest device remove signs it out. Tailscale serves Vibest only while a phone is signed in and vibestd runs",
				Args: []*Arg{
					{ID: "https_port", Long: "https-port", Help: "The port Tailscale serves Vibest on (default 443, or the one used before). Another port ends the address before it: sign the phones in again", ValueName: "port", Validate: portValue},
				},
				Run:    deviceAdd,
				Prints: "plain text: the QR code when stdout is a terminal, then the link, one line",
			},
		},
	}
}

func deviceAdd(m *Matches) int {
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		var input api.ExperimentalDeviceAddRequest
		if text, ok := m.Value("https_port"); ok {
			port, err := integer(text)
			if err != nil {
				return 1, err
			}
			input.HttpsPort = &port
		}
		_, invite, err := answerAs[api.ExperimentalDeviceAddResponse](client.Answer("POST", api.EndpointExperimentalDeviceAdd.Path, nil, input))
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
		notice("Scan it with the Vibest app or the phone's camera. It works once, within 5 minutes; the phone needs Tailscale too")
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
