# Learning log: Kdeploy Functions

What we built, what it means, and the questions that came up. Newest step at the bottom.

Each step has:
- **Goal:** what this step adds
- **Concepts:** the basics behind it
- **Doubts:** questions asked, with answers
- **Challenge:** a small exercise to try yourself
- **Docs:** where to read more

---

## Background (from planning chats)

- **WebAssembly (Wasm):** a compact program format that runs in a sandbox. It can only touch what the host program gives it.
- **WASI preview 1 (`wasip1`):** the standard way for Wasm programs to use stdin, stdout, a clock and random numbers. It has no network access.
- **wazero:** a Go library that runs Wasm inside a Go program. It's pure Go, so it needs no C libraries.
- **Host and guest:** the host is our Go service (the runner). The guest is the user's `.wasm` handler running inside it.
- **Our contract:** the host writes the request as JSON to the guest's stdin. The guest prints the response as JSON to stdout and exits.
- **Why not containers for each request:** a sandbox inside one process starts much faster and uses less memory.

### Doubts from planning

- **Who runs the function?** The functions service, a Go program on the server. wazero runs the `.wasm` inside it. The builder only compiles, and the browser only gets the response.
- **Does Render create new endpoints per function?** No. One catch-all route reads the slug from the `Host` header and the name from the path, then loads `__outputs/<slug>/api/<name>.wasm`.
- **Is it only for Go?** No. The runner is written in Go, but any language that compiles to `wasip1` and follows the stdin and stdout contract works, such as Rust, C or Zig.
- **Can a function fetch or post data?** It can receive POST bodies through stdin. Calling other websites needs a host function, `kdeploy.fetch`, planned for phase 3 with SSRF protection.

---

## Step 0: Set up Go and a branch

- **Goal:** install Go 1.24 or newer, and work on a separate branch.
- **Concepts:**
  - **Go module:** a folder with a `go.mod` file, which names the project and lists its dependencies, like `package.json`.
  - **Branch:** keeps this work separate from the KOdeploy changes on `browser-demo`.
