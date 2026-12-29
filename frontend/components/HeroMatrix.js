'use client';

import { useEffect, useRef, useState } from 'react';
import HeroCodeBlock from '@/components/HeroCodeBlock';

const COLS = 76;
const ROWS = 40;
const WHITE = '#ffffff';
const SKY = '#8fb0ff';
const BLUE = '#2b62f6';
const LIVE = '#6fdba0';

// Each scene is drawn once, very small, and every pixel of it becomes a dot.
const SCENES = [
  { name: 'Your repository', time: 2600, draw: drawRepo },
  { name: 'Its own container', time: 3000, draw: drawContainer },
  { name: 'Finished files', time: 2600, draw: drawFiles },
  { name: 'A live site', time: 5200, draw: drawSite },
];

function drawRepo(ctx) {
  ctx.strokeStyle = SKY;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(26, 6);
  ctx.lineTo(26, 34);
  ctx.moveTo(26, 27);
  ctx.bezierCurveTo(26, 18, 50, 24, 50, 13);
  ctx.stroke();
  for (const [x, y, colour] of [[26, 6, WHITE], [26, 34, WHITE], [50, 10, BLUE], [26, 27, WHITE]]) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, 7);
    ctx.fill();
  }
}

function drawContainer(ctx) {
  ctx.fillStyle = BLUE;
  ctx.fillRect(12, 11, 52, 22);
  ctx.fillStyle = SKY;
  ctx.fillRect(12, 9, 52, 2);
  ctx.fillRect(12, 33, 52, 2);
  ctx.fillStyle = WHITE;
  for (let x = 17; x < 62; x += 6) ctx.fillRect(x, 14, 2, 16);
}

function drawFiles(ctx) {
  [[14, 11, BLUE], [27, 7, SKY], [40, 3, WHITE]].forEach(([x, y, colour]) => {
    ctx.clearRect(x - 1, y - 1, 24, 30);
    ctx.fillStyle = colour;
    ctx.fillRect(x, y, 22, 28);
    ctx.clearRect(x + 16, y, 6, 6);
    for (let line = 0; line < 4; line++) ctx.clearRect(x + 4, y + 10 + line * 4, line === 3 ? 8 : 14, 1);
  });
}

function drawSite(ctx) {
  ctx.fillStyle = SKY;
  ctx.fillRect(4, 1, 68, 38);
  ctx.clearRect(5, 6, 66, 32);
  ctx.fillStyle = BLUE;
  ctx.fillRect(7, 3, 2, 1);
  ctx.fillRect(10, 3, 2, 1);
  ctx.fillRect(22, 3, 34, 1);
  ctx.fillStyle = WHITE;
  ctx.fillRect(9, 11, 26, 4);
  ctx.fillRect(9, 17, 19, 4);
  ctx.fillStyle = SKY;
  ctx.fillRect(9, 24, 23, 1);
  ctx.fillRect(9, 26, 17, 1);
  ctx.fillStyle = LIVE;
  ctx.fillRect(9, 30, 12, 4);
  ctx.fillStyle = BLUE;
  ctx.fillRect(41, 10, 26, 25);
  ctx.fillStyle = WHITE;
  ctx.beginPath();
  ctx.arc(60, 16, 3, 0, 7);
  ctx.fill();
  ctx.fillStyle = SKY;
  ctx.beginPath();
  ctx.moveTo(41, 35);
  ctx.lineTo(50, 21);
  ctx.lineTo(56, 29);
  ctx.lineTo(60, 25);
  ctx.lineTo(67, 35);
  ctx.fill();
}

function toDots(draw) {
  const small = document.createElement('canvas');
  small.width = COLS;
  small.height = ROWS;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  draw(ctx);
  const { data } = ctx.getImageData(0, 0, COLS, ROWS);
  const dots = [];
  // Column by column, so a dot travels to roughly the same side of the next scene.
  for (let x = 0; x < COLS; x++) {
    for (let y = 0; y < ROWS; y++) {
      const i = (y * COLS + x) * 4;
      if (data[i + 3] > 120) dots.push({ x, y, colour: `rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})` });
    }
  }
  return dots;
}

// The story of a deploy: the same dots become a repository, a container, files and a website.
export default function HeroMatrix() {
  const canvasRef = useRef(null);
  const [scene, setScene] = useState(0);
  const sceneRef = useRef(0);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setScene(SCENES.length - 1);
      return;
    }
    const timer = setTimeout(() => setScene((scene + 1) % SCENES.length), SCENES[scene].time);
    return () => clearTimeout(timer);
  }, [scene]);

  useEffect(() => {
    sceneRef.current = scene;
  }, [scene]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const targets = SCENES.map(({ draw }) => toDots(draw));
    const count = Math.max(...targets.map((dots) => dots.length));
    const dots = Array.from({ length: count }, () => ({
      x: Math.random() * COLS,
      y: Math.random() * ROWS,
      speed: 3.5 + Math.random() * 5,
    }));
    let frame = 0;
    let last = performance.now();

    function tick(now) {
      const seconds = Math.min((now - last) / 1000, 0.05);
      last = now;
      const cell = canvas.width / COLS;
      const target = still ? targets.at(-1) : targets[sceneRef.current];
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(143, 176, 255, .1)';
      for (let x = 0; x < COLS; x++) for (let y = 0; y < ROWS; y++) ctx.fillRect(x * cell, y * cell, cell * 0.62, cell * 0.62);
      dots.forEach((dot, i) => {
        // Scenes have different numbers of dots: the extra ones share a place. Multiply first, or rounding skips some.
        const to = target[Math.floor((i * target.length) / count)];
        const ease = still ? 1 : 1 - Math.exp(-seconds * dot.speed);
        dot.x += (to.x - dot.x) * ease;
        dot.y += (to.y - dot.y) * ease;
        ctx.fillStyle = to.colour;
        ctx.fillRect(dot.x * cell, dot.y * cell, cell * 0.74, cell * 0.74);
      });
      if (!still) frame = requestAnimationFrame(tick);
    }

    const resize = new ResizeObserver(() => {
      canvas.width = canvas.clientWidth * window.devicePixelRatio;
      canvas.height = (canvas.width * ROWS) / COLS;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(tick);
    });
    resize.observe(canvas);
    // Nobody sees it further down the page, so stop drawing there.
    const seen = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry.isIntersecting) frame = requestAnimationFrame(tick);
    });
    seen.observe(canvas);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      seen.disconnect();
    };
  }, []);

  return (
    <div className="hero-scene" role="img" aria-label="A repository turns into a container, then files, then a live website.">
      <canvas ref={canvasRef} />
      <ol className="hero-steps" aria-hidden="true">
        {SCENES.map(({ name }, index) => (
          <li key={name} className={index === scene ? 'now' : index < scene ? 'done' : undefined}>{name}</li>
        ))}
      </ol>
      <HeroCodeBlock scene={scene} />
    </div>
  );
}
