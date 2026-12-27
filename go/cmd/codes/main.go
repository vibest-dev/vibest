package main

import (
	"fmt"
	"os"
	"strings"

	"rsc.io/qr"
)

const (
	margin = 2
	black  = 16
	white  = 231
)

var links = map[string]string{
	"1": "vibest://connect?link=" + strings.Repeat("0123456789abcdef", 4) + "." + strings.Repeat("fedcba9876543210", 2) + ".https%3A%2F%2Fuse1-1.relay.n0.iroh.link.%2F",
	"2": "vibest://connect?link=" + strings.Repeat("7a3c91e05bd8f264", 4) + "." + strings.Repeat("c4d19e6b0f7352a8", 2) + ".https%3A%2F%2Feuc1-1.relay.n0.iroh.link.%2F",
}

func main() {
	link := links[os.Args[2]]
	if os.Args[1] == "link" {
		fmt.Println(link)
		return
	}
	code, err := qr.Encode(link, qr.L)
	if err != nil {
		panic(err)
	}
	color := func(x, y int) int {
		if code.Black(x, y) {
			return black
		}
		return white
	}
	var out strings.Builder
	for y := -margin; y < code.Size+margin; y += 2 {
		for x := -margin; x < code.Size+margin; x++ {
			top, bottom := color(x, y), color(x, y+1)
			switch os.Args[1] {
			case "blocks":
				glyph := map[[2]int]string{{black, black}: "█", {black, white}: "▀", {white, black}: "▄", {white, white}: " "}[[2]int{top, bottom}]
				fmt.Fprintf(&out, "\x1b[38;5;%d;48;5;%dm%s", black, white, glyph)
			case "upper":
				fmt.Fprintf(&out, "\x1b[38;5;%d;48;5;%dm▀", top, bottom)
			case "lower":
				glyph := "▄"
				if top == bottom {
					glyph = " "
				}
				fmt.Fprintf(&out, "\x1b[38;5;%d;48;5;%dm%s", bottom, top, glyph)
			}
		}
		out.WriteString("\x1b[0m\n")
	}
	fmt.Print(out.String())
}
