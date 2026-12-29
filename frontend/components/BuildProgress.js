'use client';

import { useEffect, useRef } from 'react';
import SpeederLoader from '@/components/SpeederLoader';
import { PIPELINE_STEPS } from '@/lib/architecture';

const CELL = 5;

// A bar that fills as the build moves on and is made of the site's dots. Only the dots at its front move. activeStep is -1 before it starts.
// times: how long each finished step took, as text.
export default function BuildProgress({ activeStep, status, times = [] }) {
  const bandRef = useRef(null);
  const canvasRef = useRef(null);
  const frontRef = useRef(0); // where the fill ends, from 0 to 1; kept so it glides between steps

  const failed = status === 'FAIL';
  const running = status === 'QUEUED' || status === 'INPROGRESS';
  const target = status === 'READY' ? 1.2 : Math.max(0.04, (activeStep + 0.5) / PIPELINE_STEPS.length);

  useEffect(() => {
    const band = bandRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let cols = 0;
    let rows = 0;
    let grain = [];
    let last = 0;
    let frame = 0;

    function draw(time) {
      ctx.clearRect(0, 0, cols, rows);
      const front = frontRef.current;
      band.style.setProperty('--front', `${Math.min(front, 1) * 100}%`);
      for (let x = 0; x < cols; x++) {
        // 1 or more: every dot is there and stays still. Below 1, at the front, they scatter.
        const density = (front + 0.1 - x / cols) / 0.14;
        if (density <= 0) break;
        for (let y = 0; y < rows; y++) {
          if ((grain[y * cols + x] + time * 0.12) % 1 > density) continue;
          const v = y / rows;
          ctx.fillStyle = failed && density < 1 ? '#ff8d85' : `rgb(${23 + 40 * v}, ${63 + 60 * v}, ${196 + 59 * v})`;
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }

    function tick(now) {
      if (now - last > 60) {
        const ease = still ? 1 : 1 - Math.exp((last - now) / 350);
        last = now;
        frontRef.current += (target - frontRef.current) * ease;
        draw(now / 700);
      }
      if (!still && (running || Math.abs(target - frontRef.current) > 0.002)) frame = requestAnimationFrame(tick);
    }

    const observer = new ResizeObserver(() => {
      cols = canvas.width = Math.max(1, Math.ceil(band.clientWidth / CELL));
      rows = canvas.height = Math.max(1, Math.ceil(band.clientHeight / CELL));
      canvas.style.width = `${cols * CELL}px`;
      canvas.style.height = `${rows * CELL}px`;
      grain = Float32Array.from({ length: cols * rows }, Math.random);
      cancelAnimationFrame(frame);
      last = performance.now() - 61; // draw on the next frame
      frame = requestAnimationFrame(tick);
    });
    observer.observe(band);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [target, running, failed]);

  function stepClass(index) {
    if (status === 'READY' || index < activeStep) return 'done';
    if (index === activeStep) return failed ? 'bad' : 'now';
    return undefined;
  }

  return (
    <div className="progress">
      <div className="progress-band" ref={bandRef} aria-hidden="true">
        <canvas ref={canvasRef} />
        {running && <SpeederLoader label="" />}
      </div>
      <ol aria-label="Deployment pipeline">
        {PIPELINE_STEPS.map((step, index) => (
          <li key={step.title} className={stepClass(index)} aria-current={index === activeStep && running ? 'step' : undefined}>
            <h3>{step.title}</h3>
            <p>{times[index] || step.text}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
