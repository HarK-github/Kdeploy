package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// fakeMinio serves a folder like MinIO does, with an ETag per file, so 304 answers work.
func fakeMinio(t *testing.T, dir string) *httptest.Server {
	files := http.FileServer(http.Dir(dir))
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if data, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(r.URL.Path))); err == nil {
			w.Header().Set("ETag", fmt.Sprintf(`"%x"`, sha256.Sum256(data)))
		}
		files.ServeHTTP(w, r)
	}))
	t.Cleanup(server.Close)
	return server
}

// deploy writes a guest to <dir>/<slug>/api/<name>.wasm, like the builder uploading it.
func deploy(t *testing.T, dir, slug, name string, wasm []byte) {
	folder := filepath.Join(dir, slug, "api")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder, name+".wasm"), wasm, 0o644); err != nil {
		t.Fatal(err)
	}
}

func visit(server *Server, url string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder() // records what the handler writes, no real network
	server.ServeHTTP(rec, httptest.NewRequest("GET", url, nil))
	return rec
}

func TestServer(t *testing.T) {
	ctx := context.Background()
	runner := NewRunner(ctx)
	defer runner.Close(ctx)

	dir := t.TempDir()
	deploy(t, dir, "demo", "hello", buildGuest(t, "hello"))
	server := NewServer(runner, &Store{baseURL: fakeMinio(t, dir).URL})

	tests := []struct {
		name, url, body string
		wantStatus      int
		wantBody        string
	}{
		{"works", "http://demo.localhost/api/hello?name=Ayu", "", 200, "Hello, Ayu"},
		{"missing", "http://demo.localhost/api/nope", "", 404, ""},
		{"other slug", "http://other.localhost/api/hello", "", 404, ""},
		{"dot dot", "http://demo.localhost/api/..%2Fhello", "", 400, ""},
		{"bad slug", "http://DEMO.localhost/api/hello", "", 400, ""},
		{"too big", "http://demo.localhost/api/hello", strings.Repeat("x", 2<<20), 413, ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest("POST", tc.url, strings.NewReader(tc.body))
			rec := httptest.NewRecorder()
			server.ServeHTTP(rec, req)
			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body: %s)", rec.Code, tc.wantStatus, rec.Body)
			}
			if tc.wantBody != "" && rec.Body.String() != tc.wantBody {
				t.Errorf("body = %q, want %q", rec.Body, tc.wantBody)
			}
		})
	}
}

func TestCache(t *testing.T) {
	ctx := context.Background()
	runner := NewRunner(ctx)
	defer runner.Close(ctx)

	dir := t.TempDir()
	deploy(t, dir, "demo", "hello", buildGuest(t, "hello"))
	server := NewServer(runner, &Store{baseURL: fakeMinio(t, dir).URL})

	t.Run("20 requests at once compile once", func(t *testing.T) {
		var wg sync.WaitGroup
		for i := 0; i < 20; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				if _, err := server.cache.Get(ctx, "demo", "hello"); err != nil {
					t.Errorf("get: %v", err)
				}
			}()
		}
		wg.Wait()
		if n := server.cache.compiles.Load(); n != 1 {
			t.Fatalf("compiled %d times, want 1", n)
		}
	})

	t.Run("redeploy is live on the next request", func(t *testing.T) {
		if rec := visit(server, "http://demo.localhost/api/hello"); rec.Code != 200 {
			t.Fatalf("before redeploy: status %d", rec.Code)
		}
		deploy(t, dir, "demo", "hello", buildGuest(t, "exit1")) // new code under the same name
		if rec := visit(server, "http://demo.localhost/api/hello"); rec.Code != 502 {
			t.Fatalf("after redeploy: status %d, want 502 from the new exit1 code", rec.Code)
		}
		if n := server.cache.compiles.Load(); n != 2 {
			t.Errorf("compiled %d times, want 2", n)
		}
	})

	t.Run("busy server answers 503", func(t *testing.T) {
		for i := 0; i < maxRuns; i++ {
			server.slots <- struct{}{} // pretend 4 runs are going on
		}
		rec := visit(server, "http://demo.localhost/api/hello")
		for i := 0; i < maxRuns; i++ {
			<-server.slots
		}
		if rec.Code != 503 || rec.Header().Get("Retry-After") == "" {
			t.Fatalf("status %d, Retry-After %q; want 503 with Retry-After", rec.Code, rec.Header().Get("Retry-After"))
		}
	})
}
