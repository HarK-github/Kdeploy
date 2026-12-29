// Answers like a JavaScript function that threw an error, see action/compile.js.
package main

import "github.com/extism/go-pdk"

//go:wasmexport handle
func handle() int32 {
	pdk.OutputString(`{"error":"my bug"}`)
	return 0
}

func main() {}
