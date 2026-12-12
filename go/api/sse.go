package api

import (
	"bufio"
	"bytes"
	"errors"
	"io"
	"strconv"
	"unicode/utf8"

	"github.com/vibest-dev/vibest/go/sock"
)

const EffectStreamFailureEvent = "effect/http-api/stream/failure"

var byteOrderMark = []byte{0xEF, 0xBB, 0xBF}

type SseEvent struct {
	Event string
	Data  string
	ID    string
}

type SseStream struct {
	exchange *exchange
	reader   *bufio.Reader
	started  bool
	done     bool
}

func newSseStream(exchange *exchange) *SseStream {
	return &SseStream{exchange: exchange, reader: bufio.NewReader(exchange.response.Body)}
}

func (s *SseStream) Close() {
	s.done = true
	s.exchange.close()
}

func (s *SseStream) Next(out any) (bool, error) {
	data, err := s.NextData()
	if err != nil || data == nil {
		return err != nil, err
	}
	if err := decodeInto(data, out); err != nil {
		return true, decodeError("SSE event payload", data, err)
	}
	return true, nil
}

func (s *SseStream) NextData() ([]byte, error) {
	for {
		event, err := s.NextEvent()
		if err != nil || event == nil {
			return nil, err
		}
		if event.Event == EffectStreamFailureEvent {
			tagged, _ := parseSseFailureTagged(event.Data)
			return nil, &ApiError{Kind: ErrSseFailure, Event: event.Event, Data: event.Data, Tagged: tagged}
		}
		if event.Data != "" {
			return []byte(event.Data), nil
		}
	}
}

func (s *SseStream) NextEvent() (*SseEvent, error) {
	var event SseEvent
	var data bytes.Buffer
	for !s.done {
		line, err := s.readLine()
		if err != nil {
			s.Close()
			var apiErr *ApiError
			switch {
			case errors.Is(err, io.EOF):
				return nil, nil
			case errors.As(err, &apiErr):
				return nil, apiErr
			}
			return nil, transportError("error decoding response body", err)
		}
		if len(line) == 0 {
			if data.Len() == 0 {
				event = SseEvent{ID: event.ID}
				continue
			}
			event.Data = string(bytes.TrimSuffix(data.Bytes(), []byte("\n")))
			if event.Event == "" {
				event.Event = "message"
			}
			return &event, nil
		}
		if line[0] == ':' {
			continue
		}
		name, value, _ := bytes.Cut(line, []byte(":"))
		value = bytes.TrimPrefix(value, []byte(" "))
		switch string(name) {
		case "event":
			event.Event = string(value)
		case "data":
			data.Write(value)
			data.WriteByte('\n')
		case "id":
			if bytes.IndexByte(value, 0) < 0 {
				event.ID = string(value)
			}
		}
	}
	return nil, nil
}

func (s *SseStream) readLine() ([]byte, error) {
	var line []byte
	for {
		b, err := s.reader.ReadByte()
		if err != nil {
			return nil, err
		}
		switch b {
		case '\n':
			return s.checkLine(line)
		case '\r':
			next, err := s.reader.Peek(1)
			if err != nil {
				return nil, err
			}
			if next[0] == '\n' {
				_, _ = s.reader.ReadByte()
			}
			return s.checkLine(line)
		}
		line = append(line, b)
	}
}

func (s *SseStream) checkLine(line []byte) ([]byte, error) {
	if !s.started {
		s.started = true
		line = bytes.TrimPrefix(line, byteOrderMark)
	}
	if utf8.Valid(line) {
		return line, nil
	}
	valid := 0
	for valid < len(line) {
		r, size := utf8.DecodeRune(line[valid:])
		if r == utf8.RuneError && size == 1 {
			break
		}
		valid += size
	}
	return nil, &ApiError{Kind: ErrSseProtocol, Detail: "UTF8 error: invalid utf-8 sequence of 1 bytes from index " + strconv.Itoa(valid)}
}

func parseSseFailureTagged(data string) (*TaggedError, bool) {
	parsed, err := sock.ParseJSON([]byte(data))
	if err != nil {
		return nil, false
	}
	if object, ok := asObject(parsed); ok {
		return TaggedErrorFromObject(500, object)
	}
	causes, ok := parsed.([]any)
	if !ok {
		return nil, false
	}
	for _, cause := range causes {
		object, ok := asObject(cause)
		if !ok {
			continue
		}
		if tag, _ := stringField(object, "_tag"); tag != "Fail" {
			continue
		}
		value, _ := object.Get("error")
		if inner, ok := asObject(value); ok {
			if tagged, ok := TaggedErrorFromObject(500, inner); ok {
				return tagged, true
			}
		}
	}
	return nil, false
}
