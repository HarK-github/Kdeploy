package main

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"regexp"
	"strings"
)

const bodyLimit = 1 << 20 // 1 MB

// Only these characters are allowed, so "..", "/" and ".wasm" can never reach the file path.
var (
	slugPattern = regexp.MustCompile(`^[a-z0-9-]{1,63}$`)
	namePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
)

// What the guest reads on stdin.
type guestRequest struct {
	Method  string              `json:"method"`
	Path    string              `json:"path"`
	Query   map[string]string   `json:"query"`
	Headers map[string][]string `json:"headers"`
	Body    string              `json:"body"`
}

// What the guest writes on stdout.
type guestResponse struct {
	Status  int                 `json:"status"`
	Headers map[string][]string `json:"headers"`
	Body    string              `json:"body"`
}

const maxRuns = 4 // runs at once; each can use 64 MB, and the server has 512 MB

type Server struct {
	runner *Runner
	cache  *Cache
	slots  chan struct{}
}

func NewServer(runner *Runner, store *Store) *Server {
	return &Server{runner: runner, cache: NewCache(runner, store), slots: make(chan struct{}, maxRuns)}
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	slug := strings.Split(r.Host, ".")[0]           // "demo.localhost:8002" -> "demo"
	name := strings.TrimPrefix(r.URL.Path, "/api/") // "/api/hello" -> "hello"
	if !slugPattern.MatchString(slug) || !namePattern.MatchString(name) {
		http.Error(w, "bad function name", http.StatusBadRequest)
		return
	}

	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, bodyLimit))
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		http.Error(w, "body too large", http.StatusRequestEntityTooLarge)
		return
	} else if err != nil {
		http.Error(w, "can't read body", http.StatusBadRequest)
		return
	}

	select { // a buffered channel as a counter: at most maxRuns requests get past here at once
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	default:
		w.Header().Set("Retry-After", "1")
		http.Error(w, "busy, try again", http.StatusServiceUnavailable)
		return
	}

	compiled, err := s.cache.Get(r.Context(), slug, name) // the cache owns the module: don't Close it here
	if errors.Is(err, errNotFound) {
		http.Error(w, "function not found", http.StatusNotFound)
		return
	} else if err != nil {
		log.Printf("%s/%s load: %v", slug, name, err)
		http.Error(w, "can't load function", http.StatusBadGateway)
		return
	}

	query := map[string]string{}
	for key := range r.URL.Query() {
		query[key] = r.URL.Query().Get(key) // first value only
	}
	request, _ := json.Marshal(guestRequest{r.Method, r.URL.Path, query, r.Header, string(body)})

	result := s.runner.Run(r.Context(), compiled, request)
	var res guestResponse
	if result.Outcome == "ok" && json.Unmarshal(result.Stdout, &res) != nil {
		result.Outcome = "bad_response"
	}
	if result.Outcome == "ok" && (res.Status < 100 || res.Status > 599) {
		result.Outcome = "bad_status"
	}
	log.Printf("%s/%s %s in %v", slug, name, result.Outcome, result.Duration)
	if result.Outcome != "ok" {
		log.Printf("%s/%s stderr: %s", slug, name, result.Stderr) // for the owner, never for visitors
		http.Error(w, "function failed", http.StatusBadGateway)
		return
	}

	for key, values := range res.Headers {
		for _, v := range values {
			w.Header().Add(key, v)
		}
	}
	w.WriteHeader(res.Status)
	io.WriteString(w, res.Body)
}
