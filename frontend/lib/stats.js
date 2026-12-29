// The numbers in the middle of the workspace. deployments come newest first.
export function projectStats(deployments, files) {
  const builds = deployments
    .filter((d) => (d.status === 'READY' || d.status === 'FAIL') && d.startedAt && d.finishedAt)
    .map((d) => ({ id: d.id, worked: d.status === 'READY', createdAt: d.createdAt, ms: new Date(d.finishedAt) - new Date(d.startedAt) }));
  return {
    builds,
    worked: builds.filter((build) => build.worked).length,
    versions: deployments.filter((d) => d.available).length,
    fileCount: files?.length ?? 0,
    bytes: (files ?? []).reduce((sum, file) => sum + (file.size || 0), 0),
  };
}

const KINDS = [
  { name: 'Scripts', icon: 'code', types: ['js', 'mjs', 'wasm'] },
  { name: 'Styles', icon: 'brush', types: ['css'] },
  { name: 'Images', icon: 'image', types: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'ico', 'avif'] },
  { name: 'Fonts', icon: 'letter', types: ['woff', 'woff2', 'ttf', 'otf'] },
  { name: 'Pages and other files', icon: 'file', types: [] },
];

export function kindOf(path) {
  const type = path.split('.').pop().toLowerCase();
  return KINDS.find(({ types }) => types.includes(type)) ?? KINDS.at(-1);
}

// What a site is made of, biggest kind first.
export function fileKinds(files) {
  const kinds = KINDS.map(({ name, icon }) => ({ name, icon, count: 0, bytes: 0 }));
  for (const { path, size } of files ?? []) {
    const kind = kinds[KINDS.indexOf(kindOf(path))];
    kind.count++;
    kind.bytes += size || 0;
  }
  return kinds.filter((kind) => kind.count).sort((a, b) => b.bytes - a.bytes);
}
