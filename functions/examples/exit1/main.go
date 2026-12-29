// Fails with non-zero return and an error message, like a crashing handler.
package main

import "github.com/extism/go-pdk"

//go:wasmexport handle
func handle() int32 {
	pdk.SetErrorString("something went wrong")
	return 1
}

func main() {}
