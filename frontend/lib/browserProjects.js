import { parseRepo } from './browserBuild.js';

// Projects that build in the browser, kept in this browser only.
const KEY = 'kdeploy-projects';

export const browserProject = (id, name, gitURL) => ({ id, name, gitURL, browser: true, status: 'NOT_STARTED', Deployment: [] });

export const EXAMPLE_PROJECT = browserProject('example', 'viterc', 'https://github.com/patrickjmeurer/viterc');

// Each one has been built and previewed in the browser.
export const EXAMPLES = [
  { name: 'todo-react', text: 'React to-do list', gitURL: 'https://github.com/mdn/todo-react' },
  { name: 'todo-vue', text: 'Vue to-do list', gitURL: 'https://github.com/mdn/todo-vue' },
  { name: 'threejs-scene', text: 'Three.js 3D scene', gitURL: 'https://github.com/pachoclo/vite-threejs-ts-template' },
  { name: 'snake-game', text: 'Snake game', gitURL: 'https://github.com/mrluisfer/snake-game' },
  { name: 'dino-runner', text: 'Dinosaur runner game', gitURL: 'https://github.com/kamalesh404/dinosour' },
];

export function loadBrowserProjects() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) ?? [];
    return [...saved.map((p) => browserProject(p.id, p.name, p.gitURL)), EXAMPLE_PROJECT];
  } catch {
    return [EXAMPLE_PROJECT];
  }
}

export function createBrowserProject(name, gitURL) {
  parseRepo(gitURL); // throws unless it's a GitHub repo
  const existing = loadBrowserProjects().find((p) => p.name === name && p.gitURL === gitURL);
  if (existing) return existing;
  const project = browserProject(crypto.randomUUID(), name, gitURL);
  const saved = loadBrowserProjects().filter((p) => p.id !== EXAMPLE_PROJECT.id);
  localStorage.setItem(KEY, JSON.stringify([project, ...saved].map(({ id, name, gitURL }) => ({ id, name, gitURL }))));
  return project;
}
