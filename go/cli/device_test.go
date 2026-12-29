package cli

import (
	"strings"
	"testing"
)

const (
	phoneID    = "00000000-0000-4000-8000-000000000005"
	devicePage = `{"data":[{"deviceId":"` + otherEnvironmentID + `","name":"m1","connected":true,"createdAt":1},` +
		`{"deviceId":"` + phoneID + `","name":"iPhone","connected":false,"createdAt":1,"usedAt":1}],"cursor":{}}`
	alikePage = `{"data":[{"deviceId":"` + otherEnvironmentID + `","name":"iPhone","connected":true,"createdAt":1},` +
		`{"deviceId":"` + phoneID + `","name":"iPhone","connected":false,"createdAt":1,"usedAt":1}],"cursor":{}}`
)

func TestDeviceLsPrintsThePage(t *testing.T) {
	h := newHarness(t, false)
	out, req := h.mockOne(t, []string{"device", "ls"}, "200 OK", devicePage)
	if out.Code != 0 || out.Stdout != devicePage+"\n" || req.Method != "GET" || req.Route != "/api/device" {
		t.Fatalf("%+v %+v", out, req)
	}
}

func TestDeviceRemoveTakesANameInAnyCaseOrAnID(t *testing.T) {
	h := newHarness(t, false)
	removed := `{"deviceId":"` + phoneID + `","name":"iPhone"}`
	out, reqs := h.mockScript(t, []string{"device", "remove", "iphone"}, ok200(devicePage), ok200(removed))
	if out.Code != 0 || out.Stdout != removed+"\n" || len(reqs) != 2 || reqs[1].Method != "DELETE" || reqs[1].Route != "/api/device/"+phoneID {
		t.Errorf("by name: %+v %+v", out, reqs)
	}
	out, req := h.mockOne(t, []string{"device", "rm", phoneID}, "200 OK", removed)
	if out.Code != 0 || req.Method != "DELETE" || req.Route != "/api/device/"+phoneID {
		t.Errorf("by ID: %+v %+v", out, req)
	}
}

func TestDeviceRemoveSaysWhichNamesItCannotUse(t *testing.T) {
	h := newHarness(t, false)
	out, reqs := h.mockScript(t, []string{"device", "remove", "ipad"}, ok200(devicePage))
	if out.Code != 1 || len(reqs) != 1 || !strings.Contains(out.Stderr, "unknown device \"ipad\"") {
		t.Errorf("unknown: %+v %+v", out, reqs)
	}
	out, reqs = h.mockScript(t, []string{"device", "remove", "iPhone"}, ok200(alikePage))
	if out.Code != 1 || len(reqs) != 1 || !strings.Contains(out.Stderr, "2 devices are named iPhone:\n  "+otherEnvironmentID+"\n  "+phoneID) {
		t.Errorf("two of a name: %+v %+v", out, reqs)
	}
}
