import { cleanLogLine } from './logs.js';

const MAX_FILES = 1000;
const OUTPUT_FOLDERS = ['dist', 'build', 'out'];
const MIME = {
  css: 'text/css',
  gif: 'image/gif',
  ico: 'image/x-icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  js: 'text/javascript',
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

let container;

export function stopBuild() {
  container?.teardown();
  container = undefined;
}

export function parseRepo(url) {
  const match = url.trim().match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  if (!match) throw new Error('Enter a public GitHub repo, like https://github.com/you/my-site');
  return `${match[1]}/${match[2]}`;
}

// [{ path, contents }] -> the nested object that WebContainers mount.
export function toTree(files) {
  const root = {};
  for (const { path, contents } of files) {
    const parts = path.split('/');
    const name = parts.pop();
    let folder = root;
    for (const part of parts) folder = (folder[part] ??= { directory: {} }).directory;
    folder[name] = { file: { contents } };
  }
  return root;
}

// Stops projects that can't work here before the slow install. Returns the build command's arguments.
export function checkPackage(text) {
  const { scripts, dependencies, devDependencies } = JSON.parse(text);
  if (dependencies?.next || devDependencies?.next) {
    throw new Error("This is a Next.js app, which isn't supported. Try a static site, such as a Vite app.");
  }
  if (!scripts?.build) throw new Error('package.json needs a "build" script.');
  // Some repos build for a subfolder, such as GitHub Pages, but the preview has none.
  return /\bvite build\b[^&|;]*$/.test(scripts.build) ? ['run', 'build', '--', '--base=/'] : ['run', 'build'];
}

async function downloadRepo(repo) {
  const res = await fetch(`https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`);
  if (res.status === 404) throw new Error("GitHub can't find that repo. Check that it's public.");
  if (res.status === 403 || res.status === 429) throw new Error("GitHub's hourly limit is used up. Try again later.");
  if (!res.ok) throw new Error(`GitHub returned an error (${res.status}).`);
  const { tree, truncated } = await res.json();
  const paths = tree.filter((f) => f.type === 'blob' && f.mode !== '120000').map((f) => f.path); // 120000: symlink
  if (truncated || paths.length > MAX_FILES) throw new Error(`This demo only builds repos with up to ${MAX_FILES} files.`);
  if (!paths.includes('package.json')) throw new Error('The repo needs a package.json at its root.');
  const download = async (path) => {
    const file = await fetch(`https://raw.githubusercontent.com/${repo}/HEAD/${path.split('/').map(encodeURIComponent).join('/')}`);
    if (!file.ok) throw new Error(`Couldn't download ${path} (${file.status}).`);
    return { path, contents: new Uint8Array(await file.arrayBuffer()) };
  };
  const buildArgs = checkPackage(new TextDecoder().decode((await download('package.json')).contents));
  return { files: await Promise.all(paths.map(download)), buildArgs };
}

async function readFolder(fs, folder, prefix = '') {
  const entries = await fs.readdir(folder, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) =>
      entry.isDirectory()
        ? readFolder(fs, `${folder}/${entry.name}`, `${prefix}${entry.name}/`)
        : { path: prefix + entry.name, contents: await fs.readFile(`${folder}/${entry.name}`) },
    ),
  );
  return files.flat();
}

