// What the 3D workspace is made of. Every part is a list of cubes: { x, y, z, color }, counted in cubes
// from the middle of the part's floor. size is 1 for a full cube. tag says what a cube stands for.
const WHITE = 0xffffff;
const PALE = 0xdbe5ff;
const SKY = 0x8fb0ff;
const BLUE = 0x2b62f6;
const DEEP = 0x173fc4;
const NAVY = 0x22315f;
const GREEN = 0x6fdba0;
const AMBER = 0xf2c063;
const RED = 0xff6f66;

// The most cubes each part can have. Fixed, so a change in one part doesn't move the cubes of another.
export const POOL = { repo: 260, build: 1000, files: 1300, domain: 480, site: 1500 };

// The part of the screen that shows the site, in cubes.
export const SCREEN = { width: 24, height: 14, middle: 11 };

export function shapes({ project, versions, shown, working, lines }) {
  return {
    repo: repo(),
    build: container({ open: working === 'build', lines, failed: project.status === 'FAIL' }),
    files: city(shown?.files ?? project.files ?? []),
    domain: globe(project.live),
    site: screens({ versions, shown, liveId: project.liveDeploymentId, on: project.live }),
  };
}

function ball(cx, cy, cz, radius, color) {
  const cubes = [];
  const r = Math.ceil(radius);
  for (let x = -r; x <= r; x++) {
    for (let y = -r; y <= r; y++) {
      for (let z = -r; z <= r; z++) {
        const distance = Math.hypot(x, y, z);
        if (distance <= radius && distance > radius - 1.1) cubes.push({ x: cx + x, y: cy + y, z: cz + z, color });
      }
    }
  }
  return cubes;
}

function repo() {
  const cubes = [];
  for (let y = 0; y <= 16; y++) cubes.push({ x: -3, y, z: 0, color: SKY });
  for (let i = 0; i <= 8; i++) cubes.push({ x: -3 + i, y: 7 + Math.round(i * 0.8), z: 0, color: SKY });
  return [...cubes, ...ball(-3, 2, 0, 2.3, WHITE), ...ball(-3, 8, 0, 2.3, WHITE), ...ball(-3, 15, 0, 2.3, WHITE), ...ball(5, 14, 0, 2.3, BLUE)];
}

// Opens while it works and holds a few blocks for every line of the log. A failed build cracks it.
function container({ open, lines, failed }) {
  const [width, height, depth] = [17, 9, 8];
  const cubes = [];
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      for (let z = 0; z < depth; z++) {
        const roof = y === height - 1;
        if (!roof && y !== 0 && x % (width - 1) !== 0 && z % (depth - 1) !== 0) continue; // hollow
        const crack = failed && (x * 7 + y * 13 + z * 5) % 11 === 0 ? 2.5 : 0;
        cubes.push({
          x: x - 8 + (crack && (x < 8 ? -crack : crack)),
          y: y + (roof && open ? 7 : 0) + crack,
          z: z - 3.5 + (crack && (z < 4 ? -crack : crack)),
          color: failed ? (crack ? RED : 0x7c2f3c) : y === 0 || roof ? SKY : x % 4 === 0 ? PALE : BLUE,
        });
      }
    }
  }
  const load = open ? Math.min(lines * 3, 13 * 5 * 6) : 0;
  for (let i = 0; i < load; i++) {
    cubes.push({ x: (i % 13) - 6, y: 1 + Math.floor(i / 65), z: (Math.floor(i / 13) % 5) - 2, color: i % 4 ? AMBER : WHITE });
  }
  return cubes;
}

const TYPE_COLOR = { html: WHITE, js: BLUE, mjs: BLUE, css: SKY, svg: GREEN, png: GREEN, jpg: GREEN, webp: GREEN, ico: GREEN };
const SIDE = 5; // the city has 5 x 5 plots

// Twice the size is one cube taller, so a 300 byte page and a 3 MB script fit in one city.
export const towerHeight = (bytes) => Math.min(12, Math.max(1, Math.round(Math.log2((bytes || 1) / 256)) + 1));

// Each tower is a real file. The biggest stand in the middle.
function city(files) {
  const plots = [];
  for (let x = 0; x < SIDE; x++) for (let z = 0; z < SIDE; z++) plots.push([x - 2, z - 2]);
  plots.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const biggest = [...files].sort((a, b) => b.size - a.size);
  return plots.flatMap(([px, pz], i) => {
    const file = biggest[i];
    const color = file ? TYPE_COLOR[file.path.split('.').pop().toLowerCase()] ?? DEEP : NAVY;
    const cubes = [];
    for (let y = 0; y < (file ? towerHeight(file.size) : 1); y++) {
      for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        cubes.push({ x: px * 3 + x - 0.5, y, z: pz * 3 + z - 0.5, color, size: file ? 1 : 0.5, tag: file && { file } });
      }
    }
    return cubes;
  });
}

// spin: these cubes turn around the middle of the part.
function globe(live) {
  const cubes = ball(0, 0, 0, 5.3, BLUE).map((cube) => {
    const land = Math.sin(cube.x * 0.9 + 1) + Math.sin(cube.y * 0.8 + cube.z * 0.6) > 0.55;
    return { ...cube, y: cube.y + 8, color: land ? (live ? GREEN : SKY) : BLUE, size: live ? 1 : 0.6, spin: 0.25 };
  });
  for (let i = 0; i < 44; i++) {
    const angle = (i / 44) * Math.PI * 2;
    cubes.push({ x: Math.cos(angle) * 8, y: 8 + Math.sin(angle) * 2.5, z: Math.sin(angle) * 8, color: PALE, size: 0.7, spin: -0.5 });
  }
  return cubes;
}

// One screen for each version that can go live, newest first. The shown one stands in front and holds the
// real page, older ones queue behind it, and newer ones wait under the floor.
function screens({ versions, shown, liveId, on }) {
  const list = versions.length ? versions : [{ id: null }];
  const front = Math.max(0, list.findIndex((version) => version.id === shown?.id));
  const { width, height } = SCREEN;
  const top = height + 5;
  return list.flatMap((version, index) => {
    const place = index - front;
    const hidden = place < 0;
    const isLive = on && (version.id === null || version.id === liveId);
    const cubes = [];
    for (let x = -1; x <= width; x++) {
      for (let y = 3; y <= top; y++) {
        const edge = x === -1 || x === width || y === 3 || y >= top - 1;
        const bar = y === top - 1 && x >= 0 && x < width; // the title bar, with three buttons
        const button = bar && x <= 4 && x % 2 === 0;
        // Without a page, the screen shows a thin grid.
        if (!edge && ((place === 0 && on) || x % 2 || y % 2)) continue;
        cubes.push({
          x: x - (width - 1) / 2,
          y: hidden ? -4 : y + place * 3,
          z: hidden ? 6 : place * -7,
          color: button ? [RED, AMBER, GREEN][x / 2] : bar ? NAVY : isLive && edge ? GREEN : place === 0 && edge ? SKY : DEEP,
          size: hidden ? 0 : edge ? 1 : 0.45,
          tag: version.id && { version },
        });
      }
    }
    for (const x of [-6, 6]) for (let y = 0; y < 3 + place * 3; y++) cubes.push({ x, y, z: place * -7, color: NAVY, size: hidden ? 0 : 1 });
    return cubes;
  });
}
