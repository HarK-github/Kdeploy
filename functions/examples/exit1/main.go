// Fails with exit code 1 and an error message, like a crashing handler.
package main

import (
	"fmt"
	"os"
)

func main() {
	fmt.Fprintln(os.Stderr, "something went wrong")
	os.Exit(1)
}
