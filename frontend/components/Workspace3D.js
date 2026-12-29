'use client';

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { PARTS, STEP_PART } from '@/lib/architecture';

const BLUE = 0x2b62f6;
const SKY = 0x8fb0ff;
const PALE = 0xdbe5ff;
const NAVY = 0x22315f;
const GREEN = 0x6fdba0;
const AMBER = 0xf2c063;
const RED = 0xff6f66;

const STEPS = PARTS.filter((part) => part.id !== 'all');
const COLUMN = 2.9; // how wide the space for one object is
const PUBLISH_PARTS = new Set(['files', 'domain', 'site']);

const box = (w, h, d) => new RoundedBoxGeometry(w, h, d, 3, Math.min(w, h, d) * 0.2);
const tube = (radius, height) => new THREE.CylinderGeometry(radius, radius, height, 40);

function addMesh(group, geometry, color, x, y, z) {
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ color, roughness: 0.45 })
  );
  mesh.userData.color = color;
  mesh.position.set(x, y, z);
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

// The five parts of a deployment in a row. It draws one picture when something changes and none in between,
// so an open tab costs the graphics card nothing.
export default function Workspace3D({ selected, buildStep, project, onSelect }) {
  const canvasRef = useRef(null);
  const paintRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    } catch {
      return; // the buttons below work without the picture
    }
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera();
    camera.position.set(0, 5.7, 12);
    camera.lookAt(0, 0.7, 0);
    scene.add(new THREE.HemisphereLight(0xcfdcff, 0x0f1422, 1.8));
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(5, 10, 6);
    scene.add(sun);

    const groups = STEPS.map(({ id }, index) => {
      const group = new THREE.Group();
      group.userData.id = id;
      SHAPES[id](group);
      group.scale.setScalar(0.85);
      group.rotation.y = id === 'repo' ? 0 : -0.4;
      group.position.x = (index - 2) * COLUMN;
      scene.add(group);
      return group;
    });

    function paint(state) {
      if (state) {
        const { selected, buildStep, project } = state;
        for (const group of groups) {
          const { id } = group.userData;
          const working = STEP_PART[buildStep] === id;
          const glow = working ? AMBER : id === 'build' && project.status === 'FAIL' ? RED : null;
          const solid = !PUBLISH_PARTS.has(id) || project.live || working;
          for (const { material, userData } of group.children) {
            material.color.set(glow ?? userData.color); // blue under a red glow would look purple
            material.transparent = !solid;
            material.opacity = solid ? 1 : 0.28;
            material.emissive.set(material.color);
            material.emissiveIntensity = id === selected ? 0.3 : 0.05;
            material.needsUpdate = true;
          }
        }
      }
      renderer.render(scene, camera);
    }

    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(width, height, false);
      camera.right = (COLUMN * 5) / 2;
      camera.left = -camera.right;
      camera.top = (camera.right * height) / width;
      camera.bottom = -camera.top;
      camera.updateProjectionMatrix();
      paint();
    });
    observer.observe(canvas);
    paintRef.current = paint;

    return () => {
      paintRef.current = null;
      observer.disconnect();
      scene.traverse((object) => {
        object.geometry?.dispose();
        object.material?.dispose();
      });
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    paintRef.current?.({ selected, buildStep, project });
  }, [selected, buildStep, project]);

  return (
    <div className="parts">
      <canvas ref={canvasRef} aria-hidden="true" />
      <div>
        {STEPS.map(({ id, name }) => (
          <button
            key={id}
            type="button"
            className={STEP_PART[buildStep] === id ? 'working' : undefined}
            aria-pressed={selected === id}
            onClick={() => onSelect(selected === id ? 'all' : id)}
          >
            <span>{name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
