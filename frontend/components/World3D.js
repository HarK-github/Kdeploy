'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS3DObject, CSS3DRenderer } from 'three/examples/jsm/renderers/CSS3DRenderer.js';
import { formatBytes, siteHost, siteUrl, timeAgo } from '@/lib/api';
import { PARTS, repoSlug, STEP_PART } from '@/lib/architecture';
import { createSea } from '@/lib/sea';
import { POOL, SCREEN, shapes } from '@/lib/voxels';

const CUBE = 0.2; // the size of one cube in the scene
const PAGE_WIDTH = 1280; // the live site is laid out this wide, then scaled down to the screen
const AMBER = 0xf2c063;
const GREEN = 0x6fdba0;
const RED = 0xff6f66;

const IDS = ['repo', 'build', 'files', 'domain', 'site'];
// Where the parts stand. On a tall screen the road runs away from you instead of across.
const WIDE = { repo: [-9.6, -2.2], build: [-5.2, 2.4], files: [-0.6, -2.4], domain: [3.6, 2.6], site: [8.4, -1.6] };
const TALL = { repo: [-2.4, 9.5], build: [2, 6], files: [-2.4, 1.8], domain: [2.6, -2], site: [-0.4, -8] };
const TURN = { repo: 0.3, build: 0.5, files: 0.35, domain: 0, site: 0.12 };
const LABEL_HEIGHT = { repo: 4.4, build: 2.9, files: 3.4, domain: 3.7, site: 3.6 }; // the site's label sits in its title bar
// The direction the camera looks from.
const VIEW = {
  all: [0.24, 0.52, 0.82],
  repo: [0.1, 0.35, 0.93],
  build: [0.2, 0.72, 0.68],
  files: [0.35, 0.62, 0.7],
  domain: [0, 0.34, 0.94],
  site: [0.12, 0.2, 0.97],
};
// The roads that are busy in each step: 0 is from the repository to the build, 3 from the domain to the site.
const STEP_ROADS = { 0: [0], 3: [1], 4: [2, 3] };

function getLabelText(id, project) {
  if (id === 'repo') return repoSlug(project.gitURL);
  if (id === 'site') return project.browser ? 'Preview' : siteHost(project.subDomain);
  return PARTS.find((part) => part.id === id).name;
}

const tooltip = ({ file, version }) =>
  file
    ? `${file.path}, ${formatBytes(file.size)}`
    : [version.commitSha?.slice(0, 7), timeAgo(version.createdAt)].filter(Boolean).join(', ');

// The page on the screen: the built preview, an older version, or the live site.
function pageOf(project, shown) {
  if (project.preview) return { key: 'preview', srcDoc: project.preview, sandbox: 'allow-scripts' };
  if (project.browser || !project.live) return null;
  const old = shown?.available && shown.id !== project.liveDeploymentId;
  // The live address stays the same between versions, so the key makes the frame load it again.
  return {
    key: old ? shown.id : `live ${project.liveDeploymentId}`,
    src: siteUrl(old ? shown.id : project.subDomain),
    sandbox: 'allow-scripts allow-same-origin',
  };
}

