import { io } from 'socket.io-client';
import { createBrowserProject, loadBrowserProjects } from './browserProjects';
import { ONLINE } from './config';
import { parseLog } from './logs';

const SITE_DOMAIN = process.env.NEXT_PUBLIC_SITE_DOMAIN || 'localhost';

export const API_URL = process.env.NEXT_PUBLIC_API_URL || `http://${SITE_DOMAIN}:9002`;

export const siteHost = (subDomain) => `${subDomain}.${SITE_DOMAIN}:8001`;
export const siteUrl = (subDomain) => `http://${siteHost(subDomain)}`;

export const STATUS = {
  NOT_STARTED: 'Not deployed',
  QUEUED: 'Queued',
  INPROGRESS: 'Building',
  READY: 'Live',
  FAIL: 'Failed',
};

async function request(path, body) {
  let res;
  try {
    res = await fetch(API_URL + path, body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Can't reach the API on port 9002. Check that it's running.");
  }
  if (res.status === 404) throw new Error('Not found.');
  if (!res.ok) throw new Error(`The API returned an error (${res.status}). Check its logs.`);
  return (await res.json()).data;
}

export const getProjects = async () =>
  ONLINE ? loadBrowserProjects() : (await request('/projects')).projects;

export const getDeployment = async (id) =>
  (await request(`/deployments/${encodeURIComponent(id)}`)).deployment;

export const createProject = async (name, gitURL) =>
  ONLINE ? createBrowserProject(name, gitURL) : (await request('/project', { name, gitURL })).project;

// Returns the new deployment's ID.
export const deploy = async (projectId) =>
  (await request('/deploy', { projectId })).deploymentid;

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDuration(startedAt, finishedAt) {
  if (!startedAt || !finishedAt) return '';
  const seconds = Math.max(0, Math.round((new Date(finishedAt) - new Date(startedAt)) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return `${mins}m ${rem}s`;
}

// The API returns deployments sorted newest-first by createdAt.
export function currentDeployment(deployments = []) {
  if (deployments.length > 0 && deployments[0].createdAt) return deployments[0];
  for (const status of ['INPROGRESS', 'READY', 'FAIL', 'QUEUED']) {
    const match = deployments.find((d) => d.status === status);
    if (match) return match;
  }
  return { status: 'NOT_STARTED' };
}

// Call this directly in a click handler: browsers block tabs opened after an await.
export function prepareDeploymentTab() {
  const tab = window.open('about:blank', '_blank');
  tab?.document.write('<body style="background:#080b14;color:#a3aec8;font:13px system-ui">Starting deployment…');
  return tab;
}

export function openDeploymentTab(deploymentId, tab, router) {
  const url = `/deployments/${deploymentId}`;
  if (!tab || tab.closed) return router.push(url);
  tab.opener = null;
  tab.location.replace(url);
}

// Follows one build live until the returned function is called.
// onLog gets { line, step }, onStatus gets (status, payload), onFiles gets files[].
export function watchBuild(subDomain, deploymentId, onLog, onStatus, onFiles) {
  const channel = `log:${subDomain}`;
  const socket = io(API_URL);
  let upToDate = false;

  // Statuses sent before we joined, or while disconnected, are missed, so ask once after every join.
  async function catchUp() {
    upToDate = false;
    const data = await getDeployment(deploymentId).catch(() => null);
    if (!data || !socket.connected) return;
    if (Array.isArray(data.files)) onFiles?.(data.files);
    if (!upToDate) onStatus(data.status, data);
  }

  socket.on('connect', () => socket.emit('subscribe', channel));
  socket.on('message', (message) => {
    if (message === `Joined ${channel}`) return catchUp();
    const log = parseLog(message, deploymentId);
    if (!log) return;
    onLog(log);
    if (log.files) onFiles?.(log.files);
  });
  socket.on('status', (event) => {
    if (event.deploymentId !== deploymentId) return;
    upToDate = true;
    onStatus(event.status, event);
  });
  return () => socket.disconnect();
}
