'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import BuildProgress from '@/components/BuildProgress';
import SitePreview from '@/components/SitePreview';
import ProjectForm from '@/components/ProjectForm';
import Wave from '@/components/Wave';
import Workspace3D from '@/components/Workspace3D';
import {
  createProject,
  currentDeployment,
  deploy,
  getDeployment,
  getProjects,
  openDeploymentTab,
  prepareDeploymentTab,
  siteUrl,
  statusText,
  watchBuild,
} from '@/lib/api';
import { PARTS, STEP_PART } from '@/lib/architecture';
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
  const router = useRouter();
  const controlRef = useRef(null);
  const dialogRef = useRef(null);
  const logRef = useRef(null);
  const tabsRef = useRef(null);
  const followingRef = useRef(false); // the view follows a build until you pick a part yourself
  const previewRef = useRef(null);
  const stopRef = useRef(null); // stops watching the running build

  const [projects, setProjects] = useState([EXAMPLE_PROJECT]);
  const [projectId, setProjectId] = useState(EXAMPLE_PROJECT.id);
  const [apiOnline, setApiOnline] = useState(false);
  const [selectedPart, setSelectedPart] = useState('all');
  const [buildStep, setBuildStep] = useState(-1);
  const [buildResult, setBuildResult] = useState('');
  const [logs, setLogs] = useState('Press Deploy to watch a build move through the space.');
  const [busy, setBusy] = useState(false);

  const project = projects.find((p) => p.id === projectId);
  const part = PARTS.find((p) => p.id === selectedPart);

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

  useEffect(() => {
    logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  useEffect(() => {
    const tabs = tabsRef.current;
    const tab = tabs.querySelector('[aria-pressed="true"]');
    tabs.scrollTo({ left: tab.offsetLeft - (tabs.clientWidth - tab.offsetWidth) / 2, behavior: 'smooth' });
  }, [selectedPart]);

  useEffect(() => {
    if (project.preview) previewRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [project.preview]);

  function pickPart(id) {
    followingRef.current = false;
    setSelectedPart(id);
  }

  function movePart(direction) {
    const index = PARTS.indexOf(part) + direction;
    pickPart(PARTS[(index + PARTS.length) % PARTS.length].id);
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
    setBuildResult('');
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
    setBuildResult(status);
    updateProject(target.id, ready ? { status, live: true } : { status });
    follow(ready ? 'site' : 'build');
    setBusy(false);
  }

  async function runBrowserBuild(target) {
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
      finishBuild(target, 'FAIL');
      return;
    } finally {
      stopBuild();
    }
    updateProject(target.id, { built: files, files: files.map((f) => ({ path: f.path, size: f.contents.length })) });
    finishBuild(target, 'READY');
    try {
      updateProject(target.id, { preview: inlineSite(files) });
    } catch (err) {
      print(`Error: ${err.message}`);
    }
  }

  async function runBuild(target, tab) {
    startBuild(target);
    let deploymentId;
    try {
      deploymentId = await deploy(target.id);
    } catch (err) {
      tab?.close();
      print(`Error: ${err.message}`);
      updateProject(target.id, { status: target.status }); // nothing was started
      setBusy(false);
      return;
    }
    updateProject(target.id, { deploymentId });
    openDeploymentTab(deploymentId, tab, router);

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
    else runBuild(project, prepareDeploymentTab());
  }

  async function handleCreate(name, gitURL) {
    let created;
    let tab;
    if (apiOnline) {
      tab = prepareDeploymentTab();
      try {
        created = withStatus(await createProject(name, gitURL));
      } catch (err) {
        tab?.close();
        throw err;
      }
    } else {
      created = createBrowserProject(name, gitURL);
    }
    setProjects((previous) => [created, ...previous.filter((p) => p.browser === created.browser && p.id !== created.id)]);
    setProjectId(created.id);
    dialogRef.current.close();
    if (created.browser) runBrowserBuild(created);
    else runBuild(created, tab);
  }

  function handleProjectChange(event) {
    const next = projects.find((p) => p.id === event.target.value);
    setProjectId(next.id);
    setBuildResult('');
    setLogs(`Press Deploy to build ${next.name}.`);
    if (next.deploymentId) {
      loadSavedLogs(next.deploymentId, next.id);
    }
  }

  return (
    <>
      <Workspace3D
        selected={selectedPart}
        buildStep={buildStep}
        buildResult={buildResult}
        project={project}
        onSelect={pickPart}
        controlRef={controlRef}
      />

      <div className="scroll-stage">
        <div className="workspace-stage-head">
          <div className="workspace-viewport">
            <div className="space-bar">
              <select
                aria-label="Project"
                value={projectId}
                disabled={busy}
                onChange={handleProjectChange}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <span className={`status ${project.status}`} role="status">
                {project.browser && project.live && project.status === 'READY'
                  ? 'Built'
                  : statusText({ id: project.deploymentId, status: project.status }, project.liveDeploymentId)}
              </span>

              {project.deploymentId && (
                <Link
                  href={`/deployments/${project.deploymentId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-small btn-soft"
                >
                  Open deployment ↗
                </Link>
              )}

              {project.built && (
                <button type="button" className="btn btn-small btn-soft" onClick={() => downloadSite(project.built, project.name)}>
                  Download site
                </button>
              )}

              {!project.browser && project.live && (
                <a
                  href={siteUrl(project.subDomain)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-small btn-soft"
                >
                  Open site ↗
                </a>
              )}

              <button
                type="button"
                className="btn btn-small btn-soft"
                disabled={busy}
                onClick={() => dialogRef.current.showModal()}
              >
                New project
              </button>
              <button
                type="button"
                className="btn btn-small btn-light"
                disabled={busy}
                onClick={handleDeploy}
              >
                {busy ? 'Deploying…' : 'Deploy'}
              </button>
            </div>

            {busy && <BuildProgress activeStep={buildStep} status={project.status} />}

            <a className="scroll-cue" href="#workspace-sheet">
              Scroll for details &amp; logs ↓
            </a>

            <div className="space-zoom">
              <button
                type="button"
                className="btn btn-small btn-soft"
                aria-label="Zoom out"
                onClick={() => controlRef.current?.zoomOut()}
              >
                &minus;
              </button>
              <button
                type="button"
                className="btn btn-small btn-soft"
                aria-label="Zoom in"
                onClick={() => controlRef.current?.zoomIn()}
              >
                +
              </button>
              <button
                type="button"
                className="btn btn-small btn-soft"
                onClick={() => controlRef.current?.reset()}
              >
                Reset
              </button>
            </div>
          </div>
        </div>

        {/* Bottom sheet rises over the 3D workspace on scroll */}
        <main className="bottom-sheet" id="workspace-sheet">
          <div className="sheet-handle" aria-hidden="true" />

          <div
            className="dock"
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft') movePart(-1);
              if (event.key === 'ArrowRight') movePart(1);
            }}
          >
            <button
              type="button"
              className="btn btn-small btn-soft"
              aria-label="Previous part"
              onClick={() => movePart(-1)}
            >
              &larr;
            </button>
            <div className="tabs" ref={tabsRef}>
              {PARTS.map(({ id, name }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={selectedPart === id}
                  onClick={() => pickPart(id)}
                >
                  {name}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-small btn-soft"
              aria-label="Next part"
              onClick={() => movePart(1)}
            >
              &rarr;
            </button>
          </div>

          <section className="band band-tight">
            <div className="detail">
              <div aria-live="polite">
                <h3>{part.name}</h3>
                <p>{part.text(project)}</p>
                <code>{part.code(project)}</code>
              </div>
              <div ref={previewRef}>
                {project.preview && <SitePreview html={project.preview} name={project.name} />}
              </div>
              <pre className="log" ref={logRef} tabIndex={0} aria-label="Build output">
                {logs}
              </pre>
            </div>

            <p className="note">
              Drag an object to move it, or drag the space to turn it.{' '}
              {apiOnline
                ? 'Connected to API on :9002. Deploys open in a new page.'
                : 'Builds run in this browser tab. Nothing is published.'}
            </p>
          </section>
        </main>
      </div>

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
