'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import HeroCodeBlock from '@/components/HeroCodeBlock';
import Wave from '@/components/Wave';
import { repoName } from '@/lib/architecture';
import { APP_NAME, ONLINE } from '@/lib/config';

const WHITE = '#ffffff';
const SKY = '#8fb0ff';
const BLUE = '#2b62f6';
const INK = '#0b1020';
const GREEN = '#14934f';
const REACH = 90; // how far the pointer pushes dots away, in px

const STORY = [
  { title: 'It starts with your code', text: 'Kdeploy copies the main branch of your repository. Nothing else is needed.', draw: drawRepo },
  { title: 'A container of its own', text: 'Your packages are installed and your site is built inside it. When the build ends, the container is gone.', draw: drawContainer },
  { title: 'Ready, but not live', text: 'The finished files wait in their own folder. If a step fails, your visitors never notice.', draw: drawFiles },
  { title: 'Everyone moves at once', text: 'The address switches to the new version in one step. The old one stays, in case you want it back.', draw: drawSite },
];

// The pictures are drawn on a field of 76 x 40 and scaled to the space there is.
function drawRepo(ctx) {
  ctx.strokeStyle = SKY;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(26, 5);
  ctx.lineTo(26, 35);
  ctx.bezierCurveTo(46, 35, 50, 28, 50, 12);
  ctx.stroke();
  for (const [x, y, colour] of [[26, 5, WHITE], [26, 20, WHITE], [26, 35, WHITE], [50, 12, BLUE]]) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, 7);
    ctx.fill();
  }
}

function drawContainer(ctx) {
  ctx.fillStyle = BLUE;
  ctx.fillRect(8, 8, 60, 26);
  ctx.fillStyle = SKY;
  ctx.fillRect(8, 5, 60, 3);
  ctx.fillRect(8, 34, 60, 3);
  ctx.fillStyle = WHITE;
  for (let x = 13; x < 65; x += 6) ctx.fillRect(x, 12, 2, 18);
}

function drawFiles(ctx) {
  [[13, 11, INK], [27, 7, SKY], [41, 3, WHITE]].forEach(([x, y, colour]) => {
    ctx.clearRect(x - 1, y - 1, 24, 30);
    ctx.fillStyle = colour;
    ctx.fillRect(x, y, 22, 28);
    ctx.clearRect(x + 16, y, 6, 6);
    for (let line = 0; line < 4; line++) ctx.clearRect(x + 4, y + 10 + line * 4, line === 3 ? 8 : 14, 1);
  });
}

function drawSite(ctx, name, font) {
  ctx.fillStyle = INK;
  ctx.fillRect(2, 0, 72, 40);
  ctx.clearRect(3, 5, 70, 34);
  ctx.fillStyle = SKY;
  for (const x of [5, 8, 11]) ctx.fillRect(x, 2, 1.5, 1.5);
  ctx.fillRect(20, 2, 36, 1.5);
  ctx.fillStyle = INK;
  fitText(ctx, [name], font, 7, 9, 29, 11);
  ctx.fillStyle = SKY;
  ctx.fillRect(7, 23, 25, 1);
  ctx.fillRect(7, 26, 18, 1);
  ctx.fillStyle = GREEN;
  ctx.fillRect(7, 31, 13, 4);
  ctx.fillStyle = BLUE;
  ctx.fillRect(40, 9, 30, 27);
  ctx.fillStyle = WHITE;
  ctx.clearRect(60, 13, 5, 5);
  ctx.fillStyle = SKY;
  ctx.beginPath();
  ctx.moveTo(40, 36);
  ctx.lineTo(51, 19);
  ctx.lineTo(58, 29);
  ctx.lineTo(62, 24);
  ctx.lineTo(70, 36);
  ctx.fill();
}

