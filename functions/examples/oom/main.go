// Keeps allocating 1 MB. The runner's memory limit must stop it.
package main

//go:wasmexport handle
func handle() int32 {
	var keep [][]byte
	for {
		keep = append(keep, make([]byte, 1<<20))
	}
}

func main() {}
