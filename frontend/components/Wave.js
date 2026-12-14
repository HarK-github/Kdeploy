'use client';

import { useEffect, useRef } from 'react';

const CELL = 5;
const REACH = 120;
const HEIGHT = 9;
const RING_SPEED = 420;
const RING_LIFE = 1.3;

export default function Wave({ flip = false, interactive = true }) {
  const boxRef = useRef(null);
  const dotCanvasRef = useRef(null);
  const liftCanvasRef = useRef(null);

  useEffect(() => {
    const box = boxRef.current;
    const canvas = dotCanvasRef.current;
    const liftCanvas = liftCanvasRef.current;

    const area = box.parentElement;
    const ctx = canvas.getContext('2d');
    const liftCtx = liftCanvas.getContext('2d');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');

    let cols = 0;
    let rows = 0;
    let grain = null;
    let image = null;
    let pixels = null; // the same image, one 32-bit number per dot
    let colours = null;
    let visible = true;
    let last = 0;

    let lift = new Float32Array(0);
    let shades = [];
    let mouse = null;
    let rings = [];
    let moving = false;
    let before = 0;
    let rafId = 0;

    function draw(time) {
      pixels.fill(0);
      for (let x = 0; x < cols; x++) {
        const u = x / cols;
        const edge =
          0.6 +
          0.2 * Math.sin(Math.PI * (u * 0.85 + 0.12)) +
          0.025 * Math.sin(u * 7 + time) +
          0.015 * Math.sin(u * 15 - time * 0.7);
        for (let y = 0; y < rows; y++) {
          const i = y * cols + x;
          if ((edge - y / rows) / 0.32 + 0.5 >= grain[i]) pixels[i] = colours[y];
        }
      }
      ctx.putImageData(image, 0, 0);
    }

    function resizeLift() {
      const scale = window.devicePixelRatio;
      liftCanvas.width = box.clientWidth * scale;
      liftCanvas.height = box.clientHeight * scale;
      liftCanvas.style.width = `${box.clientWidth}px`;
      liftCanvas.style.height = `${box.clientHeight}px`;
      liftCtx.setTransform(scale, 0, 0, scale, 0, 0);
      lift = new Float32Array(cols * rows);
      shades = [];
    }

    function shade(row, level) {
      const key = row * 17 + level;
      if (!shades[key]) {
        const v = row / rows;
        const h = level / 16;
        const mix = (from, to) => Math.round(from + (to - from) * h);
        shades[key] = `rgb(${mix(23 + 40 * v, 205)}, ${mix(63 + 60 * v, 222)}, ${mix(196 + 59 * v, 255)})`;
      }
      return shades[key];
    }

    function drawLift(now) {
      const seconds = Math.min((now - before) / 1000, 0.05);
      before = now;
      if (!moving) return;
      const rise = 1 - Math.exp(-seconds * 16);
      const settle = 1 - Math.exp(-seconds * 5);
      rings = rings.filter((ring) => now - ring.start < RING_LIFE * 1000);
      const waves = rings.map(({ x, y, start }) => {
        const age = Math.max(0, now - start) / 1000;
        return { x, y, radius: age * RING_SPEED, power: 1 - age / RING_LIFE };
      });
      moving = Boolean(mouse || rings.length);
      liftCtx.clearRect(0, 0, box.clientWidth, box.clientHeight);
      liftCtx.fillStyle = '#080b14';
      const raised = [];

      for (let i = 0; i < lift.length; i++) {
        const x = (i % cols) * CELL;
        const y = Math.floor(i / cols) * CELL;
        let target = 0;
        if (mouse) {
          const near = 1 - Math.hypot(x - mouse.x, y - mouse.y) / REACH;
          if (near > 0) target = near * near * (3 - 2 * near);
        }
        for (const wave of waves) {
          const near = 1 - Math.abs(Math.hypot(x - wave.x, y - wave.y) - wave.radius) / 45;
          if (near > 0) target = Math.max(target, near * wave.power);
        }
        lift[i] += (target - lift[i]) * (target > lift[i] ? rise : settle);
        const h = lift[i];
        if (h < 0.01) {
          lift[i] = 0;
          continue;
        }
        moving = true;
        if (!pixels[i]) continue;
        liftCtx.fillRect(x, y, CELL, CELL);
        raised.push(i);
      }

      for (const i of raised) {
        const h = lift[i];
        const row = Math.floor(i / cols);
        const size = 3.7 + 1.6 * h;
        const inset = (3.7 - size) / 2;
        liftCtx.fillStyle = shade(row, Math.round(h * 16));
        liftCtx.fillRect(
          (i % cols) * CELL + inset,
          row * CELL + inset + (flip ? h : -h) * HEIGHT,
          size,
          size
        );
      }
    }

    function toLocal(event) {
      const rect = box.getBoundingClientRect();
      return {
        x: event.clientX - rect.left,
        y: flip ? rect.bottom - event.clientY : event.clientY - rect.top,
      };
    }

    const onPointerMove = (event) => {
      if (event.pointerType === 'touch') return;
      mouse = toLocal(event);
      moving = true;
    };
    const onPointerLeave = () => {
      mouse = null;
    };
    const onClick = (event) => {
      if (!event.detail) return; // keyboard clicks have no position
      rings.push({ ...toLocal(event), start: performance.now() });
      moving = true;
    };

    if (interactive) {
      area.addEventListener('pointermove', onPointerMove);
      area.addEventListener('pointerleave', onPointerLeave);
      area.addEventListener('click', onClick);
    }

    const ro = new ResizeObserver(() => {
      cols = canvas.width = Math.max(1, Math.ceil(box.clientWidth / CELL));
      rows = canvas.height = Math.max(1, Math.ceil(box.clientHeight / CELL));
      canvas.style.width = `${cols * CELL}px`;
      canvas.style.height = `${rows * CELL}px`;
      grain = Float32Array.from({ length: cols * rows }, Math.random);
      image = ctx.createImageData(cols, rows);
      pixels = new Uint32Array(image.data.buffer);
      colours = Uint32Array.from({ length: rows }, (_, y) => {
        const v = y / rows;
        return (255 << 24) | ((196 + 59 * v) << 16) | ((63 + 60 * v) << 8) | (23 + 40 * v); // stored as ABGR
      });
      draw(last / 1600);
      if (interactive) resizeLift();
    });
    ro.observe(box);

    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
    });
    io.observe(box);

    const tick = (now) => {
      if (visible && pixels && !still.matches) {
        if (now - last > 60) draw((last = now) / 1600);
        if (interactive) drawLift(now);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      io.disconnect();
      if (interactive) {
        area.removeEventListener('pointermove', onPointerMove);
        area.removeEventListener('pointerleave', onPointerLeave);
        area.removeEventListener('click', onClick);
      }
    };
  }, [flip, interactive]);

  return (
    <div ref={boxRef} className={flip ? 'wave flip' : 'wave'} aria-hidden="true">
      <canvas ref={dotCanvasRef} />
      <canvas ref={liftCanvasRef} />
    </div>
  );
}
