// Turns every api/<name>.js of a repository into dist/api/<name>.wasm, which answers at /api/<name>.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const repo = path.resolve(process.argv[2] || '.');
const outDir = path.join(repo, 'dist/api');

// The runner calls handle() with the request as JSON, and expects the response as JSON.
// The engine hides errors from async code, so they are sent back as { error }.
const wrap = (file) => `
import handler from './api/${file}';
export async function handle() {
  let reply;
  try {
    reply = await handler(JSON.parse(Host.inputString()));
  } catch (err) {
    reply = { error: String(err) };
  }
  Host.outputString(JSON.stringify(reply) ?? 'null');
}`;

const files = fs.readdirSync(path.join(repo, 'api')).filter((file) => file.endsWith('.js'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdeploy-'));
const bundle = path.join(temp, 'bundle.js');
const types = path.join(temp, 'types.d.ts');
fs.writeFileSync(types, 'declare module "main" { export function handle(): I32; }');
fs.mkdirSync(outDir, { recursive: true });

for (const file of files) {
    const name = file.slice(0, -3);
    // The runner refuses other names, so say it now and not after the deploy.
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) throw new Error(`api/${file}: use only letters, digits, - and _`);
    esbuild.buildSync({
        stdin: { contents: wrap(file), resolveDir: repo },
        bundle: true, // the sandbox has no files, so npm packages must be inside
        format: 'cjs',
        target: 'es2020',
        outfile: bundle,
    });
    const wasm = path.join(outDir, `${name}.wasm`);
    execFileSync('extism-js', [bundle, '-i', types, '-o', wasm], { stdio: 'inherit' });
    console.log(`/api/${name} (${(fs.statSync(wasm).size / 1024 / 1024).toFixed(1)} MB)`);
}
fs.rmSync(temp, { recursive: true });
