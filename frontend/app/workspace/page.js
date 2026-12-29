'use client';

import { useEffect, useRef, useState } from 'react';
import ProjectForm from '@/components/ProjectForm';
import SiteEditor from '@/components/SiteEditor';
import Wave from '@/components/Wave';
import {
  createProject,
  currentDeployment,
  deploy,
  getDeployment,
  getProjects,
  makeLive,
  siteUrl,
  timeAgo,
  watchBuild,
} from '@/lib/api';
import { STEP_PART } from '@/lib/architecture';
import { buildInBrowser, downloadSite, inlineSite, stopBuild } from '@/lib/browserBuild';
import { createBrowserProject, EXAMPLE_PROJECT, loadBrowserProjects } from '@/lib/browserProjects';
import { ONLINE } from '@/lib/config';
import { cleanLogLine } from '@/lib/logs';

function withStatus(project) {
  const deployments = project.Deployment || [];
  const { id, status } = currentDeployment(deployments);
  const online = deployments.find((d) => d.id === project.liveDeploymentId) || deployments.find((d) => d.status === 'READY');
  return {
    ...project,
    status,
    deploymentId: id,
    files: Array.isArray(online?.files) ? online.files : null,
    // Separate from status: an older build stays online while a newer one runs or fails.
    live: Boolean(online),
  };
}

