import { formatBytes, siteHost } from './api';

export const repoSlug = (gitURL) => gitURL.replace(/^https?:\/\/[^/]+\/|\.git$/g, '');

// https://github.com/you/my-site -> my-site
export const repoName = (gitURL) => repoSlug(gitURL.trim().replace(/\/+$/, '')).split('/')[1] || '';

// The parts of one deployment. Text and code are filled in from the selected project.
export const PARTS = [
  {
    id: 'all',
    name: 'Overview',
    text: (p) => (p.browser
      ? `${p.name} builds from ${repoSlug(p.gitURL)} inside this browser tab.`
      : p.live
      ? `${p.name} builds from ${repoSlug(p.gitURL)} and publishes static files to ${siteHost(p.subDomain)}.`
      : `Deployment path for ${p.name} from ${repoSlug(p.gitURL)} to ${siteHost(p.subDomain)}.`),
    code: (p) => (p.live && !p.browser ? siteHost(p.subDomain) : repoSlug(p.gitURL)),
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
    text: (p) => `Installs dependencies and compiles ${p.name} in ${p.browser ? 'this browser tab' : 'an isolated build container'}.`,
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
        return `${p.files.length} ${p.browser ? 'built' : 'published'} files (${formatBytes(total)}): ${preview}${more}`;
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
    text: (p) => (p.browser ? 'Browser builds have no web address. The Docker version gives each site one.' : `Dedicated web address assigned to ${p.name}.`),
    code: (p) => (p.browser ? 'Only in this tab' : siteHost(p.subDomain)),
  },
  {
    id: 'site',
    name: 'Live site',
    text: (p) => (p.browser
      ? `${p.live ? 'The preview is below' : 'Deploy to see a preview'}. It's gone when you close the tab.`
      : p.live
      ? `What visitors see for ${p.name} at ${siteHost(p.subDomain)}.`
      : `Nothing is published yet for ${p.name}. Deploy to publish at ${siteHost(p.subDomain)}.`),
    code: (p) => (p.browser ? 'Preview' : p.live ? `http://${siteHost(p.subDomain)}` : 'Not published yet'),
  },
];

export const PIPELINE_STEPS = [
  { title: 'Clone', text: 'Copies your repository' },
  { title: 'Install', text: 'Downloads its packages' },
  { title: 'Build', text: 'Runs npm run build' },
  { title: 'Upload', text: 'Stores the finished files' },
  { title: 'Live', text: 'Moves visitors to it' },
];

// The part each pipeline step happens in.
export const STEP_PART = ['repo', 'build', 'build', 'files', 'domain'];
