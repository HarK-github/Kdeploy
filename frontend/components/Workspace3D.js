'use client';

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { siteHost } from '@/lib/api';
import { PARTS, repoSlug, STEP_PART } from '@/lib/architecture';

const BLUE = 0x2b62f6;
const SKY = 0x8fb0ff;
const PALE = 0xdbe5ff;
const NAVY = 0x22315f;
const GREEN = 0x6fdba0;
const AMBER = 0xf2c063;
const RED = 0xff6f66;

const LAYOUT = {
  repo: [-5.2, -1.6],
  build: [-2.4, 2.0],
  files: [0.6, -2.0],
  domain: [3.4, 1.8],
  site: [5.4, -1.4],
};

const LINK_DEFS = [
  ['repo', 'build', [0]],
  ['build', 'files', [3]],
  ['files', 'domain', [4]],
  ['domain', 'site', [4]],
];

const PUBLISH_PARTS = new Set(['files', 'domain', 'site']);

const box = (w, h, d) => new RoundedBoxGeometry(w, h, d, 3, Math.min(w, h, d) * 0.2);
const tube = (radius, height) => new THREE.CylinderGeometry(radius, radius, height, 40);

function addMesh(group, geometry, color, x, y, z) {
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ color, roughness: 0.45, emissive: color, emissiveIntensity: 0 })
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

const SHAPES = {
  repo(group) {
    addMesh(group, tube(0.05, 1.5), PALE, -0.3, 0.95, 0);
    for (const y of [0.25, 0.95, 1.65]) addMesh(group, new THREE.SphereGeometry(0.22, 24, 16), BLUE, -0.3, y, 0);
    addMesh(group, tube(0.05, 0.95), PALE, 0.07, 1.2, 0).rotation.z = -0.98;
    addMesh(group, new THREE.SphereGeometry(0.22, 24, 16), SKY, 0.45, 1.45, 0);
  },
  build(group) {
    addMesh(group, box(2.1, 1.1, 1.1), BLUE, 0, 0.55, 0);
    for (let x = -0.8; x <= 0.81; x += 0.32) addMesh(group, box(0.1, 0.9, 1.18), SKY, x, 0.55, 0);
  },
  files(group) {
    [
      [BLUE, 0.14, 0, 0, 0],
      [SKY, 0.42, 0.06, -0.04, 0.08],
      [PALE, 0.7, -0.04, 0.03, -0.06],
    ].forEach(([color, y, x, z, rot]) => {
      const sheet = addMesh(group, box(1.3, 0.12, 1.6), color, x, y, z);
      sheet.rotation.y = rot;
    });
  },
  domain(group) {
    addMesh(group, new THREE.SphereGeometry(0.75, 28, 20), BLUE, 0, 0.95, 0);
    addMesh(group, new THREE.TorusGeometry(0.92, 0.045, 12, 48), SKY, 0, 0.95, 0).rotation.x = Math.PI / 2;
    addMesh(group, new THREE.TorusGeometry(0.92, 0.045, 12, 48), PALE, 0, 0.95, 0).rotation.y = Math.PI / 4;
    addMesh(group, box(0.8, 0.12, 0.6), NAVY, 0, 0.06, 0);
  },
  site(group) {
    addMesh(group, box(1.9, 1.3, 0.12), PALE, 0, 0.95, 0);
    addMesh(group, box(1.7, 0.85, 0.04), BLUE, 0, 0.82, 0.07);
    [RED, AMBER, GREEN].forEach((color, i) =>
      addMesh(group, new THREE.SphereGeometry(0.05, 12, 8), color, -0.78 + i * 0.16, 1.42, 0.07)
    );
    addMesh(group, box(0.8, 0.1, 0.5), NAVY, 0, 0.05, 0);
  },
};

function getLabelText(id, project) {
  if (id === 'repo') return repoSlug(project.gitURL);
  if (id === 'site') return project.browser ? 'Preview' : siteHost(project.subDomain);
  return PARTS.find((part) => part.id === id).name;
}

