import * as THREE from 'three';

const SIZE = { x: 26, z: 20 }; // from the middle to the edge
const RINGS = 6;

// The floor: thousands of cubes that the graphics card moves, so the page only sends a few numbers per frame.
const vertexShader = `
  attribute vec3 cell; // x, z and a random number
  uniform float time;
  uniform float clock;
  uniform vec3 pointer; // x, z and how strong
  uniform vec3 focus;
  uniform vec2 stations[5];
  uniform float flow[4]; // 1 while something moves from station i to i + 1
  uniform vec4 rings[${RINGS}]; // x, z, start time and strength
  uniform vec3 ringColors[${RINGS}];
  varying vec3 tint;

  // 1 at 0, falling to 0 at the edge
  float near(float distance, float edge) { return 1. - smoothstep(0., edge, distance); }

  void main() {
    vec2 p = cell.xy;
    float height = .22 * sin(p.x * .5 + time) + .18 * sin(p.y * .75 - time * .8 + p.x * .25) + .08 * sin(p.x * 1.7 - time * 1.3);
    float calm = 1.;
    for (int i = 0; i < 5; i++) calm = min(calm, smoothstep(1.4, 3.8, distance(p, stations[i])));
    height *= .25 + .75 * calm;
    tint = mix(vec3(.05, .1, .3), vec3(.13, .33, .86), clamp(height * 1.1 + .42, 0., 1.));
    tint *= .45 + .55 * calm;

    // the road between the stations, and the light that runs along it
    for (int i = 0; i < 4; i++) {
      vec2 along = stations[i + 1] - stations[i];
      float t = clamp(dot(p - stations[i], along) / dot(along, along), 0., 1.);
      float road = 1. - step(.24, distance(p, stations[i] + along * t));
      float light = flow[i] * smoothstep(.55, 1., sin(t * length(along) * 1.6 - clock * 7.));
      height = mix(height, .16 + light * .3, road);
      tint = mix(tint, mix(vec3(.42, .56, 1.), vec3(1., .72, .28), flow[i] * (.35 + light)), road * (.45 + .55 * flow[i]));
    }

    float chosen = focus.z * near(abs(distance(p, focus.xy) - 3.1), .35);
    tint = mix(tint, vec3(.65, .78, 1.), chosen);
    height += chosen * .15;

    float lift = near(distance(p, pointer.xy), 2.8) * pointer.z;
    height += lift * .7;
    tint = mix(tint, vec3(.5, .66, 1.), lift * .8);

    for (int i = 0; i < ${RINGS}; i++) {
      float age = clock - rings[i].z;
      float band = near(abs(distance(p, rings[i].xy) - age * 9.), 1.3) * max(0., 1. - age / 2.4) * rings[i].w;
      height += band * .8;
      tint = mix(tint, ringColors[i], band);
    }

    // toward the edge the cubes thin out, like the waves on the other pages
    float density = (1. - length(p / vec2(${SIZE.x}., ${SIZE.z}.))) / .45;
    float size = step(cell.z, density);
    tint *= (normal.y > .5 ? 1. : .5) * (.35 + .65 * clamp(density, 0., 1.));
    gl_Position = projectionMatrix * viewMatrix * vec4(position * size + vec3(p.x, height - .55, p.y), 1.);
  }
`;

export function createSea(step) {
  const cells = [];
  for (let x = -SIZE.x; x <= SIZE.x; x += step) {
    for (let z = -SIZE.z; z <= SIZE.z; z += step) cells.push(x, z, Math.random());
  }
  const box = new THREE.BoxGeometry(step * 0.76, step * 0.76, step * 0.76);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = box.index;
  geometry.attributes = box.attributes;
  geometry.setAttribute('cell', new THREE.InstancedBufferAttribute(new Float32Array(cells), 3));

  const uniforms = {
    time: { value: 0 },
    clock: { value: 0 },
    pointer: { value: new THREE.Vector3() },
    focus: { value: new THREE.Vector3() },
    stations: { value: Array.from({ length: 5 }, () => new THREE.Vector2()) },
    flow: { value: [0, 0, 0, 0] },
    rings: { value: Array.from({ length: RINGS }, () => new THREE.Vector4(0, 0, -100, 0)) },
    ringColors: { value: Array.from({ length: RINGS }, () => new THREE.Color()) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader: 'varying vec3 tint; void main() { gl_FragColor = vec4(tint, 1.); }',
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;

  let next = 0;
  // Sends a ring outward from a point. The oldest ring makes room for it.
  function ring({ x, z }, color, strength = 1) {
    uniforms.rings.value[next].set(x, z, uniforms.clock.value, strength);
    uniforms.ringColors.value[next].set(color).convertLinearToSRGB(); // the shader writes screen colors
    next = (next + 1) % RINGS;
  }
  return { mesh, uniforms, ring };
}
