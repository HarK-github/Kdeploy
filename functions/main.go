package main

import (
	"context"
	"log"
	"net/http"
	"os"
)

func main() {
	baseURL := os.Getenv("FUNCTIONS_STORE")
	if baseURL == "" {
		baseURL = "http://localhost:9000/build-bucket/__outputs"
	}

	ctx := context.Background()
	runner := NewRunner(ctx)
	defer runner.Close(ctx)

	log.Println("functions listening on :8002, loading from", baseURL)
	log.Fatal(http.ListenAndServe(":8002", NewServer(runner, &Store{baseURL: baseURL})))
}