export default function Workspace3D({ selected, buildStep, buildResult, project, onSelect, controlRef }) {
  const holderRef = useRef(null);
  const canvasRef = useRef(null);
  const labelsRef = useRef(null);
  const [webglReady, setWebglReady] = useState(true);

  const stateRef = useRef({ selected, buildStep, buildResult, project, onSelect });
  stateRef.current = { selected, buildStep, buildResult, project, onSelect };

  useEffect(() => {
    const holder = holderRef.current;
    const canvas = canvasRef.current;
    const labelContainer = labelsRef.current;
    if (!holder || !canvas || !labelContainer) return;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch {
      setWebglReady(false);
      return;
    }

    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 140);
    camera.position.set(6.5, 11.5, 19.5);

    scene.add(new THREE.HemisphereLight(0xcfdcff, 0x0f1422, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(5, 10, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12 });
    scene.add(sun);

    const dots = [];
    for (let x = -16; x <= 16; x += 0.5) {
      for (let z = -12; z <= 12; z += 0.5) {
        dots.push(x, 0, z);
      }
    }
    const dotGeometry = new THREE.BufferGeometry();
    dotGeometry.setAttribute('position', new THREE.Float32BufferAttribute(dots, 3));
    const dotMaterial = new THREE.PointsMaterial({ color: BLUE, size: 0.05, transparent: true, opacity: 0.6 });
    scene.add(new THREE.Points(dotGeometry, dotMaterial));

    const floorGeo = new THREE.PlaneGeometry(60, 60);
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.4 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.01;
    floor.receiveShadow = true;
    scene.add(floor);

    const groups = {};
    const labels = {};
    labelContainer.replaceChildren();
    for (const [id, [x, z]] of Object.entries(LAYOUT)) {
      const group = (groups[id] = new THREE.Group());
      group.userData.id = id;
      SHAPES[id](group);
      group.scale.setScalar(0.8);
      group.position.set(x, 0, z);
      scene.add(group);

      const span = document.createElement('span');
      span.textContent = getLabelText(id, stateRef.current.project);
      labelContainer.append(span);
      labels[id] = span;
    }

    const ringGeo = new THREE.RingGeometry(1.12, 1.18, 64);
    const ringMat = new THREE.MeshBasicMaterial({ color: SKY, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    scene.add(ring);

    const links = LINK_DEFS.map(([from, to, steps]) => {
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
        new THREE.LineBasicMaterial({ transparent: true })
      );
      line.frustumCulled = false;
      scene.add(line);
      const packets = [0, 1, 2].map(() => {
        const packet = new THREE.Mesh(
          new THREE.SphereGeometry(0.09, 12, 8),
          new THREE.MeshBasicMaterial({ color: AMBER })
        );
        scene.add(packet);
        return packet;
      });
      return { from, to, steps, line, packets };
    });

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.maxPolarAngle = 1.4;
    canvas.style.touchAction = 'pan-y';

    let focusing = true;
    let lastSelected = stateRef.current.selected;
    const onControlStart = () => { focusing = false; };
    controls.addEventListener('start', onControlStart);

    const ray = new THREE.Raycaster();
    const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    let drag = null;

    function aim(event) {
      const rect = canvas.getBoundingClientRect();
      ray.setFromCamera(
        new THREE.Vector2(
          ((event.clientX - rect.left) / rect.width) * 2 - 1,
          1 - ((event.clientY - rect.top) / rect.height) * 2
        ),
        camera
      );
    }

    const onPointerDown = (event) => {
      aim(event);
      const found = ray.intersectObjects(Object.values(groups))[0];
      if (!found || !ray.ray.intersectPlane(ground, hit)) return;
      const group = found.object.parent;
      drag = {
        group,
        grab: group.position.clone().sub(hit),
        x: event.clientX,
        y: event.clientY,
        moved: false,
      };
      controls.enabled = false;
      canvas.setPointerCapture(event.pointerId);
    };

    const onPointerMove = (event) => {
      if (!drag) return;
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 4) drag.moved = true;
      aim(event);
      if (!drag.moved || !ray.ray.intersectPlane(ground, hit)) return;
      focusing = false;
      drag.group.position.x = THREE.MathUtils.clamp(hit.x + drag.grab.x, -10, 10);
      drag.group.position.z = THREE.MathUtils.clamp(hit.z + drag.grab.z, -8, 8);
    };

    const drop = (event) => {
      if (drag && !drag.moved && event.type === 'pointerup') {
        stateRef.current.onSelect?.(drag.group.userData.id);
      }
      drag = null;
      controls.enabled = true;
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', drop);
    canvas.addEventListener('pointercancel', drop);

    function zoom(amount) {
      focusing = false;
      const offset = camera.position.clone().sub(controls.target);
      offset.setLength(THREE.MathUtils.clamp(offset.length() * amount, 6, 38));
      camera.position.copy(controls.target).add(offset);
    }

    if (controlRef) {
      controlRef.current = {
        zoomIn: () => zoom(0.8),
        zoomOut: () => zoom(1.25),
        reset: () => {
          for (const [id, [x, z]] of Object.entries(LAYOUT)) {
            groups[id].position.set(x, 0, z);
          }
          controls.target.set(0, -0.15, 0);
          camera.position.copy(controls.target).add(new THREE.Vector3(6.5, 11.5, 19.5));
          stateRef.current.onSelect?.('all');
          focusing = true;
        },
      };
    }

    const ro = new ResizeObserver(() => {
      const width = holder.clientWidth;
      const height = holder.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    });
    ro.observe(holder);

    const goal = new THREE.Vector3();
    const point = new THREE.Vector3();
    let before = 0;

    renderer.setAnimationLoop((now) => {
      const seconds = Math.min((now - before) / 1000, 0.05);
      before = now;
      if (document.hidden) return;

      const {
        selected: curSelected,
        buildStep: curStep,
        buildResult: curResult,
        project: curProject,
      } = stateRef.current;

      if (curSelected !== lastSelected) {
        lastSelected = curSelected;
        focusing = true;
      }
      if (focusing) {
        const ease = still.matches ? 1 : 1 - Math.exp(-seconds * 4);
        const whole = curSelected === 'all';
        const distance = (whole ? 23 : 13.5) * (camera.aspect < 1.2 ? 1.4 : 1);
        if (whole) goal.set(0, -0.15, 0);
        else if (groups[curSelected]) goal.copy(groups[curSelected].position).setY(0.65);

        const offset = camera.position.clone().sub(controls.target);
        offset.setLength(THREE.MathUtils.lerp(offset.length(), distance, ease));
        controls.target.lerp(goal, ease);
        camera.position.copy(controls.target).add(offset);
        if (controls.target.distanceTo(goal) < 0.01 && Math.abs(offset.length() - distance) < 0.02) {
          focusing = false;
        }
      }
      controls.update();

      const pulse = still.matches ? 0.5 : 0.5 + 0.5 * Math.sin(now / 220);
      for (const [id, group] of Object.entries(groups)) {
        const working = STEP_PART[curStep] === id;
        const result =
          (id === 'build' && curResult === 'FAIL' && RED) ||
          (id === 'site' && curResult === 'READY' && GREEN);
        const solid =
          !PUBLISH_PARTS.has(id) ||
          curProject.live ||
          working ||
          (curStep === 4 && id === 'site');

        for (const child of group.children) {
          const { material } = child;
          if (material.transparent === solid) {
            material.transparent = !solid;
            material.depthWrite = solid;
            material.needsUpdate = true;
          }
          material.opacity = solid ? 1 : 0.28;
          child.castShadow = solid;
          child.receiveShadow = solid;

          material.emissive.set(result || (working ? AMBER : material.color));
          material.emissiveIntensity = result ? 0.45 : working ? 0.15 + 0.3 * pulse : id === curSelected ? 0.3 : 0.05;
        }
      }

      ring.visible = curSelected !== 'all' && Boolean(groups[curSelected]);
      if (ring.visible) {
        ring.position.set(groups[curSelected].position.x, 0.01, groups[curSelected].position.z);
      }

      for (const { from, to, steps, line, packets } of links) {
        const a = groups[from].position;
        const b = groups[to].position;
        const active = steps.includes(curStep);
        line.geometry.attributes.position.setXYZ(0, a.x, 0.12, a.z).setXYZ(1, b.x, 0.12, b.z).needsUpdate = true;
        line.material.color.set(active ? AMBER : SKY);
        line.material.opacity = active ? 1 : 0.4;
        packets.forEach((packet, i) => {
          packet.visible = active && !still.matches;
          packet.position.lerpVectors(a, b, (now / 1600 + i / 3) % 1).setY(0.12);
        });
      }

      renderer.render(scene, camera);

      const w = holder.clientWidth;
      const h = holder.clientHeight;
      for (const [id, label] of Object.entries(labels)) {
        const text = getLabelText(id, curProject);
        if (label.textContent !== text) label.textContent = text;

        point.copy(groups[id].position).setY(1.95).project(camera);
        const x = ((point.x + 1) / 2) * w;
        const y = ((1 - point.y) / 2) * h;
        label.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
        label.className = id === curSelected ? 'on' : '';
      }
    });

    return () => {
      renderer.setAnimationLoop(null);
      ro.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', drop);
      canvas.removeEventListener('pointercancel', drop);

      scene.traverse((obj) => {
        obj.geometry?.dispose();
        obj.material?.dispose();
      });
      renderer.dispose();
    };
  }, [controlRef]);

  return (
    <div className="space-stage" ref={holderRef}>
      <p className="space-message" hidden={webglReady}>
        The 3D view needs WebGL enabled in your browser.
      </p>
      <canvas ref={canvasRef} aria-hidden="true" />
      <div id="labels" ref={labelsRef} aria-hidden="true" />
    </div>
  );
}
