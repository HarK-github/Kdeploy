package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

// buildGuest compiles examples/<name> to .wasm in a temporary folder and returns it.
func buildGuest(t *testing.T, name string) []byte {
	t.Helper()                                      // if this fails, report the caller's line, not this one
	out := filepath.Join(t.TempDir(), name+".wasm") // folder deleted after the test
	cmd := exec.Command("go", "build", "-o", out, "./examples/"+name)
	cmd.Env = append(os.Environ(), "GOOS=wasip1", "GOARCH=wasm") // only for this command
	if msg, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("building %s: %v\n%s", name, err, msg)
	}
	wasm, err := os.ReadFile(out)
	if err != nil {
		t.Fatal(err)
	}
	return wasm
}

func TestOutcomes(t *testing.T) {
	ctx := context.Background()
	runner := NewRunner(ctx)
	defer runner.Close(ctx)

	// A table of cases: each row is one guest and the outcome it must produce.
	tests := []struct {
		guest string
		want  string
	}{
		{"hello", "ok"},
		{"loop", "timeout"},
		{"oom", "memory"},
		{"flood", "output_too_large"},
		{"exit1", "exit_code_1"},
		{"badjson", "bad_json"},
	}

	for _, tc := range tests {
		t.Run(tc.guest, func(t *testing.T) { // a named subtest for each row
			compiled, err := runner.Compile(ctx, buildGuest(t, tc.guest))
			if err != nil {
				t.Fatalf("compile: %v", err)
			}
			result := runner.Run(ctx, compiled, []byte(`{"query":{"name":"test"}}`))
			if result.Outcome != tc.want {
				t.Fatalf("outcome = %q, want %q (stderr: %s)", result.Outcome, tc.want, result.Stderr)
			}
			if tc.want == "timeout" && result.Duration > timeLimit+200*time.Millisecond {
				t.Errorf("took %v to stop, want under %v", result.Duration, timeLimit+200*time.Millisecond)
			}
			t.Logf("%s: %s in %v", tc.guest, result.Outcome, result.Duration)
		})
	}
}

func TestManyAtOnce(t *testing.T) {
	ctx := context.Background()
	runner := NewRunner(ctx)
	defer runner.Close(ctx)

	compiled, err := runner.Compile(ctx, buildGuest(t, "hello")) // compile ONCE
	if err != nil {
		t.Fatal(err)
	}

	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1) // tell wg one more goroutine is coming
		go func() {
			defer wg.Done() // tell wg this one finished (use defer)
			result := runner.Run(ctx, compiled, []byte(`{"query":{"name":"test"}}`))
			if result.Outcome != "ok" {
				t.Errorf("run %d: outcome = %q (stderr: %s)", i, result.Outcome, result.Stderr) // report the failure safely (which t. method?)
			}
		}()
	}
	wg.Wait() // wait for all 20
}
