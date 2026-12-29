// Outputs more than the runner's output limit.
package main

import (
	"bytes"

	"github.com/extism/go-pdk"
)

//go:wasmexport handle
func handle() int32 {
	pdk.Output(bytes.Repeat([]byte("spam"), 2<<20)) // 8 MB > 4 MB limit
	return 0
}

func main() {}
