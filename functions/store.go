package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
)

const wasmLimit = 20 << 20 // 20 MB

var errNotFound = errors.New("function not found")

// Store downloads .wasm files from MinIO. The bucket is public-read, so a plain GET works.
type Store struct {
	baseURL string // e.g. http://minio:9000/build-bucket/__outputs
}

// Load returns the file and its ETag (a fingerprint that changes when the file changes).
// If etag is the current one, storage answers 304 and Load returns no bytes: "you already have it".
func (s *Store) Load(ctx context.Context, slug, name, etag string) ([]byte, string, error) {
	url := fmt.Sprintf("%s/%s/api/%s.wasm", s.baseURL, slug, name) // safe: both were checked by the regexes
	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		return nil, "", err
	}
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotModified {
		return nil, etag, nil
	}
	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusForbidden {
		return nil, "", errNotFound // MinIO answers 403 for a missing file when listing is off
	}
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("storage answered %s", resp.Status)
	}

	wasm, err := io.ReadAll(io.LimitReader(resp.Body, wasmLimit+1)) // read one byte extra to spot "too big"
	if err != nil {
		return nil, "", err
	}
	if len(wasm) > wasmLimit {
		return nil, "", fmt.Errorf("file is over %d bytes", wasmLimit)
	}
	return wasm, resp.Header.Get("ETag"), nil
}
