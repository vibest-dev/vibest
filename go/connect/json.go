package connect

import (
	"bytes"
	"encoding/json"

	"github.com/vibest-dev/vibest/go/sock"
)

type reqHead struct {
	method  string
	path    string
	headers [][2]string
}

func decodeReqHead(payload []byte) (reqHead, bool) {
	if !sock.ValidJSONText(payload, 66) {
		return reqHead{}, false
	}
	dec := json.NewDecoder(bytes.NewReader(payload))
	if token, err := dec.Token(); err != nil || token != json.Delim('{') {
		return reqHead{}, false
	}
	var head reqHead
	var method, path *string
	for dec.More() {
		name, err := dec.Token()
		if err != nil {
			return reqHead{}, false
		}
		switch name {
		case "method", "path":
			var value *string
			if dec.Decode(&value) != nil || value == nil {
				return reqHead{}, false
			}
			if name == "method" {
				method = value
			} else {
				path = value
			}
		case "headers":
			var pairs [][]*string
			if dec.Decode(&pairs) != nil || pairs == nil {
				return reqHead{}, false
			}
			head.headers = make([][2]string, len(pairs))
			for i, pair := range pairs {
				if len(pair) != 2 || pair[0] == nil || pair[1] == nil {
					return reqHead{}, false
				}
				head.headers[i] = [2]string{*pair[0], *pair[1]}
			}
		default:
			var extra json.RawMessage
			if dec.Decode(&extra) != nil {
				return reqHead{}, false
			}
		}
	}
	if method == nil || path == nil || head.headers == nil {
		return reqHead{}, false
	}
	head.method, head.path = *method, *path
	return head, true
}

func encodeResHead(status int, headers [][2]string) []byte {
	if headers == nil {
		headers = [][2]string{}
	}
	return []byte(sock.JSON(sock.NewObject().Set("status", status).Set("headers", headers)))
}