export default function Workspace() {
  const dialogRef = useRef(null);
  const followingRef = useRef(false); // the view follows a build until you pick a part yourself
  const stopRef = useRef(null); // stops watching the running build

  const [projects, setProjects] = useState([EXAMPLE_PROJECT]);
  const [projectId, setProjectId] = useState(EXAMPLE_PROJECT.id);
  const [apiOnline, setApiOnline] = useState(false);
  const [selectedPart, setSelectedPart] = useState('all');
  const [buildStep, setBuildStep] = useState(-1);
  const [logs, setLogs] = useState('Press Deploy to watch a build here.');
  const [busy, setBusy] = useState(false);

  const project = projects.find((p) => p.id === projectId);

  useEffect(() => {
    let active = true;
    getProjects()
      .then((list) => {
        if (!active) return;
        setApiOnline(!ONLINE);
        if (list.length === 0) return;
        const normalized = list.map(withStatus);
        setProjects(normalized);
        setProjectId(normalized[0].id);
        if (normalized[0].deploymentId) loadSavedLogs(normalized[0].deploymentId, normalized[0].id);
        const wanted = normalized.find((p) => p.browser && p.id === new URLSearchParams(location.search).get('build'));
        if (!wanted) return;
        window.history.replaceState(null, '', '/workspace'); // so a refresh doesn't build again
        setProjectId(wanted.id);
        runBrowserBuild(wanted);
      })
      .catch(() => active && setProjects(loadBrowserProjects())); // no API: build in the browser
    return () => {
      active = false;
      stopRef.current?.();
    };
  }, []);

  function pickPart(id) {
    followingRef.current = false;
    setSelectedPart(id);
  }

  const follow = (id) => followingRef.current && setSelectedPart(id);
  const print = (line) => setLogs((previous) => previous + line + '\n');
  const updateProject = (id, patch) =>
    setProjects((previous) => previous.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  async function loadSavedLogs(deploymentId, targetProjectId) {
    const data = await getDeployment(deploymentId).catch(() => null);
    if (!data) return;
    if (Array.isArray(data.files)) {
      updateProject(targetProjectId, { files: data.files });
    }
    if (Array.isArray(data.logs) && data.logs.length > 0) {
      const text = data.logs.map((entry) => cleanLogLine(entry.log)).filter(Boolean).join('\n');
      if (text) setLogs(text + '\n');
    }
  }

  function startBuild(target) {
    setBusy(true);
    setLogs('');
    updateProject(target.id, { status: 'QUEUED' });
    followingRef.current = true;
    follow('build');
  }

  function goToStep(step) {
    setBuildStep(step);
    follow(STEP_PART[step]);
  }

  function finishBuild(target, status) {
    const ready = status === 'READY';
    setBuildStep(-1);
    updateProject(target.id, ready ? { status, live: true } : { status });
    follow(ready ? 'site' : 'build');
    setBusy(false);
    if (target.browser) return;
    // Get the new version, and whatever cleanup removed.
    getProjects()
      .then((list) => updateProject(target.id, withStatus(list.find((p) => p.id === target.id))))
      .catch(() => {}); // the build itself is fine, a refresh shows it
  }

  async function handleMakeLive(version) {
    setBusy(true);
    try {
      updateProject(project.id, { liveDeploymentId: await makeLive(version.id), files: version.files });
      print(`Visitors now see the version from ${timeAgo(version.createdAt)}.`);
    } catch (err) {
      print(`Error: ${err.message}`);
    }
    setBusy(false);
  }

  async function runBrowserBuild(target) {
    const startedAt = Date.now();
    const remember = (status) => // no API keeps these, so the page does, for its numbers
      updateProject(target.id, { Deployment: [{ id: String(startedAt), status, createdAt: startedAt, startedAt, finishedAt: Date.now() }, ...target.Deployment] });
    startBuild(target);
    updateProject(target.id, { status: 'INPROGRESS', preview: '', built: null });
    stopRef.current = stopBuild;
    let files;
    try {
      files = await buildInBrowser(target.gitURL, ({ line, step }) => {
        print(line);
        goToStep(step);
      });
    } catch (err) {
      print(`Error: ${err.message}`);
      remember('FAIL');
      finishBuild(target, 'FAIL');
      return;
    } finally {
      stopBuild();
    }
    updateProject(target.id, { built: files, files: files.map((f) => ({ path: f.path, size: f.contents.length })) });
    remember('READY');
    finishBuild(target, 'READY');
    try {
      updateProject(target.id, { preview: inlineSite(files) });
    } catch (err) {
      print(`Error: ${err.message}`);
    }
  }

  async function runBuild(target) {
    startBuild(target);
    let deploymentId;
    try {
      deploymentId = await deploy(target.id);
    } catch (err) {
      print(`Error: ${err.message}`);
      updateProject(target.id, { status: target.status }); // nothing was started
      setBusy(false);
      return;
    }
    const started = { id: deploymentId, status: 'INPROGRESS', createdAt: new Date().toISOString() };
    updateProject(target.id, { deploymentId, Deployment: [started, ...target.Deployment] });

    stopRef.current = watchBuild(
      target.subDomain,
      deploymentId,
      ({ line, step }) => {
        print(line);
        if (step >= 0) goToStep(step);
      },
      (status, { liveDeploymentId } = {}) => {
        if (liveDeploymentId) updateProject(target.id, { liveDeploymentId });
        if (status !== 'READY' && status !== 'FAIL') {
          updateProject(target.id, { status });
          if (status === 'INPROGRESS') setBuildStep((previous) => Math.max(previous, 0));
          return;
        }
        stopRef.current();
        if (status === 'READY') print(`Live at ${siteUrl(target.subDomain)}`);
        finishBuild(target, status);
      },
      (files) => {
        updateProject(target.id, { files });
      },
    );
  }

  function handleDeploy() {
    if (project.browser) runBrowserBuild(project);
    else runBuild(project);
  }

  async function handleCreate(name, gitURL) {
    const created = apiOnline
      ? withStatus({ Deployment: [], ...(await createProject(name, gitURL)) })
      : createBrowserProject(name, gitURL);
    setProjects((previous) => [created, ...previous.filter((p) => p.browser === created.browser && p.id !== created.id)]);
    setProjectId(created.id);
    dialogRef.current.close();
    if (created.browser) runBrowserBuild(created);
    else runBuild(created);
  }

  function handleProjectChange(id) {
    const next = projects.find((p) => p.id === id);
    setProjectId(next.id);
    setLogs(`Press Deploy to build ${next.name}.`);
    if (next.deploymentId) {
      loadSavedLogs(next.deploymentId, next.id);
    }
  }

  return (
    <>
      <SiteEditor
        projects={projects}
        project={project}
        busy={busy}
        buildStep={buildStep}
        logs={logs}
        note={apiOnline ? '' : 'Builds run in this tab. Nothing is published.'}
        part={selectedPart}
        onPart={pickPart}
        onProject={handleProjectChange}
        onNew={() => dialogRef.current.showModal()}
        onDeploy={handleDeploy}
        onDownload={() => downloadSite(project.built, project.name)}
        onMakeLive={handleMakeLive}
      />

      <dialog ref={dialogRef} aria-labelledby="workspace-dialog-title">
        <div className="sea">
          <Wave interactive={false} />
          <h2 id="workspace-dialog-title">New project</h2>
          <ProjectForm
            onLaunch={handleCreate}
            showExamples={!apiOnline}
            cancel={
              <button type="button" className="btn btn-quiet" onClick={() => dialogRef.current.close()}>
                Cancel
              </button>
            }
          />
        </div>
      </dialog>
    </>
  );
}
