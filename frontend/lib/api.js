export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:9002';

export const siteHost = (subDomain) => `${subDomain}.localhost:8001`;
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

export const getProjects = async () => (await request('/projects')).projects;

export const getDeployment = async (id) =>
  (await request(`/deployments/${encodeURIComponent(id)}`)).deployment;

export const createProject = async (name, gitURL) =>
  (await request('/project', { name, gitURL })).project;

// Returns the new deployment's ID.
export const deploy = async (projectId) =>
  (await request('/deploy', { projectId })).deploymentid;

// Deployments have no dates, so "current" means: building, then live, then failed, then queued.
export function currentDeployment(deployments = []) {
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