// The workspace as a world made of cubes. It moves all the time, so it's only loaded when someone asks for it.
export default function World3D({ selected, buildStep, project, busy, logs, onSelect, onMakeLive }) {
  const [pickedId, setPickedId] = useState(null); // the version on the screen; null means the live one
  const versions = useMemo(() => project.Deployment.filter((d) => d.available), [project.Deployment]);
  const liveVersion = versions.find((d) => d.id === project.liveDeploymentId);
  const shown = (!busy && versions.find((d) => d.id === pickedId)) || liveVersion;
  const logLines = busy ? logs.trim().split('\n') : [];
  const lines = logLines.length; // how much the running build has printed
  const lastLine = logLines.at(-1);

  useEffect(() => setPickedId(null), [project.liveDeploymentId]);

  const holderRef = useRef(null);
  const canvasRef = useRef(null);
  const labelsRef = useRef(null);
  const tipRef = useRef(null);
  const controlRef = useRef(null);
  const sceneRef = useRef(null); // lets the effects below talk to the running scene
  const [webglReady, setWebglReady] = useState(true);
  const [screenElement, setScreenElement] = useState(null);

  const propsRef = useRef(null);
  propsRef.current = { selected, buildStep, project, versions, shown, lines, lastLine, onSelect, onPickVersion: setPickedId };

  useEffect(() => {
    const holder = holderRef.current;
    const canvas = canvasRef.current;
    const tip = tipRef.current;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch {
      setWebglReady(false);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1));
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 140);
    camera.position.set(-4, 5, 34); // the first move glides in from here

    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x16224a, 2.1));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(5, 10, 8);
    scene.add(sun);

    const sea = createSea(window.innerWidth < 760 ? 0.42 : 0.35);
    scene.add(sea.mesh);

    // All parts share one mesh. Each cube flies to its goal, wherever that is at the moment.
    const total = Object.values(POOL).reduce((sum, count) => sum + count, 0);
    const cubes = Array.from({ length: total }, () => ({
      position: new THREE.Vector3((Math.random() - 0.5) * 40, -0.5, (Math.random() - 0.5) * 26),
      size: 0,
      speed: 2.5 + Math.random() * 5,
      goal: null,
    }));
    const mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(CUBE * 0.86, CUBE * 0.86, CUBE * 0.86),
      new THREE.MeshLambertMaterial(),
      total
    );
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(total * 3), 3);
    mesh.frustumCulled = false;
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 100); // the cubes move, so don't measure it once
    scene.add(mesh);

    // The live site is a real page behind the canvas. An invisible plane cuts a hole in the canvas for it,
    // so cubes in front of the screen still cover the page.
    const page = document.createElement('div');
    page.className = 'space-page';
    const pageScale = (SCREEN.width * CUBE) / PAGE_WIDTH;
    page.style.width = `${PAGE_WIDTH}px`;
    page.style.height = `${(SCREEN.height * CUBE) / pageScale}px`;
    const pageRenderer = new CSS3DRenderer();
    pageRenderer.domElement.className = 'space-pages';
    holder.prepend(pageRenderer.domElement);
    const screen = new THREE.Group();
    const pageObject = new CSS3DObject(page);
    pageObject.scale.setScalar(pageScale);
    const hole = new THREE.Mesh(
      new THREE.PlaneGeometry(SCREEN.width * CUBE, SCREEN.height * CUBE),
      new THREE.MeshBasicMaterial({ color: 0, opacity: 0, blending: THREE.NoBlending })
    );
    screen.add(pageObject, hole);
    scene.add(screen);
    setScreenElement(page);

    const stations = {};
    const labels = {};
    labelsRef.current.replaceChildren();
    for (const id of IDS) {
      stations[id] = new THREE.Vector3();
      labels[id] = document.createElement('span');
      labelsRef.current.append(labels[id]);
    }
    let tall = null;
    function placeStations() {
      for (const [id, [x, z]] of Object.entries(tall ? TALL : WIDE)) stations[id].set(x, 0, z);
      screen.position.copy(stations.site);
    }

    const color = new THREE.Color();
    const partOf = []; // which part a cube belongs to
    for (const id of IDS) for (let i = 0; i < POOL[id]; i++) partOf.push(id);

    let known = {};
    let lastRing = 0;

    // Gives every cube its goal. Runs when the project or the build changes, not on every frame.
    function rebuild() {
      const now = propsRef.current;
      const parts = shapes({ ...now, working: STEP_PART[now.buildStep] });
      let index = 0;
      for (const id of IDS) {
        for (let i = 0; i < POOL[id]; i++, index++) {
          const goal = parts[id][i] ?? null;
          cubes[index].goal = goal && { ...goal, color: color.set(goal.color).toArray() };
        }
      }
      for (const id of IDS) {
        const text = getLabelText(id, now.project);
        const line = id === 'build' && now.lines > 0 ? now.lastLine : '';
        labels[id].replaceChildren(text);
        if (line) labels[id].append(Object.assign(document.createElement('small'), { textContent: line }));
        labels[id].halfWidth = labels[id].offsetWidth / 2;
      }

      const { project: { id, status, liveDeploymentId: live } } = now;
      if (known.id && known.id !== id) {
        // Another project: throw everything up and let it come down as the new one.
        for (const cube of cubes) cube.position.add(point.set(Math.random() - 0.5, Math.random() * 1.4, Math.random() - 0.5).multiplyScalar(5));
      } else if (known.id && !still.matches) {
        if (status !== known.status && status === 'FAIL') sea.ring(stations.build, RED);
        if (live !== known.live || (status !== known.status && status === 'READY')) sea.ring(stations.site, GREEN);
        if (now.lines > known.lines && performance.now() - lastRing > 500) {
          lastRing = performance.now();
          sea.ring(stations[STEP_PART[now.buildStep]] ?? stations.build, AMBER, 0.45);
        }
      }
      known = { id, status, live, lines: now.lines };
    }

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.minPolarAngle = 0.15;
    controls.maxPolarAngle = 1.45;
    canvas.style.touchAction = 'pan-y';

    let focusing = true;
    let lastSelected = propsRef.current.selected;
    const onControlStart = () => { focusing = false; };
    controls.addEventListener('start', onControlStart);

    const ray = new THREE.Raycaster();
    const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    const pointer = new THREE.Vector2();
    const point = new THREE.Vector3();
    let drag = null;
    let hovered = null;

    function aim(event) {
      const rect = canvas.getBoundingClientRect();
      pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((event.clientY - rect.top) / rect.height) * 2);
      ray.setFromCamera(pointer, camera);
    }

    // The part under the pointer, and what that cube stands for.
    function find() {
      const found = ray.intersectObjects([mesh, hole])[0];
      if (!found) return null;
      return found.object === hole ? { id: 'site' } : { id: partOf[found.instanceId], tag: cubes[found.instanceId].goal?.tag };
    }

    const onPointerDown = (event) => {
      aim(event);
      const found = find();
      if (!found || !ray.ray.intersectPlane(ground, hit)) return;
      drag = { ...found, grab: stations[found.id].clone().sub(hit), x: event.clientX, y: event.clientY, moved: false };
      controls.enabled = false;
      canvas.setPointerCapture(event.pointerId);
    };

    const onPointerMove = (event) => {
      aim(event);
      const onGround = ray.ray.intersectPlane(ground, hit);
      if (onGround && event.pointerType === 'mouse') sea.uniforms.pointer.value.set(hit.x, hit.z, 1);
      if (!drag) {
        hovered = event.pointerType === 'mouse' && !event.buttons ? find() : null;
        canvas.style.cursor = hovered ? 'pointer' : '';
        tip.hidden = !hovered?.tag;
        if (hovered?.tag) {
          tip.textContent = tooltip(hovered.tag);
          tip.style.transform = `translate(${event.clientX}px, ${event.clientY}px) translate(${event.clientX > innerWidth / 2 ? '-100%' : '0'}, -140%)`;
        }
        return;
      }
      tip.hidden = true;
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 4) drag.moved = true;
      if (!drag.moved || !onGround) return;
      focusing = false;
      stations[drag.id].x = THREE.MathUtils.clamp(hit.x + drag.grab.x, -14, 14);
      stations[drag.id].z = THREE.MathUtils.clamp(hit.z + drag.grab.z, -11, 11);
    };

    const drop = (event) => {
      if (drag && !drag.moved && event.type === 'pointerup') {
        propsRef.current.onSelect?.(drag.id);
        if (drag.tag?.version) propsRef.current.onPickVersion?.(drag.tag.version.id);
      }
      drag = null;
      controls.enabled = true;
    };

    const onPointerLeave = () => {
      hovered = null;
      tip.hidden = true;
      sea.uniforms.pointer.value.z = 0;
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', drop);
    canvas.addEventListener('pointercancel', drop);
    canvas.addEventListener('pointerleave', onPointerLeave);

    function zoom(amount) {
      focusing = false;
      const offset = camera.position.clone().sub(controls.target);
      offset.setLength(THREE.MathUtils.clamp(offset.length() * amount, 5, 48));
      camera.position.copy(controls.target).add(offset);
    }

    controlRef.current = {
      zoomIn: () => zoom(0.8),
      zoomOut: () => zoom(1.25),
      reset: () => {
        placeStations();
        propsRef.current.onSelect?.('all');
        focusing = true;
      },
    };

    const ro = new ResizeObserver(() => {
      const width = holder.clientWidth;
      const height = holder.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      pageRenderer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      if (tall !== camera.aspect < 0.9) {
        tall = !tall;
        placeStations();
      }
      focusing = true;
    });
    tall = holder.clientWidth / holder.clientHeight < 0.9;
    placeStations();
    ro.observe(holder);
    rebuild();
    sceneRef.current = { rebuild };

    const goal = new THREE.Vector3();
    const offset = new THREE.Vector3();
    const direction = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const matrices = mesh.instanceMatrix.array;
    const colors = mesh.instanceColor.array;
    const started = performance.now();
    let before = started;

    function draw(now) {
      if (now - before < 30) return; // 30 pictures a second is enough here and half the work
      const seconds = Math.min((now - before) / 1000, 0.05);
      const clock = (now - started) / 1000;
      before = now;
      const { selected: part, buildStep: step, project: { live } } = propsRef.current;
      const easeTo = (speed) => (still.matches ? 1 : 1 - Math.exp(-seconds * speed));

      if (part !== lastSelected) {
        lastSelected = part;
        focusing = true;
        hovered = null;
        tip.hidden = true;
      }
      if (focusing) {
        const ease = easeTo(2.6);
        const whole = part === 'all';
        // Far enough away to fit the width, also on a narrow screen.
        const halfWidth = whole ? (tall ? 6.4 : 13.4) : 3.6;
        const distance = Math.max(whole ? 25 : 12, halfWidth / (Math.tan((camera.fov * Math.PI) / 360) * camera.aspect));
        if (whole) goal.set(0, 0.6, 0);
        else goal.copy(stations[part]).setY(part === 'site' ? 2.2 : 1.4);
        direction.set(...(tall && part === 'site' ? [-0.42, 0.3, 0.86] : VIEW[part])).normalize(); // past the globe
        offset.copy(camera.position).sub(controls.target);
        const length = THREE.MathUtils.lerp(offset.length(), distance, ease);
        offset.normalize().lerp(direction, ease).setLength(length);
        controls.target.lerp(goal, ease);
        camera.position.copy(controls.target).add(offset);
        if (controls.target.distanceTo(goal) < 0.01 && offset.distanceTo(direction.multiplyScalar(distance)) < 0.03) focusing = false;
      }
      controls.update();

      const { uniforms } = sea;
      uniforms.clock.value = clock;
      uniforms.time.value = still.matches ? 0 : clock * 0.9;
      IDS.forEach((id, i) => uniforms.stations.value[i].set(stations[id].x, stations[id].z));
      for (let i = 0; i < 4; i++) uniforms.flow.value[i] = STEP_ROADS[step]?.includes(i) ? 1 : 0;
      if (part === 'all') uniforms.focus.value.z = 0;
      else uniforms.focus.value.set(stations[part].x, stations[part].z, 1);

      const working = STEP_PART[step];
      const pulse = still.matches ? 1.2 : 1.2 + 0.3 * Math.sin(now / 220);
      for (let i = 0; i < total; i++) {
        const cube = cubes[i];
        const id = partOf[i];
        const { goal: to, position } = cube;
        const ease = easeTo(cube.speed);
        cube.size += ((to ? to.size ?? 1 : 0) - cube.size) * ease;
        if (to) {
          point.set(to.x, to.y + 0.5, to.z).multiplyScalar(CUBE);
          point.applyAxisAngle(up, to.spin && !still.matches ? clock * to.spin : TURN[id]).add(stations[id]);
          position.lerp(point, ease);
          const bright = id === working ? pulse : id === part || id === hovered?.id ? 1.15 : 1;
          colors[i * 3] = to.color[0] * bright;
          colors[i * 3 + 1] = to.color[1] * bright;
          colors[i * 3 + 2] = to.color[2] * bright;
        }
        // The cubes never turn, so the matrix only needs a size and a place.
        const m = i * 16;
        matrices[m] = matrices[m + 5] = matrices[m + 10] = cube.size;
        matrices[m + 12] = position.x;
        matrices[m + 13] = position.y;
        matrices[m + 14] = position.z;
        matrices[m + 15] = 1;
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;

      screen.position.lerp(point.copy(stations.site).setY(SCREEN.middle * CUBE), easeTo(5));
      screen.rotation.y = TURN.site;
      screen.visible = hole.visible = pageObject.visible = Boolean(live && page.firstChild);

      renderer.render(scene, camera);
      pageRenderer.render(scene, camera);

      const w = holder.clientWidth;
      const h = holder.clientHeight;
      for (const id of IDS) {
        const label = labels[id];
        point.copy(stations[id]).setY(LABEL_HEIGHT[id]).project(camera);
        const room = Math.max(0, w / 2 - label.halfWidth - 12); // keeps it inside the window
        const x = w / 2 + THREE.MathUtils.clamp((point.x * w) / 2, -room, room);
        label.style.transform = `translate(${x}px, ${((1 - point.y) / 2) * h}px) translate(-50%, -100%)`;
        label.className = id === part ? 'on' : part === 'all' ? '' : 'off';
      }
    }
    // Scrolled out of view: stop completely.
    const seen = new IntersectionObserver(([entry]) => renderer.setAnimationLoop(entry.isIntersecting ? draw : null));
    seen.observe(holder);

    return () => {
      sceneRef.current = null;
      seen.disconnect();
      renderer.setAnimationLoop(null);
      ro.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', drop);
      canvas.removeEventListener('pointercancel', drop);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      pageRenderer.domElement.remove();
      scene.traverse((object) => {
        object.geometry?.dispose();
        object.material?.dispose();
      });
      mesh.dispose();
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.rebuild();
  }, [project, versions, shown, buildStep, lines]);

  const { key, ...frame } = pageOf(project, shown) ?? {};
  return (
    <div className="space-stage" ref={holderRef}>
      <p className="space-message" hidden={webglReady}>
        The 3D view needs WebGL enabled in your browser.
      </p>
      <canvas ref={canvasRef} aria-hidden="true" />
      <div id="labels" ref={labelsRef} aria-hidden="true" />
      <p className="space-tip" ref={tipRef} aria-hidden="true" hidden />
      {/* credentialless: our pages are cross-origin isolated, which blocks normal frames. */}
      {screenElement && key && createPortal(
        <iframe {...frame} key={key} title={`Preview of ${project.name}`} tabIndex={-1} credentialless />,
        screenElement
      )}

      {versions.length > 1 && !busy && (
        <div className="time-travel">
          <label htmlFor="version">
            {shown === liveVersion ? 'Live version' : "Visitors don't see this one"}
            <small>{shown && tooltip({ version: shown })}</small>
          </label>
          <input
            id="version"
            type="range"
            min={0}
            max={versions.length - 1}
            value={versions.length - 1 - versions.indexOf(shown)}
            aria-valuetext={shown && `Version from ${timeAgo(shown.createdAt)}`}
            onChange={(event) => {
              onSelect('site');
              setPickedId(versions[versions.length - 1 - event.target.value].id);
            }}
          />
          <button type="button" className="btn btn-small btn-light" disabled={shown === liveVersion} onClick={() => onMakeLive(shown)}>
            Make this live
          </button>
        </div>
      )}
      <div className="space-zoom">
        <button type="button" className="btn btn-small btn-soft" aria-label="Zoom out" onClick={() => controlRef.current?.zoomOut()}>&minus;</button>
        <button type="button" className="btn btn-small btn-soft" aria-label="Zoom in" onClick={() => controlRef.current?.zoomIn()}>+</button>
        <button type="button" className="btn btn-small btn-soft" onClick={() => controlRef.current?.reset()}>Reset</button>
      </div>
    </div>
  );
}
