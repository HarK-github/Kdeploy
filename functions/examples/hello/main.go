package main

import (
	"encoding/json"

	"github.com/extism/go-pdk"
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

//go:wasmexport handle
func handle() int32 {
	var req Request
	if err := pdk.InputJSON(&req); err != nil {
		return 1
	}

	name := req.Query["name"]
	if name == "" {
		name = "world"
	}

	res := Response{
		Status:  200,
		Headers: map[string][]string{"content-type": {"text/plain"}},
		Body:    "Hello, " + name,
	}
	output, _ := json.Marshal(res)
	pdk.Output(output)
	return 0
}

func main() {}
