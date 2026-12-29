// Fills 300 MB and returns. It's done before the time limit, so only the memory limit can stop it.
package main

var keep [][]byte

//go:wasmexport handle
func handle() int32 {
	for i := 0; i < 300; i++ {
		block := make([]byte, 1<<20)
		for j := 0; j < len(block); j += 4096 {
			block[j] = 1
		}
		keep = append(keep, block)
	}
	return 0
}

func main() {}
