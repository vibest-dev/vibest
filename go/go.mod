module github.com/vibest-dev/vibest/go

go 1.27

require (
	github.com/spf13/cobra v1.10.2
	github.com/vibest-dev/vibest/skills v0.0.0
	rsc.io/qr v0.2.0
)

require (
	github.com/inconshreveable/mousetrap v1.1.0 // indirect
	github.com/spf13/pflag v1.0.9 // indirect
)

replace github.com/vibest-dev/vibest/skills => ../skills
