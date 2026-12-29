package cli

import (
	"strconv"
	"strings"

	"github.com/vibest-dev/vibest/go/api"
)

func deviceCommand() *Command {
	return &Command{
		Name:      "device",
		About:     "Computers, phones and tablets that may connect to this one",
		LongAbout: "Computers, phones and tablets that came in by a code of vibest environment invite. Only the user may list or remove them",
		Subcommands: []*Command{
			{
				Name:    "ls",
				About:   "Each device, and whether it is connected now",
				Run:     deviceLs,
				Returns: []string{"device.list"},
			},
			{
				Name:    "remove",
				About:   "Stop a device from connecting to this one, and close its connection at once. It comes back only with a new code",
				Aliases: []string{"rm"},
				Args: []*Arg{
					{ID: "deviceId", ValueName: "device", Help: "The device's name or ID from vibest device ls", Required: true},
				},
				Run:     deviceRemove,
				Returns: []string{"device.remove"},
			},
		},
	}
}

func deviceLs(m *Matches) int {
	return executeAnswer(m, "GET", api.EndpointDeviceList.Path, nil)
}

func deviceRemove(m *Matches) int {
	id, _ := m.Value("deviceId")
	if !uuidForm.MatchString(id) {
		data, err := answerOn(m, "GET", api.EndpointDeviceList.Path, nil)
		_, page, err := answerAs[api.DeviceListResponse](data, err)
		if err != nil {
			return exitWith(err)
		}
		if id, err = deviceNamed(id, page.Data); err != nil {
			return exitWith(err)
		}
	}
	return executeAnswer(m, "DELETE", strings.Replace(api.EndpointDeviceRemove.Path, "{deviceId}", id, 1), nil)
}

func deviceNamed(name string, devices []api.Device) (string, error) {
	var found []string
	for _, each := range devices {
		if strings.EqualFold(each.Name, name) {
			found = append(found, each.DeviceId)
		}
	}
	switch len(found) {
	case 0:
		return "", bridgeError(guidance("DeviceNotFound", "unknown device "+strconv.Quote(name), "Run `vibest device ls` and use a listed name or ID.", "user"))
	case 1:
		return found[0], nil
	}
	return "", bridgeError(guidance("AmbiguousDevice", strconv.Itoa(len(found))+" devices are named "+name+":\n  "+strings.Join(found, "\n  "), "Use the ID of the one you mean.", "user"))
}
