import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import Icon from '@/components/Icon';
import Wave from '@/components/Wave';
import { formatBytes, formatDuration, getFile, getOutput, hasPreview, siteHost, siteUrl, statusText, timeAgo } from '@/lib/api';
import { PIPELINE_STEPS, repoSlug } from '@/lib/architecture';
import { toTree } from '@/lib/browserBuild';
import { APP_NAME } from '@/lib/config';
import { cleanLogLine, findError } from '@/lib/logs';
import { fileKinds, kindOf, projectStats } from '@/lib/stats';

// Loaded when its tab is opened, so the editor itself stays light.
const World3D = dynamic(() => import('@/components/World3D'), { ssr: false });

const BINARY = new Set(['Images', 'Fonts']);
const time = (ms) => formatDuration(new Date(0), new Date(ms));
const sizeOf = (files) => (files ?? []).reduce((sum, file) => sum + (file.size || 0), 0);

function Tree({ folder, openPath, onOpen }) {
  const entries = Object.entries(folder).sort(([a, x], [b, y]) => Boolean(y.directory) - Boolean(x.directory) || a.localeCompare(b));
  return entries.map(([name, node]) =>
    node.directory ? (
      <details key={name} open>
        <summary>{name}</summary>
        <div><Tree folder={node.directory} openPath={openPath} onOpen={onOpen} /></div>
      </details>
    ) : (
      <button key={name} type="button" className="row" aria-current={openPath === node.file.contents.path || undefined} onClick={() => onOpen(node.file.contents.path)}>
        <Icon name={kindOf(name).icon} />
        <span>{name}</span>
        <small>{formatBytes(node.file.contents.size)}</small>
      </button>
    )
  );
}

// Shows one published file. Pictures are drawn, code is text.
function FileView({ project, version, path }) {
  const [content, setContent] = useState({});
  const kind = kindOf(path).name;
  const built = project.built?.find((file) => file.path === path);
  const url = built || !version ? '' : `${siteUrl(version.id)}/${path}`;

  useEffect(() => {
    let active = true;
    setContent({});
    if (kind === 'Images' && built) {
      const blob = URL.createObjectURL(new Blob([built.contents], { type: path.endsWith('.svg') ? 'image/svg+xml' : '' }));
      setContent({ image: blob });
      return () => URL.revokeObjectURL(blob);
    }
    if (BINARY.has(kind)) return;
    if (built) setContent({ text: new TextDecoder().decode(built.contents) });
    else if (version) {
      getFile(version.id, path)
        .then((data) => active && setContent(data))
        .catch((err) => active && setContent({ error: err.message }));
    }
    return () => { active = false; };
  }, [version?.id, path, built, kind]);

  if (kind === 'Images' && (content.image || url)) return <div className="ed-image"><img src={content.image || url} alt={path} /></div>;
  if (kind === 'Fonts') return <p className="ed-empty">This is a font, so there&apos;s no text to show.</p>;
  if (content.error) return <p className="ed-empty">{content.error}</p>;
  if (content.text === undefined) return <p className="ed-empty">Loading {path}</p>;
  return (
    <>
      {content.cut && <p className="ed-note">Showing the first 200 KB. <a href={url} target="_blank" rel="noopener noreferrer">Open the whole file</a></p>}
      <pre className="ed-code" tabIndex={0} aria-label={path}>
        {content.text.split('\n').map((line, i) => <div key={i}>{line || ' '}</div>)}
      </pre>
    </>
  );
}