- **Docs:** [Download Go](https://go.dev/dl/), [Getting started](https://go.dev/doc/tutorial/getting-started)

## Step 1: The first handler (guest)

- **Goal:** write `hello`, a handler that reads a request on stdin and prints a response on stdout. Run it as a normal program first, then compile it to `.wasm`.
- **Concepts:**
  - **`package main` and `func main()`:** every Go program starts in `main`.
  - **Structs and JSON tags:** `json:"method"` maps a Go field to a JSON key.
  - **`io.ReadAll(os.Stdin)`:** reads everything sent to the program.
  - **`json.Unmarshal` and `json.Marshal`:** turn JSON into a struct and back.
  - **Errors as values:** Go functions return `err` and you check it with `if err != nil`.
  - **`GOOS` and `GOARCH`:** tell the Go compiler which system to build for. `wasip1` and `wasm` produce a WebAssembly file.
- **Challenge:** if `name` is missing, return status 400 with the body `name is required`.
- **Docs:** [A Tour of Go](https://go.dev/tour/), [encoding/json](https://pkg.go.dev/encoding/json), [WASI support in Go](https://go.dev/blog/wasi)

### Doubts from step 1

- **Does the function have to be configured for each app?** No for the runner, yes for the handlers.
  - **Runner:** one generic program for all apps. It finds the file from the slug and path, and never knows what the app does, just like the proxy.
  - **Handlers:** each app writes its own, such as `api/cart` or `api/comments`. `hello` is only our test example.
  - **Per-app settings** (secrets, the `fetch` allowlist, `kdeploy.json`) are data the runner looks up by slug, not code changes.
- **The syntax is confusing. What does each part mean?** Five rules cover most of it:
  1. **The type comes after the name:** `Method string`.
  2. **A capital letter means public.** `encoding/json` only fills public fields, so `method` (lowercase) would stay empty.
  3. **`:=` creates a variable and works out its type; `=` changes an existing one.** Use `var x T` when there's no value yet.
  4. **Functions can return two values,** usually a result and an error. Check `if err != nil` after each call. `nil` is Go's `null`.
  5. **`&x` is the address of `x`.** Pass it when a function must fill in your variable, as `json.Unmarshal(input, &req)` does.
  - Also: `map[string][]string` reads left to right as "string keys, each with a list of strings" (`Record<string, string[]>`). A missing map key gives the zero value (`""`), not `undefined`. `_` skips a value you don't need, because Go won't compile unused variables. `if setup; condition {}` runs the setup first. Composite literals such as `Response{...}` need a comma after every line.

## Step 2: The runner (host) with wazero

- **Goal:** `functions/main.go` loads a `.wasm` file, gives it the request on stdin, and prints what it writes to stdout. No limits yet.
- **Concepts:**
  - **`go get module@version`:** adds a dependency to `go.mod`. `go.sum` stores checksums, like a lock file.
  - **Runtime:** wazero's engine. Create it once, and close it with `defer`.
  - **`wasi_snapshot_preview1.MustInstantiate`:** gives guests stdin, stdout, a clock and exit.
  - **`CompileModule`:** turns `.wasm` bytes into machine code once; reusable for many runs.
  - **`InstantiateModule`:** creates a sandbox and runs the guest's `main()`. It returns when the guest exits.
  - **`ModuleConfig`:** what the sandbox can see: `WithStdin`, `WithStdout`, `WithStderr`.
  - **`sys.ExitError`:** a guest exit code. Code 0 means it worked.
  - **`defer`:** runs when the function ends, like `finally`.
  - **`errors.As(err, &target)`:** checks an error's type, like `instanceof`.
  - **Stdout carries only the response;** messages go to stderr so they don't corrupt the JSON.
- **Challenge:** make `hello` call `os.Exit(3)` when `name` is missing, and check that the runner reports exit code 3. That case becomes a 502 later.
- **Docs:** [wazero](https://pkg.go.dev/github.com/tetratelabs/wazero), [Go by Example: defer](https://gobyexample.com/defer), [errors](https://gobyexample.com/errors), [command-line arguments](https://gobyexample.com/command-line-arguments)

### Doubts from step 2

- **Why is `var exit *sys.ExitError` a pointer? What is a pointer?**
  - **A pointer is an address** of a value in memory, not a copy. `*T` in a type means "pointer to T", `&x` gives the address of `x`, and `*p` reads the value `p` points to. An empty pointer is `nil`.
  - **Go copies values by default.** Use a pointer when a function must fill in or change your variable, or when a value is shared, as errors usually are. JavaScript objects already behave like this.
  - **wazero returns a `*sys.ExitError`,** and `errors.As` needs a variable of exactly that type to match. `exit` starts as `nil`, and `&exit` lets `errors.As` fill it in, the same idea as `json.Unmarshal(input, &req)`.
  - **Calling a method on a pointer follows it automatically:** `exit.ExitCode()`.
  - **`a && b` only runs `b` if `a` is true,** which stops `exit.ExitCode()` from running on a `nil` pointer and crashing.
  - Docs: [Tour of Go: pointers](https://go.dev/tour/moretypes/1), [Go by Example: pointers](https://gobyexample.com/pointers), [errors.As](https://pkg.go.dev/errors#As)
- **What does each function in `main.go` do?**
  - `os.Args` (command-line words), `len` (length), `fmt.Fprintln(os.Stderr, ...)` (print a line to stderr), `os.Exit(n)` (stop now; skips `defer`), `os.ReadFile` (file to bytes), `io.ReadAll(os.Stdin)` (read all of stdin).
  - `context.Background()` (empty context; step 3 adds a deadline), `wazero.NewRuntime` (the engine, one per program), `runtime.Close` (free it), `wasi_snapshot_preview1.MustInstantiate` (adds WASI so guests can use stdin, stdout, clock and exit; `Must` panics on error), `runtime.CompileModule` (validate and compile once).
  - `bytes.Buffer` (growable bytes in memory), `bytes.NewReader` (makes bytes readable as a stream), `wazero.NewModuleConfig().WithStdin().WithStdout().WithStderr()` (sandbox settings; each `With` returns a new config, so they chain).
  - `runtime.InstantiateModule` (creates the sandbox and runs the guest's `main()`; returns when it exits), `mod.Close` (free the sandbox).
  - `errors.As` and `exit.ExitCode()` (check the exit code), `stderr.String()` (buffer as text), `stdout.Bytes()` and `os.Stdout.Write` (print the response).
  - **Catch:** `os.Exit` skips deferred calls. Fine in this small program, but the real service must return errors instead of exiting.
- **Step 2 result:** `'{"query":{"name":"Harshit"}}' | go run . hello.wasm` printed `"body":"Hello, Harshit"` from inside the sandbox.
- **Why did `go run . hello.wasm` with no pipe end with `exit status 0xc000013a`?** `io.ReadAll(os.Stdin)` waited for keyboard input, and `0xc000013a` is Windows' code for "stopped with Ctrl+C". Always pipe the request in.
- **How does the setup work, and why does Go run the `.wasm`?**
  - **Two programs:** `hello` is the guest, built for WebAssembly (`GOOS=wasip1 GOARCH=wasm`). `main.go` is the host, built for Windows by `go run`.
  - **Windows can't run `.wasm` by itself.** It holds WebAssembly instructions, not processor instructions. A host must translate it and set the rules, like a browser or Node does for `.js`.
  - **Our host is in Go because wazero is a Go library.** A Rust host with Wasmtime could run the same file; the guest doesn't care.
  - **Why not run hello as a normal `.exe`?** A normal program can read files, secrets and the network. Handlers on Kdeploy are strangers' code, so the sandbox only lets them read the request and write a response.
- **How do the guest and host actually work together?** Through **imports**.
  - Inside the sandbox, `hello` can't reach anything real. The compiler turns `os.Stdin` and `os.Stdout` use into calls to host functions named by WASI: `fd_read` (fd 0 is stdin), `fd_write` (1 is stdout, 2 is stderr), `proc_exit`, `clock_time_get` and others.
  - `wasi_snapshot_preview1.MustInstantiate` makes wazero answer those calls. `WithStdin` and `WithStdout` decide where the answers come from and go.
  - Flow: `InstantiateModule` starts the guest → it calls `fd_read`, and wazero copies the request into its memory → it calls `fd_write`, and wazero appends to our buffer → it calls `proc_exit(0)` → `InstantiateModule` returns.
  - The host can refuse or count any call; the output cap in step 3 works this way. Without `MustInstantiate`, the imports are missing and wazero won't start the guest.
  - See the list: loop over `compiled.ImportedFunctions()` and print `f.Import()`. Docs: [WASI preview 1 functions](https://github.com/WebAssembly/WASI/blob/main/legacy/preview1/docs.md)
- **Imports challenge result:** `hello.wasm` imports 17 WASI functions. Most come from Go's runtime, not our code:
  - `fd_read`, `fd_write`: stdin and stdout (our code). `proc_exit`: the exit code.
  - `args_*`, `environ_*`: fill `os.Args` and `os.Getenv`. Empty unless the host passes them, which is how secrets stay hidden.
  - `clock_time_get`, `random_get`: fake by default in wazero; step 3 makes them real.
  - `sched_yield`, `poll_oneoff`: Go's scheduler, such as `time.Sleep`.
  - `fd_prestat_*`: "which folders can I use?" The answer is none, so no file access.
  - **Lesson:** importing a function doesn't grant access. The host decides each answer, and `wasip1` has no way to open network connections at all.
  - The PowerShell error `go:` not recognised came from pasting `go get`'s output line back in as a command. Harmless.

## Step 3: Limits

- **Goal:** a bad guest can't hang or crash the runner. Limits: 2 s time, 64 MB memory, 4 MB output each for stdout and stderr. Also switch on the real clock and real random numbers.
- **How each limit works:**
  - **Time:** `context.WithTimeout(ctx, 2*time.Second)` passed to `InstantiateModule`, plus `RuntimeConfig.WithCloseOnContextDone(true)`. wazero stops the guest and reports `sys.ExitCodeDeadlineExceeded`.
  - **Memory:** `WithMemoryLimitPages(1024)`. WebAssembly memory comes in 64 KiB pages. When the guest asks for more, the request is refused, and a Go guest exits with code 2 ("out of memory").
  - **Output:** a `cappedBuffer` whose `Write` refuses bytes past 4 MB and sets `overflow`.
  - **Real clock and random:** `WithSysWalltime`, `WithSysNanotime`, `WithSysNanosleep` and `WithRandSource(rand.Reader)`.
- **Test guests:** `loop` (endless loop), `oom` (keeps allocating 1 MB), `flood` (prints forever). Expected outcomes: `timeout`, `exit_code_2`, `output_too_large`, and the runner survives each one.
- **Concepts:**
  - `const` (fixed values), `<<` (bit shift: `4 << 20` is 4 MB).
  - **Embedding:** a struct field with only a type, such as `bytes.Buffer`, gives the struct all its methods, like `extends`.
  - **Methods:** `func (c *cappedBuffer) Write(...)`. `c` works like `this`, and `c.Buffer.Write` is like `super.write`.
  - **Interfaces:** wazero accepts anything with `Write(p []byte) (int, error)` (`io.Writer`), which is how our own buffer plugs in.
  - `switch` doesn't fall through, so no `break`. `fmt.Sprintf` and `Fprintf` build strings with `%d`, `%s` and `%v`.
  - `time.Now()` and `time.Since(start)` measure how long something took. Always `defer cancel()` after `context.WithTimeout`.
- **Challenges:** stop `flood` immediately by calling a `cancel` function from `Write`; return `memory` when stderr contains `out of memory`.
- **Docs:** [RuntimeConfig](https://pkg.go.dev/github.com/tetratelabs/wazero#RuntimeConfig), [ModuleConfig](https://pkg.go.dev/github.com/tetratelabs/wazero#ModuleConfig), [methods](https://gobyexample.com/methods), [struct embedding](https://gobyexample.com/struct-embedding), [interfaces](https://gobyexample.com/interfaces), [context](https://gobyexample.com/context), [switch](https://gobyexample.com/switch)

### Doubts from step 3

- **What does the `const ( ... )` block mean?** Three fixed values, grouped in brackets instead of writing `const` three times. `const` values can't change, so a mistake like `timeLimit = 5` won't compile.
  - `timeLimit = 2 * time.Second`: `time.Second` means one second, so this is 2 s. Go stores it as a duration, not a plain number. `500 * time.Millisecond` would be half a second.
  - `memoryPages = 1024`: WebAssembly counts memory in 64 KiB pages. 16 pages is 1 MB, so 1024 pages is 64 MB.
  - `outputLimit = 4 << 20`: `<<` multiplies by 2 that many times. `<< 10` is ×1,024 (KB) and `<< 20` is ×1,048,576 (MB), so this is 4 MB. `4 * 1024 * 1024` means the same and may be clearer.
  - Keeping limits at the top gives one place to change them, and names that explain the code.
- **Explain the functions using C++.**
  - `type cappedBuffer struct { bytes.Buffer; ... }` is like `struct CappedBuffer : public Buffer`. It's really composition, but Buffer's methods are promoted, so `c.Len()` works.
  - `func (c *cappedBuffer) Write(p []byte) (int, error)` is a member function. `c` is `this`, written before the name. A pointer receiver is needed to change fields, like a non-`const` member function.
  - `[]byte` is a slice: pointer plus length, roughly `std::span<uint8_t>`. `len(p)` is `p.size()`. `(int, error)` is like `std::pair<int, Error*>`, since Go has no exceptions.
  - `c.Buffer.Write(p)` is `Buffer::Write(p)`.
  - **Interfaces are implicit:** any type with `Write(p []byte) (int, error)` is an `io.Writer`. No `: public Writer` needed, which is why wazero accepts our buffer.
  - `errors.As(err, &exit)` is like `dynamic_cast<ExitError*>(err)`, but it also searches wrapped errors. `nil` is `nullptr`. `.` works on pointers, so there's no `->`.
  - `switch` never falls through, so no `break`. Return types and parameter types come after names.
  - `:=` is `auto`. `&cappedBuffer{...}` is like `new`, but garbage-collected, so no `delete`. `defer` is like a scope guard. `for {}` is `while (true) {}`.
  - Docs: [Go for C++ programmers](https://go.dev/wiki/GoForCPPProgrammers), [Effective Go: interfaces](https://go.dev/doc/effective_go#interfaces)
- **Could we use C++ for WebAssembly?** Yes, on either side.
  - **C++ guest:** compile with wasi-sdk (`clang++ --target=wasm32-wasip1 -O2 -fno-exceptions`). It follows the same stdin and stdout contract, so our Go runner runs it unchanged. Files are tens of KB and start fast because there's no runtime to boot, but memory is manual and JSON needs a library. Worth benchmarking against Go and TinyGo.
  - **C++ host:** possible with Wasmtime's C/C++ API or WAMR, but the runner is the security boundary. A memory bug there could let a guest escape. Go also gives an HTTP server, JSON, S3 and Redis more easily, and deploys as one file.
  - Docs: [wasi-sdk](https://github.com/WebAssembly/wasi-sdk)
- **How hard is a C++ version, for someone comfortable with C++?**
  - **C++ handlers:** easy. `main()` reads `std::cin`, writes `std::cout`, uses header-only `nlohmann/json`, and builds with one wasi-sdk command. Limits: exceptions often off, no threads, no network.
  - **C++ runner:** much more work, mostly outside the language. It needs Wasmtime's C/C++ libraries, cpp-httplib or Boost.Beast, nlohmann/json, aws-sdk-cpp, hiredis, and CMake with vcpkg, plus Docker or static linking to deploy. In-memory stdout capture may need extra work (UNVERIFIED). Upside: Wasmtime has fuel and epoch interruption. Downside: every guest buffer copy is a possible overflow. Estimate: 2 to 3 times the code, plus a day or more of build setup.
  - **Decision:** keep the runner in Go; write C++ handlers and benchmark them against Go and TinyGo. Maybe later, a small C++ command-line host to compare start times.
  - Docs: [Wasmtime C API](https://docs.wasmtime.dev/c-api/)
- **What are the three brackets in `func (c *cappedBuffer) Write(p []byte) (int, error) {`?**
  1. `(c *cappedBuffer)`: the **receiver**, which type the method belongs to. `c` is like `this` (C++ `CappedBuffer::`).
  2. `(p []byte)`: the **parameters**.
  3. `(int, error)`: the **return types**. Go puts them after the parameters; C++ puts them before the name. Brackets are only needed for more than one, so `func f() int` is fine.
  - Then `{` starts the body. Order: `func` → receiver → name → parameters → returns → `{`.
  - `(int, error)` must match `io.Writer`'s `Write(p []byte) (n int, err error)` exactly, or wazero won't accept the type.
- **Do we have to add `(int, error)` everywhere?** No. Each function declares only what it returns: nothing (`func main()`, no `void` keyword), one type without brackets (`outcomeOf(...) string`), or several in brackets (`(int, error)`). Add `error` only when a function can fail. `Write` has `(int, error)` because `io.Writer` requires it. Receivers only go on methods. When you call a function that returns `error`, check it with `if err != nil`.
- **Why is `Write` required when the type has other fields and functions?** Because `Write` is the only thing wazero calls. Guest prints → WASI `fd_write` → wazero calls `stdout.Write(p)` on whatever `WithStdout` got. It never reads `max`, `overflow`, `String()` or `Bytes()`; those are for our own code.
  - Our `Write` is a hook: the one place that sees every byte, so it's where the 4 MB cap goes. Without it, the embedded `bytes.Buffer`'s `Write` would accept unlimited bytes.
  - `io.Writer` has exactly one method, so that's all wazero needs. Like a C++ virtual `Write` in a base class, but Go matches it without `: public Writer`.
  - Anything with `Write` works: `os.Stdout`, a file, a network connection. Later we can swap in a writer that streams stderr to live logs.
- **What is duck typing?** "If it quacks like a duck, it's a duck": code cares what an object can do, not its declared type. wazero accepts `*cappedBuffer` only because it has `Write(p []byte) (int, error)`.
  - **Python:** checked while running, so mistakes crash late. **C++ templates:** checked at compile time, but each type gets its own copy. **Go interfaces:** checked at compile time and stored as a real type. Go calls this **structural typing**.
  - **C++ classes are nominal:** you must write `: public Writer`. Go never needs `implements`.
  - **Pointer receivers:** `func (c *cappedBuffer) Write` means only `*cappedBuffer` has `Write`, so pass `&cappedBuffer{...}`; a plain `cappedBuffer` value won't compile.
  - **Compile-time check:** `var _ io.Writer = (*cappedBuffer)(nil)` fails to compile if the type stops matching, like `static_assert`.
  - Docs: [Tour: interfaces](https://go.dev/tour/methods/9), [implicit interfaces](https://go.dev/tour/methods/10)
- **So are we putting a Writer object inside it?** No. Embedding (`bytes.Buffer` in the struct) stores a real value inside and uses memory. An interface (`io.Writer`) is only a rule that the type must have `Write`; it holds no data, like a C++ pure abstract class. `var _ io.Writer = (*cappedBuffer)(nil)` creates no object: it gives the compiler an empty pointer of that type to check, like `static_assert`. In short: embedding is what's **inside** a type, an interface is what it **can do**.
- **So is it like inheritance?** Partly. Go has no inheritance; it splits it into two tools:
  - **Interfaces** give "usable where a Base is expected" (polymorphism).
  - **Embedding** gives "reuse the parent's methods", but it doesn't make the type a Buffer: you can't pass `*cappedBuffer` where `*bytes.Buffer` is expected.
  - **No virtual methods:** promoted methods always run the embedded type's own code. So `stdout.WriteString(x)` would skip our cap; only `Write` is checked. It's safe today because wazero only calls `Write`.
  - **Safer design:** use a named field (`buf bytes.Buffer`) so methods aren't promoted, and add only `Write`, `String` and `Bytes`. This is composition over inheritance.
  - A type can satisfy many interfaces without declaring them; there's no class tree.
- **What are these concepts called?** Structural typing (implicit interface satisfaction; informally duck typing), polymorphism through interfaces, struct embedding, method promotion, no virtual dispatch (promotion isn't overriding), composition over inheritance, the decorator (wrapper) pattern for `cappedBuffer`, and a compile-time interface assertion for `var _ io.Writer = (*cappedBuffer)(nil)`.
- **Is it "method shadowing"?** Yes: by Go's spec, a method at a shallower selector depth (`c.Write`, depth 0) hides a deeper one (`c.Buffer.Write`, depth 1), and `c.Buffer.Write(p)` reaches the original, like `super`. But it is **not** the same as overriding. Shadowing only affects calls from outside; code inside `bytes.Buffer` still calls Buffer's own methods, so `c.WriteString(s)` skips our limit. Say "method shadowing through embedding, not overriding".
- **Where is our buffer injected, and when is `Write` called?** This is **dependency injection**.
  1. Create: `stdout := &cappedBuffer{max: outputLimit}`.
  2. Inject: `WithStdout(stdout)` checks it's an `io.Writer` and saves it in the config. Nothing is written yet.
  3. Use: inside `InstantiateModule`, wazero connects the guest's fd 1 to it. The guest's `fmt.Println` becomes `fd_write(1, ...)`, and wazero's `fd_write` calls `writer.Write(p)`, which runs our method.
  - An interface variable holds a pair (type, pointer). Go uses the type's method table (an *itab*, like a C++ vtable) to find our `Write`, so wazero can call a type that didn't exist when it was written.
  - See it: print `len(p)` at the start of `Write` while running `hello.wasm`.
- **Walkthrough of `Write` (from another explanation, checked):** `cappedBuffer.Write` is a guard that checks `c.Len()+len(p)` against `c.max`; `c.Buffer.Write(p)` does the storing.
  - Quiz: with `max: 20`, after `Write("Hello")`, the next `Write("World")` sees `c.Len()` = 5, so 5 + 5 = 10 fits.
  - Rejecting the whole write is allowed; storing part is also allowed if `Write` returns an error. For us, either way becomes a 502.
  - Don't copy a `bytes.Buffer` once used: copies can share memory. A pointer receiver avoids copying and lets `overflow` change the real buffer.
  - To try a test `main` that calls `Write` directly, put it in its own folder such as `examples/captest`, since a package can only have one `main`.

## Step 4: A reusable `Runner`, and tests

- **Goal:** move the runner into `functions/runner.go` as a `Runner` type (`NewRunner`, `Compile`, `Run`, `Close`) that returns a `Result`. `main.go` becomes a thin command-line wrapper. `runner_test.go` checks every outcome.
- **Fixes before this step:** a stray `go.mod` in the repo root (delete it; only `functions/go.mod` should exist); `main()` still used step 2 code, so the limits weren't applied; the imports loop ran before the `CompileModule` error check and would crash on a `nil` module.
- **Concepts:**
  - **One runtime for many runs:** `NewRunner` sets limits once; each `Run` gets a fresh sandbox. `WithName("")` lets one compiled module run many times at once.
  - **Outcomes:** `ok`, `timeout`, `memory` (exit code 2 and stderr contains "out of memory"), `output_too_large`, `bad_json` (exit 0 but `json.Valid` fails), `exit_code_N`.
  - **Composition:** `cappedBuffer` now has a named `buf` field plus `Bytes` and `String` methods, so no promoted method can bypass the cap.
  - **One package, many files:** files in the same folder with `package main` share everything without imports.
  - **Lowercase names are private** to the package, such as `runtime` in `Runner`.
  - **Tests:** `_test.go` files, `func TestXxx(t *testing.T)`, table-driven tests, `t.Run` subtests, closures, `t.Fatalf`, `t.Logf`, `t.Helper`, `t.TempDir`, `exec.Command`. Run with `go test -v`, or one case with `-run TestOutcomes/loop`.
  - `switch x := f(); { case x == 0: ... }` is a condition switch, like an `if / else if` chain.
- **Challenge:** `TestManyAtOnce`: 20 goroutines run `hello` on one shared `Runner`; all must return `ok`. Use `sync.WaitGroup`, and run with `go test -race`.
- **Docs:** [testing](https://pkg.go.dev/testing), [Go by Example: testing](https://gobyexample.com/testing-and-benchmarking), [goroutines](https://gobyexample.com/goroutines), [WaitGroups](https://gobyexample.com/waitgroups), [table-driven tests](https://go.dev/wiki/TableDrivenTests)
- **Step 4 code (given in this session):** `runner.go` has the constants, `cappedBuffer` (named `buf` field plus `Bytes` and `String`), `Result`, `Runner` with `NewRunner`, `Compile`, `Run` and `Close`, and `outcomeOf(err, stdout, stderr)`. `main.go` is a thin wrapper. `runner_test.go` has `buildGuest` (builds a guest into `t.TempDir()` with `GOOS=wasip1 GOARCH=wasm` set only for that command) and the table-driven `TestOutcomes`, which also checks that `loop` stops within 2.2 s. Run with `go test -v` from `functions`. If `GOOS` or `GOARCH` is still set in the terminal, clear it first. `-race` needs a C compiler on Windows.

### Doubts from step 4

- **Why didn't it run?** `main.go` still had the step 3 constants, `cappedBuffer` and `outcomeOf`, which are now in `runner.go`. One package can't define a name twice ("timeLimit redeclared in this block"). Fix: replace `main.go` with the thin wrapper. Also delete the stray `go.mod` in the repo root.
- **First results (one run, laptop, `go test -v` in a copy with the new `main.go`):** `hello` ok in 5.5 ms; `loop` timeout in 2.000 s; `oom` memory in 89 ms; `flood` output_too_large in 2.001 s; `exit1` exit_code_1 in 4.3 ms; `badjson` bad_json in 4.0 ms. All 6 pass. A first look, not a benchmark.
- **Reading Go build errors:** `.\runner.go:20:2: timeLimit redeclared in this block` is `file:line:column`, followed by where the other copy is. "cannot refer to unexported field buf" appeared because Go used the old `cappedBuffer` from `main.go` (which embeds `bytes.Buffer`), so `c.buf` reached `bytes.Buffer`'s own private field. Fix: `main.go` must contain only `func main()`.

## Phase 0 done
- `go test` passes (all 6 outcomes) with `main.go` reduced to `func main()`.
- Stray `go.mod` in the repo root (a copy of `functions/go.mod`) should be deleted: the real module lives in `functions/`.
- Next challenge: `TestManyAtOnce`: one compiled module, 20 goroutines running it at the same time. Concepts: goroutines (`go f()`), `sync.WaitGroup` (Add/Done/Wait), why `t.Errorf` is safe from goroutines but `t.Fatalf` is not.
- **Doubt: `wg.Wait()` inside the goroutine.** Wrong: `Wait` blocks until the counter is 0, but this goroutine's own `defer wg.Done()` runs only after `Wait` returns, so it waits for itself: deadlock, the test hangs. `Wait` goes once, in the test, after the loop. Failures are reported with `t.Errorf` (safe from goroutines), never `t.Fatalf`.
- **Loop variable:** since Go 1.22 each iteration gets its own `i`, so goroutines see their own value (older Go shared one `i`).
- **Doubt: why no channels?** `sync.WaitGroup` = "wait for N to finish, nothing comes back". Channel = goroutines send results back (`results <- r`, `r := <-results`); receiving exactly N values is itself the wait. Buffered `make(chan T, 20)` lets senders not block. C++ analogy: a thread-safe blocking queue. Rule of thumb: WaitGroup for waiting, channel for data, context for cancelling.
- **Doubt: how does a receiver know to wait?** `<-c` itself blocks; the scheduler parks the goroutine (no CPU) until a value is sent. Each `<-c` blocks separately (two receives + one send = the second one waits forever). When `main()` (or a test function) returns, everything ends, even running goroutines; that's why the test needs `wg.Wait()` or N receives before returning, or it "passes" without checking. Unbuffered `make(chan T)`: the sender waits for a receiver. Buffered `make(chan T, 20)`: the sender drops the value in the buffer and continues.

## Phase 1: storage, cache, routing
Plan: step 1 HTTP route reading .wasm from a local folder; step 2 load from MinIO; step 3 cache (compile once); step 4 proxy forwards /api/* and a docker-compose service.

### Step 1: the HTTP route (server.go, main.go, server_test.go)
- **`http.Handler` is an interface** with one method, `ServeHTTP(w, r)`. `Server` gets a `ServeHTTP` method, so it *is* a handler, same duck typing as `io.Writer`. `http.ListenAndServe(":8002", server)` runs each request in its own goroutine.
- **`w http.ResponseWriter`** is where the answer goes (it's also an `io.Writer`); **`r *http.Request`** is what came in: `r.Host`, `r.URL.Path`, `r.URL.Query()`, `r.Header`, `r.Body`.
- **Routing without registering anything:** slug from the `Host` header, name from the path. Regexes allow only safe characters, so `../` can never reach `filepath.Join` (path traversal).
- **`http.MaxBytesReader`** stops reading after 1 MB and returns `*http.MaxBytesError`, checked with `errors.As` -> 413.
- **Status codes:** 400 bad name, 404 no such function, 413 body too big, 502 the function failed (502 = "the thing behind me broke", not the visitor's fault).
- **`httptest.NewRecorder`** fakes a `ResponseWriter`, so tests call `ServeHTTP` directly with no network.
- **Doubt: why HTTP routing in Go, not Node?** Two levels. The Node proxy (`proxy/index.js`) still decides *where* a request goes; step 4 adds "`/api/*` -> functions service on :8002". The Go service decides *which* `.wasm` and runs it. wazero is a Go library, so Node reaches it over HTTP (one localhost hop, the service stays running and keeps compiled modules cached). Starting a Go process per request would be slow and lose the cache; Node's own WASI is experimental with no memory or time limits. Phase 4 (Render) may merge the static proxy into the Go service to fit one free service.
- **Doubt: what is the memory cap?** Wasm memory is one block that grows in 64 KB pages; the guest asks the host for more. `WithMemoryLimitPages(1024)` = 64 MB: page 1025 is refused, the guest fails with "out of memory", the runner survives (the `oom` test). Without a cap, the guest grows until the server runs out of RAM and the OS kills the whole process: every site goes down. In Node the max is set by the guest module, and Go guests set none (up to 4 GB); `--max-old-space-size` only limits JS objects. C++ analogy: a fixed arena where `malloc` fails, vs the global heap.
- **Correction:** Node *can* cap wasm memory by rewriting the max in the `.wasm` file's memory section (V8 enforces it); there's just no Node setting for it. The costs of the Node-only route: the patcher parses untrusted binaries (security code needing tests), `node:wasi` takes stdin/stdout as file descriptors so capping output needs temp files/pipes or a hand-written WASI, `node:wasi` is experimental, and a worker per request adds startup time. `worker.terminate()` does stop endless loops.
- **Research: Node options for running user wasm (2026-12-29).** `node:wasi`: docs say "do not rely on it to run untrusted code", Stability 1 Experimental, stdio are fd numbers. Extism JS SDK: has `memory.maxPages`, `timeoutMs`, `runInWorker` (marked experimental, known bug), but calls named exports with no stdin, so stdin/stdout guests likely need its PDK. No official Wasmtime Node binding found. Conclusion: keep the Go + wazero runner; the Node proxy forwards `/api/*` to it.
- **Step 1 done:** `TestServer` passes (6 cases). `TestManyAtOnce` passes (20 runs at once, 4.9 s).

### Step 2: load from MinIO (store.go)
- The bucket is public-read (`mc anonymous set download` in docker-compose), so loading is a plain HTTP GET to `<endpoint>/build-bucket/__outputs/<slug>/api/<name>.wasm`: no S3 SDK needed.
- **HTTP client:** `http.NewRequestWithContext` (cancelled if the visitor leaves) + `http.DefaultClient.Do`. Always `defer resp.Body.Close()`, or connections leak.
- **Sentinel error:** `var errNotFound = errors.New(...)`, checked with `errors.Is(err, errNotFound)`. `errors.Is` compares with a known *value*; `errors.As` looks for a *type* (like `*http.MaxBytesError`).
- **`io.LimitReader(body, limit+1)`:** read at most one byte more than allowed; if you got more than `limit`, the file is too big. Protects memory from a 5 GB "wasm".
- **ETag:** a fingerprint MinIO sends with each file; it changes when the file changes. Step 3 uses it as the cache key.
- **Test:** `httptest.NewServer(http.FileServer(http.Dir(dir)))` is a real local HTTP server serving a folder: a fake MinIO.
- **Step 2 done:** `server.go`, `main.go` and `server_test.go` switched from the local folder to `Store`; the full `go test` passes.

### Step 3: cache and run limit (written by Claude on request)
- **cache.go:** compiled modules kept in a map under "slug/name" with their ETag. Every request does a *conditional GET* (`If-None-Match: <etag>`); MinIO answers **304 Not Modified** if the file is unchanged, so a redeploy is live on the next request without Redis. Shortcut: one small MinIO round-trip per request.
- **Compile once:** a second map holds compiles in progress (`compileCall` with a `done` channel). Others asking for the same file wait on `<-call.done`; `close(done)` wakes all of them at once. That's what `singleflight` does, in ~15 lines.
- **`sync.Mutex`:** `Lock`/`Unlock` around map access, because maps aren't safe for many goroutines at once. Never hold the lock while compiling (3 s), or every request would wait.
- **`atomic.Int64`:** a counter safe to add to from many goroutines without a lock (used to prove "20 requests -> 1 compile").
- **Run limit:** `slots := make(chan struct{}, 4)` as a counter; `select { case slots <- struct{}{}: ... default: 503 }` takes a slot or gives up at once (`default` makes it non-blocking). `Retry-After: 1` tells clients when to retry.
- **Tests:** `TestCache` checks 20 requests -> 1 compile, redeploy -> new code on the next request, and 503 when busy. `go test -race` (needs gcc, `CGO_ENABLED=1`) found no data races.


---

# Versioned deploys: lessons, one per commit

Branch `versioned-deploys`. Read each commit with `git show <hash>`. To run the project as it was at that point: `git switch --detach <hash>`, then `docker compose up -d --build`. Come back with `git switch versioned-deploys`.

### 1. `39e697d` The Node functions service
- **Idea:** `script.js` reads top to bottom: check the name, read the body, load the `.wasm`, run it, answer.
- **Look at:** `cache.set(id, { etag, compiled })` stores a *promise*, not the result. Requests that arrive during a compile wait for the same promise, so it compiles once.
- **Try:** set `timeoutMs` to 200 and run `npm test`. Which test fails first, and why?

### 2. `dacc24b` Keep-alive in the proxy
- **Idea:** opening a TCP connection takes a round trip before any data moves. An `http.Agent` with `keepAlive` keeps connections open and reuses them.
- **Measured:** the proxy before this branch against the finished one, alternating 3 times, 20 connections: **139 -> 1,285 requests/s**, and connection errors went to 0. (Docker Desktop on Windows, a 638-byte page. Other machines will differ. The finished proxy also stopped logging every request.)
- **Interview question:** why does `maxSockets` need a limit?

### 3. `a8bbd46` Page routes
- **Idea:** in a single-page app, `/about` exists only in JavaScript. The server must answer with `index.html` and let the app draw the page.
- **The catch:** doing that for *every* missing file would answer a missing `app.js` with HTML and a confusing "Unexpected token <". The `Accept: text/html` header tells a page visit from a script or image.

### 4. `96f0eba` A 400 instead of a 500
- **Idea:** 4xx means "your request is wrong", 5xx means "we broke". Check input at the edge, before it reaches the database.

### 5. `060a574` The build queue
- **Idea:** the queue is just `WHERE status = 'QUEUED' ORDER BY createdAt`. A Redis list would be a second copy that can disagree with Postgres.
- **Look at:** `building++` comes *before* the first `await`. JavaScript only switches to other work at an `await`, so two calls can't both take the last place.
- **Look at:** `updateMany({ where: { id, status: 'QUEUED' } })` is an atomic claim: only one caller gets `count === 1`.
- **Try:** start 4 deploys, then `docker compose restart api`. Two fail with a clear message, and the other two still build.

### 6. `47adf81` and `9ca398b` Versions and the live pointer
- **Idea:** never change files that visitors are using. Write a new folder, then move one pointer. The switch is *atomic*: a visitor gets the old version or the new one, never a mix.
- **One rule does three jobs:** `folder = live:<name> || <name>` covers live sites, preview links and sites from before versions.
- **Source of truth:** Postgres has the real pointer, Redis is a fast copy. Redis can lose everything, because the API writes all pointers again whenever it connects.
- **Race:** build A starts, build B starts, B finishes, then A finishes. Without the `newer` check, the old code would go live.
- **Interview question:** why the deployment ID and not the commit SHA as the folder name? (The same commit can build differently, for example with other build variables.)

### 7. `e448860` and `43525b2` Rollback and cleanup
- **Idea:** rollback is one update. The rollback and the next visit took 16 to 49 ms together in the tests, and a rebuild of mendx takes 36 to 56 s.
- **Order matters:** cleanup first sets `available = false`, then deletes. The other way round, a crash in between would offer a version with no files.

### 8. `b777210` The end-to-end test
- **Idea:** it uses the real stack, with nothing faked except GitHub: the test serves its own small Git repo.
- **Trick:** `git update-server-info` lets any plain file server act as a read-only Git server.

### 9. `6999b29` Functions behind the proxy
- **Idea:** the proxy already knows the live folder, so it passes it on as the `Host`. The functions service needed no changes and no Redis.
- **Least access:** its Docker network contains only the proxy and MinIO. Even if a function escaped its sandbox, Postgres isn't reachable from there.

### 10. `fb53735` Build variables
- **Found on the way:** builds inherited the builder's whole environment, including the storage password. `PROJECT_ENV` now lists exactly what they get.
- **Remember:** `VITE_*` values are copied into the JavaScript that visitors download. They're settings, not secrets.
- **Real example:** mendx was a blank page until `VITE_CONVEX_URL` was set.

### 11. `6eaffd4` Deploy on push
- **Idea:** anyone can POST to a public address. GitHub signs the body with a shared secret (HMAC), so a correct signature proves who sent it.
- **Look at:** the route comes before `express.json()`, because the signature covers the exact bytes. `timingSafeEqual` takes equally long for every wrong answer.

### 12. `a2c8744` Sign-in
- **OAuth in 4 steps:** send the visitor to GitHub, get a one-time code back, swap it for a token on the server, ask GitHub whose token it is.
- **`state`:** a random value that must come back unchanged, so nobody can finish a sign-in they didn't start.
- **The interesting problem:** `evil.localhost:8001` and `localhost:9002` count as the *same site*, so `SameSite` cookies are sent from a deployed site. That's why the API checks `Origin` too, also for WebSockets, which CORS doesn't cover.

### 13. `f370419` and `88316b6` The dashboard
- **Bug found by looking at a screenshot:** the Preview button only appeared after a refresh, because the live status event didn't include `available`. API tests alone didn't show it.

### 14. The redesign (`git log --grep redesign`)
- **Idea:** show the thing, don't describe it. A card with the real site says more than a name, a URL and three buttons.
- **Look at:** `toDots` in `HeroMatrix.js`. Drawing at 76x40 pixels and reading the pixels back is much less code than placing 1,300 dots by hand.
- **Look at:** `ease = 1 - Math.exp(-seconds * speed)`. Movement depends on time, not on frames, so it looks the same at 60 and 144 Hz.
- **Bug 1:** `Math.floor((i / n) * n)` can give `i - 1`, because `i / n` is rounded. That left holes in the picture. Multiply first, then divide.
- **Bug 2:** the previews were blocked. Our pages are cross-origin isolated (WebContainers need that), and such pages refuse normal frames. `<iframe credentialless>` is allowed, because it loads the site without its cookies or storage.
- **Interview question:** the frame has `allow-scripts allow-same-origin`. When is that pair dangerous, and why is it fine here? (Only when the framed page has the same origin as ours. Deployed sites have their own.)

### 15. `6e8e5b7` and `11191b6` The dotted home page
- **Idea:** the headline, the four pictures and the site preview are the same dots. Each scene is only a list of target positions, and scrolling picks the list.
- **Look at:** `toDots` and `fitText` in `HeroMatrix.js`. The browser draws the words on a tiny hidden canvas, and every filled pixel becomes a dot. No letter shapes are stored anywhere.
- **Look at:** the end of `tick`. When nothing moves, it doesn't ask for another frame, so these dots cost nothing at rest. `wake` starts it again.
- **The canvas is only paint:** the real `<h1>` is still in the page, made transparent once the canvas is ready. Screen readers can read it, and without JavaScript it's simply visible.
- **Scroll without a library:** `.story` is 460vh tall and `.stage` is `position: sticky`. How far the track has moved decides the scene.
- **Bug found by looking:** the soft edge between dark ink and light blue was closest to *green*, so green dots appeared in the browser bar. See `nearest`.
- **Interview question:** why is the dot position kept in a plain array and not in React state? (It changes 60 times a second for thousands of dots. React only needs to know the scene and the address.)

### 16. `2141c60` and `86f38cd` The light workspace
- **Idea:** a game draws 60 pictures a second because everything moves. Our scene only changes when a build moves on, so `paint` runs from a React effect and not from an animation loop.
- **Measure it:** count the calls to `drawElements` for 5 idle seconds. It's 0 now. The old loop drew the whole scene for every frame, also when nothing had changed.
- **Look at:** `projectStats` in `lib/stats.js`. It takes plain data and returns plain data, so its test needs no browser and no API.
- **Bug found by the test:** Deploy could slide under the fixed header, where a click lands on the header instead. `position: sticky` keeps the bar in view.
- **Bug found by looking:** a red glow on a blue box looks purple. Change the color itself, not only the light it gives off.
- **Interview question:** the page is smooth at 60 fps. Why can it still be too heavy? (It keeps the graphics card busy, which costs battery and heat, and takes power from everything else.)

### 17. `a595362` to `96612c7` The workspace is an editor
- **Idea:** show the owner their own site: its files, versions and build log. The earlier page explained how Kdeploy works, which they didn't ask about.
- **Look at:** `/deployments/:id/file` in `api/index.js`. It looks the path up in the saved file list instead of cleaning it, so `../../secret` is simply not in the list and gets a 404.
- **Look at:** `dynamic(() => import(...))` in `SiteEditor.js`. The heavy 3D world is only downloaded when its tab is opened.
- **Look at:** the button inside each table row. A click on a `<tr>` can't be done from the keyboard, but a button can, and its click also reaches the row.
- **Bug found by looking:** the version details landed under the table instead of beside it. Two CSS rules were equally specific, so the later one won.
- **Interview question:** why does the API return at most 200 KB of a file? (A bundle can be many megabytes. Reading it all costs memory on the server and freezes the page that draws it.)

### 18. `54013ae` and `f8894fd` A memory limit that works
- **The bug:** `maxPages` looked like a 64 MB limit, but a function could fill 300 MB. It only covers Extism's own memory, not the function's.
- **Why the test missed it:** `oom` expected a 502, and the time limit gives a 502 too. Test the reason, not only the result. `hog` finishes before the time limit, so only the memory limit can stop it.
- **Look at:** `readNumber` and `limitMemory` in `functions/script.js`. A `.wasm` file is a list of sections: an id, a size, then the content. Section 5 holds the memory, and we add a maximum to it.
- **Why `section.length` and not the old size:** the maximum adds 2 bytes. With the old size, the reader would look for the next section 2 bytes too early, and the file would be invalid.
- **Bug found in the real container:** all tests passed on Node 26, but the container ran Node 22, which crashed completely (exit code 139) when a function hit the limit. Run a check in the same place your users' code runs.
- **Interview question:** why does the log say `error` and not `memory`? (Go ends with the WebAssembly error `unreachable` for any crash, so we can't tell for sure.)

### 19. `dbe30dd` and `e37ee1f` Express apps
- **Idea:** a WebAssembly function starts for one request. A server keeps connections and memory, so it gets a container that keeps running.
- **Look at:** `create` in `api/servers.js`. The API copies the built app from the build container into a new one. The build container knows the storage password, so it's never reused.
- **Look at:** `WAIT`. It asks the container's own address and not `localhost`, because an app that listens only on 127.0.0.1 would answer there but not to the proxy.
- **Order matters:** start the new version, wait for an answer, move the pointer, stop the old one. Any other order shows visitors an error.
- **Bug found by the test:** the deploy said Ready about a second before visitors were moved to the new version.
- **Weak spot:** files a server saves are lost with every deploy, because a new version is a new container.
- **Interview question:** why does the restart policy come only after the first answer? (Otherwise Docker would start a broken app again and again.)

### 20. `3478662` `fetch` for functions, and SSRF
- **SSRF (server-side request forgery):** tricking a server into opening an address the attacker can't reach alone. A function runs inside our network, so `fetch('http://minio:9000/...')` would read every site's files.
- **How to use it:** the owner lists names in the `ALLOWED_HOSTS` variable, such as `api.github.com, *.supabase.co`. Without it, a function can't reach anything. Other variables are read with `Config.get('NAME')`.

| Trick | What stops it, in `functions/safeFetch.js` |
|---|---|
| Asking for a site that isn't listed | the allow list |
| `http://minio:9000` | only `https` on the normal port |
| `https://127.0.0.1`, or the same address as `2130706433` | IP addresses are refused, and `new URL()` turns every spelling into the normal one |
| A public name that points to a private address, such as `localtest.me` | `lookup` checks every address the name has |
| Changing the name's address after the check (DNS rebinding) | Node connects to the address that was checked, not to the name again |
| An allowed site that redirects to a private address | redirects aren't followed; the function gets the 3xx answer |
| A visitor sending their own `x-kdeploy-env` header | the proxy always replaces it |

- **Found on the way:** Extism has its own allow list, but it checks only the first address and then uses the normal `fetch`, which follows redirects. A library's security option is worth reading before trusting it.
- **Interview question:** why isn't checking the name before the request enough? (The name is looked up again when connecting, and the answer can change in between. Check the address you really connect to.)

**What is still weak. Say this openly:**
- **Servers (Express apps) have none of this.** They have full internet access. With Docker Desktop they also reach Kdeploy's API, storage and Redis through `host.docker.internal` (tested). Without sign-in the API answers them, so only deploy servers you trust. On a Linux server the storage and Redis ports should be closed to them, because they only listen on 127.0.0.1 (not tested). The API port is open, so sign-in must be on.
- **Builds have the same problem.** They share a network with storage and Redis.
- **An allowed host can leak data.** The list says where a function may talk, not what it may say. `*` allows every public website.
- **Your own public address isn't private,** so a function could call your server through it if you list its name.
- **Variables are plain text** in Postgres and Redis, and a function gets all of its project's variables.
- **IPv4 only.** A site that only has IPv6 can't be reached.
- **WebAssembly on Node isn't a perfect wall.** Its docs say WASI isn't meant for untrusted code. The container around it is the second wall.
- **How to fix the first two:** a firewall rule, or an outgoing proxy that all containers must use, applying the same checks as `safeFetch`.
