package main

import (
	"context"
	"sync"
	"sync/atomic"

	"github.com/tetratelabs/wazero"
)

const cacheSize = 32 // compiled functions kept in memory

type cached struct {
	etag     string
	compiled wazero.CompiledModule
}

// One compile in progress; everyone who needs the same file waits on done.
type compileCall struct {
	done     chan struct{}
	compiled wazero.CompiledModule
	err      error
}

// Cache keeps compiled functions, so each version of a file is compiled once.
type Cache struct {
	runner    *Runner
	store     *Store
	mu        sync.Mutex
	items     map[string]cached       // "slug/name" -> compiled module and its ETag
	compiling map[string]*compileCall // "slug/name@etag" -> compile in progress
	compiles  atomic.Int64            // how many compiles ran, for logs and tests
}

func NewCache(runner *Runner, store *Store) *Cache {
	return &Cache{runner: runner, store: store, items: map[string]cached{}, compiling: map[string]*compileCall{}}
}

// Get returns the compiled function. It always asks storage whether the file changed,
// so a redeploy is live on the next request.
// shortcut: one conditional GET to MinIO per request; add a Redis "deployed" message if that hop shows in latency.
func (c *Cache) Get(ctx context.Context, slug, name string) (wazero.CompiledModule, error) {
	key := slug + "/" + name
	c.mu.Lock()
	old, ok := c.items[key]
	c.mu.Unlock()

	wasm, etag, err := c.store.Load(ctx, slug, name, old.etag)
	if err != nil {
		return nil, err
	}
	if wasm == nil && ok { // 304 Not Modified: the cached copy is current
		return old.compiled, nil
	}
	return c.compile(key, etag, wasm)
}

func (c *Cache) compile(key, etag string, wasm []byte) (wazero.CompiledModule, error) {
	id := key + "@" + etag
	c.mu.Lock()
	if call, ok := c.compiling[id]; ok { // someone is already compiling this exact file: wait for it
		c.mu.Unlock()
		<-call.done
		return call.compiled, call.err
	}
	if item, ok := c.items[key]; ok && etag != "" && item.etag == etag { // finished while we downloaded
		c.mu.Unlock()
		return item.compiled, nil
	}
	call := &compileCall{done: make(chan struct{})}
	c.compiling[id] = call
	c.mu.Unlock()

	// Not the visitor's context: others wait on this compile even if this visitor leaves.
	call.compiled, call.err = c.runner.Compile(context.Background(), wasm)
	c.compiles.Add(1)

	c.mu.Lock()
	delete(c.compiling, id)
	if call.err == nil {
		c.put(key, cached{etag, call.compiled})
	}
	c.mu.Unlock()
	close(call.done) // wakes every waiter at once
	return call.compiled, call.err
}

// put stores an item; the caller holds c.mu. Closing a module that is still running is safe in wazero.
func (c *Cache) put(key string, item cached) {
	if old, ok := c.items[key]; ok {
		old.compiled.Close(context.Background()) // the previous version of this function
	} else if len(c.items) >= cacheSize {
		for k, v := range c.items { // shortcut: drops an arbitrary entry, use an LRU if many functions get traffic
			v.compiled.Close(context.Background())
			delete(c.items, k)
			break
		}
	}
	c.items[key] = item
}