// What's known about one version, beside the table.
function Details({ project, version, isLive, busy, onClose, onPreview, onFiles, onMakeLive }) {
  const rows = [
    ['Commit', version.commitSha && <code>{version.commitSha.slice(0, 12)}</code>],
    ['Started', new Date(version.createdAt).toLocaleString()],
    ['Build time', formatDuration(version.startedAt, version.finishedAt)],
    ['Files', version.files && `${version.files.length}, ${formatBytes(sizeOf(version.files))}`],
    ['Its own address', hasPreview(version) && <a href={siteUrl(version.id)} target="_blank" rel="noopener noreferrer">{siteHost(version.id)}</a>],
  ];
  return (
    <aside className="ed-details" aria-label="Version details">
      <header>
        <h2>Version from {timeAgo(version.createdAt)}</h2>
        <button type="button" aria-label="Close details" onClick={onClose}>×</button>
      </header>
      <p>
        <span className={`status ${version.status}`}>{isLive ? 'Visitors see this version' : statusText(version, project.liveDeploymentId)}</span>
      </p>
      <dl>
        {rows.filter(([, value]) => value).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      <div>
        {version.available && !isLive && <button type="button" className="ed-button ed-deploy" disabled={busy} onClick={() => onMakeLive(version)}>Make live</button>}
        {hasPreview(version) && <button type="button" className="ed-button" onClick={() => onPreview(version.id)}>Preview</button>}
        {hasPreview(version) && <button type="button" className="ed-button" onClick={() => onFiles(version.id)}>Show its files</button>}
        {!project.browser && <Link className="ed-button" href={`/deployments/${version.id}`}>Full log</Link>}
      </div>
    </aside>
  );
}

// What the live server prints, asked for again every 3 seconds while the tab is open.
function AppLog({ id }) {
  const [text, setText] = useState('Loading...');
  const ref = useRef(null);

  useEffect(() => {
    let active = true;
    const load = () => getOutput(id)
      .then((log) => active && setText(log || 'The server has printed nothing yet.'))
      .catch((err) => active && setText(`Error: ${err.message}`));
    load();
    const timer = setInterval(load, 3000);
    return () => { active = false; clearInterval(timer); };
  }, [id]);

  useEffect(() => { ref.current.scrollTop = ref.current.scrollHeight; }, [text]);

  return <pre ref={ref} tabIndex={0} aria-label="App log">{text.split('\n').map(cleanLogLine).join('\n')}</pre>;
}

function Overview({ project, live, chosen, onChoose, ...actions }) {
  const { builds, worked, versions, fileCount, bytes } = projectStats(project.Deployment, project.files);
  const longest = Math.max(1, ...builds.slice(0, 10).map((build) => build.ms));
  return (
    <>
      <div className="ed-page">
        <dl>
          <div><dt>Last build</dt><dd>{builds[0] ? time(builds[0].ms) : 'None yet'}</dd></div>
          <div><dt>Site size</dt><dd>{fileCount ? formatBytes(bytes) : 'None yet'}</dd></div>
          <div><dt>Builds that worked</dt><dd>{worked} of {builds.length}</dd></div>
          {!project.browser && <div><dt>Versions kept</dt><dd>{versions}</dd></div>}
        </dl>

        <div className="ed-scroll">
          <table>
            <caption>Versions</caption>
            <thead><tr><th>Deployed</th><th>Status</th><th>Commit</th><th>Build time</th><th>Size</th></tr></thead>
            <tbody>
              {project.Deployment.length === 0 && <tr><td colSpan={5}>Nothing deployed yet. Press Deploy to make the first version.</td></tr>}
              {project.Deployment.slice(0, 10).map((d) => {
                const ms = builds.find((build) => build.id === d.id)?.ms;
                return (
                  <tr key={d.id} className={d.id === chosen?.id ? 'chosen' : undefined} onClick={() => onChoose(d.id)}>
                    {/* The button makes the row work from the keyboard. Its click also reaches the row. */}
                    <td><button type="button" aria-pressed={d.id === chosen?.id}>{timeAgo(d.createdAt)}</button></td>
                    <td><span className={`status ${d.status}`}>{d.id === live?.id ? (project.browser ? 'Built' : 'Live') : statusText(d, project.liveDeploymentId)}</span></td>
                    <td><code>{d.commitSha?.slice(0, 7)}</code></td>
                    <td>{ms !== undefined && <span className="ed-time"><i style={{ width: `${(ms / longest) * 90}px` }} />{time(ms)}</span>}</td>
                    <td>{d.files && formatBytes(sizeOf(d.files))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {fileCount > 0 && (
          <table className="ed-kinds">
            <caption>What visitors download</caption>
            <tbody>
              {fileKinds(project.files).map(({ name, icon, count, bytes: size }) => (
                <tr key={name}>
                  <td><Icon name={icon} /> {name}</td>
                  <td>{count} {count === 1 ? 'file' : 'files'}</td>
                  <td>{formatBytes(size)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {chosen && <Details project={project} version={chosen} isLive={chosen.id === live?.id} onClose={() => onChoose(null)} {...actions} />}
    </>
  );
}

// The workspace, laid out like a code editor: files and versions on the left, tabs in the middle, the build below.
export default function SiteEditor({ projects, project, busy, buildStep, logs, note, part, onPart, onProject, onNew, onDeploy, onDownload, onMakeLive }) {
  const [tab, setTab] = useState('overview');
  const [file, setFile] = useState('');
  const [pickedId, setPickedId] = useState(null); // the version being looked at; null means the live one
  const [chosenId, setChosenId] = useState(null); // the version whose details are open
  const [panel, setPanel] = useState('log');
  const [folded, setFolded] = useState(false);
  const [copied, setCopied] = useState(false);
  const logRef = useRef(null);

  const deployments = project.Deployment;
  const live = deployments.find((d) => d.id === project.liveDeploymentId) ?? deployments.find((d) => d.status === 'READY');
  const picked = deployments.find((d) => d.id === pickedId && d.available) ?? live;
  const isLive = picked === live;
  const files = picked?.files ?? project.files ?? [];
  const failed = project.status === 'FAIL' && !busy;
  const problems = failed ? findError(logs.split('\n')) : [];
  const { builds, worked } = projectStats(deployments, files);
  const status = project.browser && project.status === 'READY' ? 'Built' : statusText({ id: project.deploymentId, status: project.status }, project.liveDeploymentId);

  useEffect(() => {
    setPickedId(null);
    setChosenId(null);
    setCopied(false);
    setFile('');
    setTab((now) => (now === 'file' ? 'overview' : now));
  }, [project.id, project.liveDeploymentId]);

  useEffect(() => {
    setPanel(failed ? 'problems' : 'log');
    if (failed || busy) setFolded(false);
  }, [failed, busy, project.id]);

  useEffect(() => {
    if (project.preview) setTab('preview');
  }, [project.preview]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs, panel]);

  function preview(id) {
    setPickedId(id);
    setTab('preview');
  }

  const tabButton = (id, label) => (
    <button type="button" aria-current={tab === id || undefined} onClick={() => setTab(id)}>{label}</button>
  );

  return (
    <main className={folded ? 'ed folded' : 'ed'}>
      <header className="ed-top sea">
        <Wave />
        <Link className="brand" href="/">{APP_NAME}</Link>
        <select id="project-select" name="project" aria-label="Project" value={project.id} disabled={busy} onChange={(event) => onProject(event.target.value)}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <Link href="/projects">All projects</Link>
        <button type="button" className="ed-button ed-new" disabled={busy} onClick={onNew}>New project</button>
      </header>

      <aside className="ed-side" aria-label="Explorer">
        <details className="ed-section" open>
          <summary><h2>{isLive ? 'Files' : `Files from ${timeAgo(picked.createdAt)}`}</h2></summary>
          {!isLive && <button type="button" className="row" onClick={() => setPickedId(null)}>Back to the live files</button>}
          {files.length === 0 && <p>{live?.isServer ? 'This project is a server, so it has no published files.' : 'Your published files show up here.'}</p>}
          <Tree folder={toTree(files.map((f) => ({ path: f.path, contents: f })))} openPath={tab === 'file' ? file : ''} onOpen={(path) => { setFile(path); setTab('file'); }} />
        </details>

        <details className="ed-section ed-history" open>
          <summary><h2>Deployments ({deployments.length})</h2></summary>
          {deployments.length === 0 ? (
            <p>No deployments yet.</p>
          ) : (
            <ol className="ed-gitmap" aria-label="Deployment history">
              {deployments.slice(0, 12).map((d) => {
                const isCurrent = d.id === live?.id;
                const label = isCurrent ? (project.browser ? 'Built' : 'Live') : statusText(d, project.liveDeploymentId);
                return (
                  <li key={d.id}>
                    <button
                      type="button"
                      className={`row ed-commit ${d.status}`}
                      aria-current={chosenId === d.id ? 'true' : undefined}
                      onClick={() => { setChosenId(d.id); setTab('overview'); }}
                    >
                      <i className="ed-node" aria-hidden="true" />
                      <span>{d.commitSha ? d.commitSha.slice(0, 7) : d.id.slice(0, 7)}</span>
                      <small>{label} · {timeAgo(d.createdAt)}</small>
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </details>
      </aside>

      <section className="ed-main">
        <header className="ed-head">
          <h1>{project.name}</h1>
          <span className={`status ${project.status}`} role="status">{status}</span>
          {project.live && !project.browser && (
            <p>
              <a href={siteUrl(project.subDomain)} target="_blank" rel="noopener noreferrer">{siteHost(project.subDomain)}</a>
              <button type="button" onClick={() => navigator.clipboard?.writeText(siteUrl(project.subDomain)).then(() => setCopied(true)).catch(() => {})}>{copied ? 'Copied' : 'Copy'}</button>
            </p>
          )}
          <div>
            {project.built && <button type="button" className="ed-button" onClick={onDownload}>Download site</button>}
            {!project.browser && project.live && <a className="ed-button" href={siteUrl(project.subDomain)} target="_blank" rel="noopener noreferrer">Open site ↗</a>}
            <button type="button" className="ed-button ed-deploy" disabled={busy} onClick={onDeploy}>{busy ? 'Deploying…' : 'Deploy new version'}</button>
          </div>
        </header>
        <div className="ed-tabs">
          {tabButton('overview', 'Overview')}
          {tabButton('preview', 'Preview')}
          {tabButton('world', '3D view')}
          {file && (
            <span aria-current={tab === 'file' || undefined}>
              {tabButton('file', file.split('/').pop())}
              <button type="button" aria-label={`Close ${file}`} onClick={() => { setFile(''); if (tab === 'file') setTab('overview'); }}>×</button>
            </span>
          )}
        </div>

        <div className={`ed-body ed-${tab}`}>
          {tab === 'overview' && <Overview project={project} live={live} chosen={deployments.find((d) => d.id === chosenId)} onChoose={setChosenId} busy={busy} onPreview={preview} onFiles={setPickedId} onMakeLive={onMakeLive} />}
          {tab === 'file' && <FileView project={project} version={picked} path={file} />}
          {tab === 'world' && <World3D selected={part} buildStep={buildStep} project={project} busy={busy} logs={logs} onSelect={onPart} onMakeLive={onMakeLive} />}
          {tab === 'preview' && (project.preview ? (
            <iframe title={`Preview of ${project.name}`} sandbox="allow-scripts" srcDoc={project.preview} />
          ) : picked?.available || (project.live && !project.browser) ? (
            <>
              <div className="ed-address">
                <code>{siteHost(isLive ? project.subDomain : picked.id)}</code>
                {isLive ? <span>Visitors see this version</span> : (
                  <>
                    <span>Visitors don&apos;t see this version</span>
                    <button type="button" className="ed-button" disabled={busy} onClick={() => onMakeLive(picked)}>Make live</button>
                  </>
                )}
              </div>
              {/* credentialless: our pages are cross-origin isolated, which blocks normal frames. */}
              <iframe key={picked?.id} title={`Preview of ${project.name}`} src={siteUrl(isLive ? project.subDomain : picked.id)} sandbox="allow-scripts allow-same-origin allow-forms" credentialless />
            </>
          ) : <p className="ed-empty">Your site shows up here after a build that works.</p>)}
        </div>
      </section>

      <section className="ed-panel" aria-label="Build">
        <div className="ed-tabs">
          <button type="button" aria-current={panel === 'log' || undefined} onClick={() => setPanel('log')}>Build log</button>
          <button type="button" aria-current={panel === 'problems' || undefined} onClick={() => setPanel('problems')}>Problems{problems.length > 0 && ` (${problems.length})`}</button>
          {live?.isServer && <button type="button" aria-current={panel === 'app' || undefined} onClick={() => setPanel('app')}>App log</button>}
          {busy && (
            <ol aria-label="Build steps">
              {PIPELINE_STEPS.map(({ title }, i) => (
                <li key={title} className={i < buildStep ? 'done' : i === buildStep ? 'now' : undefined} aria-current={i === buildStep ? 'step' : undefined}>{title}</li>
              ))}
            </ol>
          )}
          <button type="button" className="ed-fold" aria-expanded={!folded} onClick={() => setFolded(!folded)}>{folded ? 'Show' : 'Hide'}</button>
        </div>
        {folded ? null : panel === 'app' && live?.isServer ? (
          <AppLog id={live.id} />
        ) : panel === 'log' || panel === 'app' ? (
          <pre ref={logRef} tabIndex={0} aria-label="Build output">{logs}</pre>
        ) : (
          <pre tabIndex={0} aria-label="Problems" className={problems.length ? 'bad' : undefined}>
            {problems.length ? `${problems.join('\n')}\n\n${project.live ? 'Visitors still see the version before this build.' : 'Nothing was put online.'}` : 'No problems in the last build.'}
          </pre>
        )}
      </section>

      <footer className="ed-status">
        <a href={project.gitURL} target="_blank" rel="noopener noreferrer"><Icon name="branch" /> <span>{repoSlug(project.gitURL)}</span> {live?.commitSha && <code>{live.commitSha.slice(0, 7)}</code>}</a>
        <span>{note}</span>
        <span>{files.length} files, {formatBytes(sizeOf(files))}</span>
        <span>{worked} of {builds.length} builds worked</span>
      </footer>
    </main>
  );
}