// Draws the lines as large as the box allows.
function fitText(ctx, lines, font, x, y, width, height) {
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 100px ${font}`;
  ctx.letterSpacing = '-3px';
  const widest = Math.max(...lines.map((line) => ctx.measureText(line).width));
  const size = Math.min((width / widest) * 100, height / lines.length / 0.98);
  ctx.font = `600 ${size}px ${font}`;
  ctx.letterSpacing = `${-0.03 * size}px`;
  lines.forEach((line, i) => ctx.fillText(line, x, y + size * (0.78 + i * 0.98)));
}

// Draws on a canvas with one pixel per dot, then turns every filled pixel into a dot.
function toDots(cols, rows, draw) {
  const small = document.createElement('canvas');
  small.width = cols;
  small.height = rows;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  draw(ctx);
  const { data } = ctx.getImageData(0, 0, cols, rows);
  const dots = [];
  // Column by column, so a dot travels to roughly the same side of the next picture.
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      const i = (y * cols + x) * 4;
      if (data[i + 3] > 130) dots.push({ x, y, colour: nearest(data[i], data[i + 1], data[i + 2]) });
    }
  }
  return dots;
}

// Soft edges mix two colours. Back to one of ours, so the canvas switches colour rarely.
const PALETTE = [WHITE, SKY, BLUE, INK, GREEN].map((hex) => [hex, ...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))]);
function nearest(r, g, b) {
  let best = PALETTE[0];
  let least = Infinity;
  for (const colour of PALETTE) {
    if (colour[0] === GREEN && g <= b) continue; // a mix of ink and sky is near green, but isn't green
    const distance = (colour[1] - r) ** 2 + (colour[2] - g) ** 2 + (colour[3] - b) ** 2;
    if (distance < least) [best, least] = [colour, distance];
  }
  return best[0];
}

// The first part of the home page. The headline is made of dots, and scrolling turns the same dots
// into the four steps of a deploy.
export default function HeroMatrix() {
  const trackRef = useRef(null);
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const titleRef = useRef(null);
  const pictureRef = useRef(null);
  const fieldRef = useRef(null); // lets the effects below talk to the running canvas
  const [scene, setScene] = useState(0); // 0 is the headline, then STORY
  const [url, setUrl] = useState('');
  const [ready, setReady] = useState(false);
  const name = repoName(url).slice(0, 14);

  useEffect(() => {
    function onScroll() {
      const track = trackRef.current;
      const done = -track.getBoundingClientRect().top / (track.offsetHeight - window.innerHeight);
      setScene(Math.max(0, Math.min(STORY.length, Math.floor(done * (STORY.length + 1)))));
    }
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const field = { scene: 0, name: '', build, wake };
    let targets = [];
    let dots = [];
    let cell = 5;
    let mouse = null;
    let frame = 0;
    let last = 0;

    // A box on the page, measured in dots.
    function boxOf(element) {
      const outer = stage.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      return [box.left - outer.left, box.top - outer.top, box.width, box.height].map((v) => v / cell);
    }

    function build() {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      const narrow = width < 760;
      const scale = Math.min(window.devicePixelRatio, 2);
      cell = narrow ? 3 : 5;
      canvas.width = width * scale;
      canvas.height = height * scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      const cols = Math.ceil(width / cell);
      const rows = Math.ceil(height / cell);
      const font = getComputedStyle(document.body).fontFamily;
      const lines = field.name
        ? [field.name, 'goes live.']
        : narrow ? ['Paste', 'a repo.', 'Get a', 'live site.'] : ['Paste a repo.', 'Get a live site.'];

      const [x, y, w, h] = boxOf(titleRef.current);
      const [px, py, pw, ph] = boxOf(pictureRef.current);
      const zoom = Math.floor(Math.min(pw / 76, ph / 40) * 2) / 2; // half steps keep the edges sharp
      targets = [
        toDots(cols, rows, (small) => {
          small.fillStyle = WHITE;
          fitText(small, lines, font, x, y, w, h);
        }),
        ...STORY.map(({ draw }) => toDots(cols, rows, (small) => {
          small.translate(Math.round(px + (pw - 76 * zoom) / 2), Math.round(py + (ph - 40 * zoom) / 2));
          small.scale(zoom, zoom);
          draw(small, field.name || 'my-site', font);
        })),
      ];
      const count = Math.max(...targets.map((target) => target.length));
      dots = Array.from({ length: count }, (_, i) => dots[i] ?? {
        x: Math.random() * cols,
        y: rows + Math.random() * rows * 0.6, // the first ones rise from below
        speed: 3 + Math.random() * 6,
      });
      wake();
    }

    function tick(now) {
      const seconds = Math.min((now - last) / 1000, 0.05);
      last = now;
      const target = targets[field.scene];
      const size = cell * 0.74;
      const groups = new Map();
      let moving = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      dots.forEach((dot, i) => {
        // Pictures have fewer dots than the headline: the extra ones share a place.
        // Multiply first, or rounding skips some places.
        const to = target[Math.floor((i * target.length) / dots.length)];
        let { x, y } = to;
        if (mouse) {
          const dx = x * cell - mouse.x;
          const dy = y * cell - mouse.y;
          const distance = Math.hypot(dx, dy) || 1;
          if (distance < REACH) {
            const push = ((1 - distance / REACH) ** 2 * 46) / cell;
            x += (dx / distance) * push;
            y += (dy / distance) * push;
          }
        }
        const ease = still ? 1 : 1 - Math.exp(-seconds * dot.speed);
        dot.x += (x - dot.x) * ease;
        dot.y += (y - dot.y) * ease;
        if (Math.abs(x - dot.x) + Math.abs(y - dot.y) > 0.02) moving = true;
        if (!groups.has(to.colour)) groups.set(to.colour, []);
        groups.get(to.colour).push(dot);
      });
      for (const [colour, group] of groups) {
        ctx.fillStyle = colour;
        for (const dot of group) ctx.fillRect(dot.x * cell, dot.y * cell, size, size);
      }
      frame = moving ? requestAnimationFrame(tick) : 0; // everything has arrived: rest until something changes
    }

    function wake() {
      if (frame || !targets.length) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }

    function onMove(event) {
      if (still || event.pointerType !== 'mouse') return;
      const box = stage.getBoundingClientRect();
      mouse = { x: event.clientX - box.left, y: event.clientY - box.top };
      wake();
    }
    function onLeave() {
      mouse = null;
      wake();
    }

    fieldRef.current = field;
    const observer = new ResizeObserver(build);
    // The letters are copied from the page's font, so wait until it's there.
    let active = true;
    document.fonts.ready.then(() => {
      if (!active) return;
      observer.observe(stage);
      setReady(true);
    });
    stage.addEventListener('pointermove', onMove);
    stage.addEventListener('pointerleave', onLeave);
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      stage.removeEventListener('pointermove', onMove);
      stage.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  useEffect(() => {
    fieldRef.current.scene = scene;
    fieldRef.current.wake();
  }, [scene]);

  useEffect(() => {
    if (fieldRef.current.name === name) return;
    fieldRef.current.name = name;
    fieldRef.current.build();
  }, [name]);

  return (
    <div className="story" ref={trackRef}>
      <div className={`stage scene-${scene} ${ready ? 'ready' : ''}`} ref={stageRef}>
        <div className="sea stage-wave"><Wave /></div>
        <canvas ref={canvasRef} aria-hidden="true" />

        <nav className="nav" aria-label="Main">
          <Link className="brand" href="/">{APP_NAME}</Link>
          <div>
            <Link href="/projects">Projects</Link>
            <Link href="/workspace">Workspace</Link>
            <Link className="btn btn-light btn-small" href="/new">New project</Link>
          </div>
        </nav>

        <div className="stage-intro" inert={scene !== 0}>
          <h1 ref={titleRef}>Paste a repo. Get a live site.</h1>
          <div className="stage-start">
            <p className="lede">
              {ONLINE
                ? 'Try it here: your site is built in this browser tab. Run Kdeploy on your own machine for web addresses, versions and rollback.'
                : 'Your project is built in its own container, on your own machine, and opens at its own address.'}
            </p>
            {/* Opens /new with the address filled in, so it works before any JavaScript has loaded. */}
            <form action="/new" className="repo-form">
              <label htmlFor="hero-repo">Git repository address</label>
              <input
                id="hero-repo"
                name="repo"
                type="url"
                required
                placeholder="https://github.com/you/my-site"
                autoComplete="off"
                spellCheck={false}
                value={url}
                onChange={(event) => setUrl(event.target.value)}
              />
              <button className="btn btn-light">Deploy</button>
            </form>
          </div>
        </div>

        <div className="stage-picture" ref={pictureRef} aria-hidden="true" />
        <ol className="stage-steps">
          {STORY.map(({ title, text }, index) => (
            <li key={title} className={index + 1 === scene ? 'now' : undefined}>
              <h2>{title}</h2>
              <p>{text}</p>
            </li>
          ))}
        </ol>
        <HeroCodeBlock scene={scene - 1} name={name || 'my-site'} />
      </div>
    </div>
  );
}
