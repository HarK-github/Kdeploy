// Returns normally with text that isn't JSON, breaking the contract.
package main

import "github.com/extism/go-pdk"

//go:wasmexport handle
func handle() int32 {
	pdk.OutputString("this is not json")
	return 0
}

func main() {}
