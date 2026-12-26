package cli

import (
	"strings"
	"testing"
)

func TestDeviceAddPrintsTheLinkOfTheAnswer(t *testing.T) {
	link := "vibest://connect?link=c"
	h := newHarness(t, false)
	server := spawnScriptedServer(t, h.sock, ok200(pingReply(true)), ok200(`{"url":"`+link+`","expiresAt":1}`))
	out := h.run(t, []string{"device", "add"})
	reqs := server.wait(t)
	if out.Code != 0 || out.Stdout != link+"\n" || !strings.Contains(out.Stderr, "works once") || len(reqs) != 2 || reqs[1].Method != "POST" || reqs[1].Route != "/api/experimental/device" || reqs[1].Body != "" {
		t.Fatalf("%+v %+v", out, reqs)
	}
}

func TestQRTextDrawsSquareRowsOfOneWidth(t *testing.T) {
	drawn, err := qrText("vibest://connect?link=0123456789abcdef0123456789abcdef")
	if err != nil {
		t.Fatal(err)
	}
	rows := strings.Split(strings.TrimSuffix(drawn, "\n"), "\n")
	for _, row := range rows {
		cells := strings.TrimSuffix(strings.TrimPrefix(row, "\x1b[38;5;16;48;5;231m"), "\x1b[0m")
		if width := len([]rune(cells)); width < len(rows)*2-1 || width > len(rows)*2 {
			t.Fatalf("a row is %d wide for %d rows", width, len(rows))
		}
	}
	if !strings.Contains(rows[1], "█▀▀▀▀▀█") {
		t.Errorf("no finder pattern in %q", rows[1])
	}
}
