package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/imports/wasi_snapshot_preview1"
	"github.com/tetratelabs/wazero/sys"
)

const (
	timeLimit   = 2 * time.Second
	memoryPages = 1024            // 1024 pages × 64 KiB = 64 MB
	outputLimit = 4 * 1024 * 1024 // 4 MB
)

// cappedBuffer refuses to grow past max bytes. buf is a named field, not embedded,
// so no promoted method (such as WriteString) can skip the limit.
type cappedBuffer struct {
	buf      bytes.Buffer
	max      int
	overflow bool
}

var _ io.Writer = (*cappedBuffer)(nil) // compile error if it stops being a Writer

func (c *cappedBuffer) Write(p []byte) (int, error) {
	if c.buf.Len()+len(p) > c.max {
		c.overflow = true
		return 0, errors.New("output limit reached")
	}
	return c.buf.Write(p)
}

func (c *cappedBuffer) Bytes() []byte  { return c.buf.Bytes() }
func (c *cappedBuffer) String() string { return c.buf.String() }

// Result is what one run produced.
type Result struct {
	Outcome  string // ok, timeout, memory, output_too_large, bad_json, exit_code_N
	Stdout   []byte
	Stderr   string
	Duration time.Duration
}

// Runner holds one wazero runtime, shared by every run.
type Runner struct {
	runtime wazero.Runtime // lowercase: private to this package
}

// NewRunner sets the limits once. Create one Runner for the whole service.
func NewRunner(ctx context.Context) *Runner {
	rt := wazero.NewRuntimeWithConfig(ctx, wazero.NewRuntimeConfig().
		WithCloseOnContextDone(true).
		WithMemoryLimitPages(memoryPages))
	wasi_snapshot_preview1.MustInstantiate(ctx, rt)
	return &Runner{runtime: rt}
}

// Compile checks and compiles a .wasm file once. Reuse the result for many runs.
func (r *Runner) Compile(ctx context.Context, wasm []byte) (wazero.CompiledModule, error) {
	return r.runtime.CompileModule(ctx, wasm)
}

// Close frees the runtime and everything compiled with it.
func (r *Runner) Close(ctx context.Context) error {
	return r.runtime.Close(ctx)
}

// Run gives the request to a fresh sandbox and reports what happened.
func (r *Runner) Run(ctx context.Context, compiled wazero.CompiledModule, request []byte) Result {
	runCtx, cancel := context.WithTimeout(ctx, timeLimit)
	defer cancel()

	stdout := &cappedBuffer{max: outputLimit}
	stderr := &cappedBuffer{max: outputLimit}
	config := wazero.NewModuleConfig().
		WithName(""). // no name, so the same module can run many times at once
		WithStdin(bytes.NewReader(request)).
		WithStdout(stdout).
		WithStderr(stderr).
		WithRandSource(rand.Reader).
		WithSysWalltime().
		WithSysNanotime().
		WithSysNanosleep()

	start := time.Now()
	mod, err := r.runtime.InstantiateModule(runCtx, compiled, config)
	duration := time.Since(start)
	if mod != nil {
		mod.Close(ctx)
	}

	return Result{
		Outcome:  outcomeOf(err, stdout, stderr),
		Stdout:   stdout.Bytes(),
		Stderr:   stderr.String(),
		Duration: duration,
	}
}

// outcomeOf names why a run ended. Order matters: each case is checked top to bottom.
func outcomeOf(err error, stdout, stderr *cappedBuffer) string {
	if stdout.overflow || stderr.overflow {
		return "output_too_large"
	}

	var code uint32 // 0 unless the guest exited with an error code
	if err != nil {
		var exit *sys.ExitError
		if !errors.As(err, &exit) {
			return "error: " + err.Error() // not an exit at all: something else broke
		}
		code = exit.ExitCode()
	}

	switch { // no value after switch: each case is a true/false condition
	case code == sys.ExitCodeDeadlineExceeded:
		return "timeout"
	case code == 2 && strings.Contains(stderr.String(), "out of memory"):
		return "memory" // Go guests exit with 2 and print this when memory runs out
	case code != 0:
		return fmt.Sprintf("exit_code_%d", code)
	case !json.Valid(stdout.Bytes()):
		return "bad_json" // exited normally, but broke the contract
	default:
		return "ok"
	}
}
