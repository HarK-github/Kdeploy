// Exits normally but prints text that isn't JSON, breaking the contract.
package main

import "fmt"

func main() {
	fmt.Print("this is not json")
}