// Runs first inside the preview, which has no server and no storage of its own.
function setUpPreview(urls) {
  const find = (url) => urls[String(url).replace(/^\.?\//, '')] ?? url;
  // Bundlers load later CSS and JS by setting these.
  for (const [type, name] of [[HTMLLinkElement, 'href'], [HTMLScriptElement, 'src']]) {
    const { get } = Object.getOwnPropertyDescriptor(type.prototype, name);
    Object.defineProperty(type.prototype, name, {
      get,
      set(url) {
        this.setAttribute(name, find(url));
      },
    });
  }
  for (const name of ['localStorage', 'sessionStorage']) {
    const items = new Map();
    Object.defineProperty(window, name, {
      value: {
        getItem: (key) => items.get(key) ?? null,
        setItem: (key, value) => items.set(key, String(value)),
        removeItem: (key) => items.delete(key),
        clear: () => items.clear(),
      },
    });
  }
  const map = document.createElement('script');
  map.type = 'importmap';
  map.textContent = JSON.stringify({
    imports: Object.fromEntries(Object.entries(urls).filter(([path]) => path.endsWith('.js')).map(([path, url]) => [`site/${path}`, url])),
  });
  document.head.append(map);
}

// Puts a built site into one HTML string, so it needs no server to be shown.
// shortcut: client-side routes see the wrong address, upgrade when the demo must preview sites with pages.
export function inlineSite(files) {
  const extension = (path) => path.split('.').pop();
  const folderOf = (path) => path.slice(0, path.lastIndexOf('/') + 1);
  const read = (file) => new TextDecoder().decode(file.contents);
  const index = files.find((f) => f.path === 'index.html');
  const scripts = new Set(files.filter((f) => f.path.endsWith('.js')).map((f) => f.path));
  const urls = {};

  const addUrl = (path, bytes) => {
    const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
    urls[path] = `data:${MIME[extension(path)]};base64,${btoa(binary)}`;
  };
  const replacePaths = (text, paths) =>
    paths.reduce((result, path) => result.replaceAll(`./${path}`, urls[path]).replaceAll(`/${path}`, urls[path]), text);

  const images = files.filter((f) => MIME[extension(f.path)] && !['css', 'js'].includes(extension(f.path)));
  for (const f of images) addUrl(f.path, f.contents);
  const imagePaths = Object.keys(urls);
  for (const f of files.filter((f) => ['css', 'js'].includes(extension(f.path)))) {
    // Scripts import each other by name, because a data URL has no folder to start from.
    const text = replacePaths(read(f), imagePaths).replace(/(["'`])\.\/([^"'`]+\.js)\1/g, (match, quote, name) =>
      scripts.has(folderOf(f.path) + name) ? `${quote}site/${folderOf(f.path)}${name}${quote}` : match,
    );
    addUrl(f.path, new TextEncoder().encode(text));
  }

  const setUp = `<script>(${setUpPreview})(${JSON.stringify(urls).replaceAll('<', '\\u003c')})</script>`;
  const html = replacePaths(read(index), Object.keys(urls));
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (head) => head + setUp) : setUp + html;
}

export async function downloadSite(files, name) {
  const { zipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  const zip = zipSync(Object.fromEntries(files.map((f) => [f.path, f.contents])));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
  link.download = `${name}.zip`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

// Builds a public GitHub repo inside this tab and returns the finished site's files.
// onLog gets { line, step }, like watchBuild's, with steps from PIPELINE_STEPS.
export async function buildInBrowser(url, onLog) {
  const repo = parseRepo(url);
  if (!window.crossOriginIsolated) throw new Error("This browser can't run builds. Try Chrome or Edge on a computer.");
  stopBuild();

  let step = 0;
  const print = (line) => onLog({ line, step });
  print(`Downloading ${repo}`);
  const { files, buildArgs } = await downloadRepo(repo);
  print(`Downloaded ${files.length} files`);

  const { WebContainer } = await import('@webcontainer/api');
  container = await WebContainer.boot({ coep: 'credentialless' });
  const current = container;
  await current.mount(toTree(files));

  async function run(command, ...args) {
    print(`$ ${[command, ...args].join(' ')}`);
    const process = await current.spawn(command, args);
    // Tailwind 4 keeps Vite open after the site is built, so 5 quiet seconds after that also count as done.
    let built = false;
    let quiet;
    let finish;
    const finished = new Promise((resolve) => (finish = resolve));
    process.output.pipeTo(
      new WritableStream({
        write(chunk) {
          clearTimeout(quiet);
          for (const raw of chunk.split(/[\r\n]+/)) {
            const line = cleanLogLine(raw);
            if (line && !/^[\\|/\-⠀-⣿]$/.test(line)) print(line); // skip npm's spinner
            built ||= line.startsWith('✓ built in');
          }
          if (built) quiet = setTimeout(() => finish(0), 5000);
        },
      }),
    );
    const code = await Promise.race([process.exit, finished]);
    if (code !== 0) throw new Error(`${command} ${args.join(' ')} exited with code ${code}`);
  }

  step = 1;
  await run('npm', 'install');
  step = 2;
  await run('npm', ...buildArgs);
  step = 3;
  for (const folder of OUTPUT_FOLDERS) {
    const built = await readFolder(current.fs, folder).catch(() => []);
    if (!built.some((f) => f.path === 'index.html')) continue;
    print(`Reading ${folder}/`);
    return built;
  }
  throw new Error(`The build finished, but there's no index.html in ${OUTPUT_FOLDERS.join(', ')}.`);
}
