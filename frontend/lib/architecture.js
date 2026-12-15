import { formatBytes, siteHost } from './api';

export const repoSlug = (gitURL) => gitURL.replace(/^https?:\/\/[^/]+\/|\.git$/g, '');

// The parts of one deployment. Text and code are filled in from the selected project.
export const PARTS = [
  {
    id: 'all',
    name: 'Overview',
    text: (p) => (p.live
      ? `${p.name} builds from ${repoSlug(p.gitURL)} and publishes static files to ${siteHost(p.subDomain)}.`
      : `Deployment path for ${p.name} from ${repoSlug(p.gitURL)} to ${siteHost(p.subDomain)}.`),
    code: (p) => (p.live ? siteHost(p.subDomain) : repoSlug(p.gitURL)),
  },
  {
    id: 'repo',
    name: 'Repository',
    text: (p) => `Public Git repository for ${p.name}, cloned fresh for each build.`,
    code: (p) => p.gitURL,
  },
  {
    id: 'build',
    name: 'Build',
    text: (p) => `Installs dependencies and compiles ${p.name} in an isolated build container.`,
    code: () => 'npm install && npm run build',
  },
  {
    id: 'files',
    name: 'Files',
    text: (p) => {
      if (Array.isArray(p.files) && p.files.length > 0) {
        const total = p.files.reduce((sum, f) => sum + (f.size || 0), 0);
        const preview = p.files.slice(0, 4).map((f) => f.path).join(', ');
        const more = p.files.length > 4 ? ` (+${p.files.length - 4} more)` : '';
        return `${p.files.length} published files (${formatBytes(total)}): ${preview}${more}`;
      }
      return p.live
        ? `Finished static files (HTML, JS, CSS) published for ${p.name}.`
        : `Static output compiled from ${p.name} into dist/ during a build.`;
    },
    code: (p) => (Array.isArray(p.files) && p.files.length > 0 ? p.files.map((f) => f.path).slice(0, 3).join(' · ') : 'dist/index.html'),
  },
  {
    id: 'domain',
    name: 'Domain',
    text: (p) => `Dedicated web address assigned to ${p.name}.`,
    code: (p) => siteHost(p.subDomain),
  },
  {
    id: 'site',
    name: 'Live site',
    text: (p) => (p.live
      ? `What visitors see for ${p.name} at ${siteHost(p.subDomain)}.`
      : `Nothing is published yet for ${p.name}. Deploy to publish at ${siteHost(p.subDomain)}.`),
    code: (p) => (p.live ? `http://${siteHost(p.subDomain)}` : 'Not published yet'),
  },
];

export const PIPELINE_STEPS = [
  { title: 'Clone', text: 'Fresh git clone inside an isolated container' },
  { title: 'Install', text: 'npm install pulls every dependency' },
  { title: 'Build', text: 'npm run build compiles the production bundle' },
  { title: 'Upload', text: 'Build output syncs to S3 storage' },
  { title: 'Route', text: 'Reverse proxy serves it live on :8001' },
];

// The part each pipeline step happens in.
export const STEP_PART = ['repo', 'build', 'build', 'files', 'domain'];

/* Sample projects and output, shown only while the API is offline. */
export const sampleProject = (name, gitURL = `https://github.com/example/${name}`) => ({
  id: `sample-${name}`, name, subDomain: name, gitURL, status: 'NOT_STARTED', live: false, sample: true,
});

export const SAMPLE_PROJECTS = [
  {
    ...sampleProject('portfolio'),
    status: 'READY',
    live: true,
    files: [
      { path: 'index.html', size: 1240 },
      { path: 'assets/index.js', size: 48200 },
      { path: 'assets/index.css', size: 6410 },
    ],
  },
  sampleProject('docs-site'),
  { ...sampleProject('broken-build'), status: 'FAIL', fails: true },
];

export const SAMPLE_OUTPUT = [
  (p) => [`Cloning ${p.gitURL}`, 'Repository cloned'],
  () => ['> npm install', 'added 142 packages'],
  () => ['> npm run build', 'transforming modules', 'dist/index.html', 'dist/assets/index.js', 'Build complete'],
  () => ['Uploading dist/index.html', 'Uploading dist/assets/index.js', 'Upload complete'],
  (p) => [`Live at ${siteHost(p.subDomain)}`],
];
