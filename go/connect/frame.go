package connect

import "encoding/binary"

var pipeMagic = []byte("VBHTTP01")

const (
	frameReqHead byte = 1
	frameReqData byte = 2
	frameReqEnd  byte = 3
	frameResHead byte = 4
	frameResData byte = 5
	frameResEnd  byte = 6
	frameRST     byte = 7
	framePing    byte = 8
	framePong    byte = 9
)

const headerBytes = 9

const compactThreshold = 65536

type frame struct {
	kind     byte
	streamID uint32
	payload  []byte
}

type magicStatus int

const (
	magicPending magicStatus = iota
	magicOK
	magicMismatch
)

func encodeFrame(kind byte, streamID uint32, payload []byte) []byte {
	out := make([]byte, headerBytes, headerBytes+len(payload))
	out[0] = kind
	binary.BigEndian.PutUint32(out[1:5], streamID)
	binary.BigEndian.PutUint32(out[5:9], uint32(len(payload)))
	return append(out, payload...)
}

type frameParser struct {
	buffer       []byte
	offset       int
	magicChecked bool
}

func (p *frameParser) push(chunk []byte) (magicStatus, []frame) {
	p.buffer = append(p.buffer, chunk...)
	if !p.magicChecked {
		unread := p.buffer[p.offset:]
		checkLen := min(len(unread), len(pipeMagic))
		if string(unread[:checkLen]) != string(pipeMagic[:checkLen]) {
			return magicMismatch, nil
		}
		if len(unread) < len(pipeMagic) {
			return magicPending, nil
		}
		p.offset += len(pipeMagic)
		p.magicChecked = true
	}
	var frames []frame
	for {
		unread := p.buffer[p.offset:]
		if len(unread) < headerBytes {
			break
		}
		frameLen := headerBytes + int(binary.BigEndian.Uint32(unread[5:9]))
		if len(unread) < frameLen {
			break
		}
		frames = append(frames, frame{
			kind:     unread[0],
			streamID: binary.BigEndian.Uint32(unread[1:5]),
			payload:  append([]byte(nil), unread[headerBytes:frameLen]...),
		})
		p.offset += frameLen
	}
	p.compact()
	return magicOK, frames
}

func (p *frameParser) compact() {
	switch {
	case p.offset == len(p.buffer):
		p.offset = 0
		if cap(p.buffer) > compactThreshold {
			p.buffer = nil
		} else {
			p.buffer = p.buffer[:0]
		}
	case p.offset >= compactThreshold:
		p.buffer = append([]byte(nil), p.buffer[p.offset:]...)
		p.offset = 0
	}
}
