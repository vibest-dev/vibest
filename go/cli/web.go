package cli

import (
	"github.com/vibest-dev/vibest/go/api"
)

func webCommand() *Command {
	return &Command{
		Name:      "web",
		About:     "Open vibest's web UI in the browser",
		LongAbout: "Open vibest's web UI, where every project is listed, in the default browser and print its link: a one-time link, valid for 60 seconds, that signs a browser on this machine in (the web.open operation). --no-open only prints the link",
		Args: []*Arg{
			{ID: "no-open", Long: "no-open", Help: "Only print the link; do not open a browser", Action: SetTrue},
		},
		Run:    webOpen,
		Prints: "plain text: the link, one line",
	}
}

func webOpen(m *Matches) int {
	return runVibest(m, func(client *api.Client, _ api.PingResult) (int, error) {
		_, opened, err := answerAs[api.WebOpenResponse](client.Answer("POST", api.EndpointWebOpen.Path, nil, api.WebOpenRequest{Next: "/"}))
		if err != nil {
			return 1, err
		}
		WriteStdoutLine(opened.Url)
		if !m.Flag("no-open") {
			openInBrowser(opened.Url)
		}
		return 0, nil
	})
}
