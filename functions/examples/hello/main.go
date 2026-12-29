package main

import (
	"encoding/json"
	"io"
	"os"
)

type Request struct {
	Method  string              `json:"method"`
	Path    string              `json:"path"`
	Query   map[string]string   `json:"query"`
	Headers map[string][]string `json:"headers"`
	Body    string              `json:"body"`
}

type Response struct {
	Status  int                 `json:"status"`
	Headers map[string][]string `json:"headers"`
	Body    string              `json:"body"`
}

func main() {
	input, err := io.ReadAll(os.Stdin) // functions can return two values
	if err != nil {                    // Go has no exceptions: you check errors yourself
		os.Exit(1) // a non-zero exit tells the runner "this failed"
	}

	var req Request                                     // an empty Request, ready to be filled
	if err := json.Unmarshal(input, &req); err != nil { // &req: "write into req itself"
		os.Exit(1)
	}

	name := req.Query["name"] // := declares a variable and works out its type
	if name == "" {
		name = "world"
	}

	res := Response{
		Status:  200,
		Headers: map[string][]string{"content-type": {"text/plain"}},
		Body:    "Hello, " + name,
	}
	output, _ := json.Marshal(res) // _ throws away a value we don't need
	os.Stdout.Write(output)
}
