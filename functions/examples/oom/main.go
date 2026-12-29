// Keeps allocating 1 MB. The runner's memory limit must stop it.
package main

func main() {
	var keep [][]byte // kept so Go can't free the memory
	for {
		keep = append(keep, make([]byte, 1<<20))
	}
}
