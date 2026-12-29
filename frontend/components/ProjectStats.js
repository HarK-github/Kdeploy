import Link from 'next/link';
import { formatBytes, formatDuration, timeAgo } from '@/lib/api';
import { projectStats } from '@/lib/stats';

const time = (ms) => formatDuration(new Date(0), new Date(ms));

export default function ProjectStats({ project, busy }) {
  const { builds, worked, versions, fileCount, bytes } = projectStats(project.Deployment, project.files);
  const last = builds[0];
  const recent = builds.slice(0, 8).reverse(); // oldest on the left
  const longest = Math.max(...recent.map((build) => build.ms));

  return (
    <section className="stats" aria-label={`Numbers for ${project.name}`}>
      <p className="stat-main">
        <strong>{busy ? 'Building' : last ? time(last.ms) : 'No builds yet'}</strong>
        <span>
          {busy ? 'Follow it in the log below' : last ? `Last build, ${last.worked ? 'finished' : 'failed'} ${timeAgo(last.createdAt)}` : 'Press Deploy to make the first one'}
        </span>
      </p>

      <dl>
        <div>
          <dt>Site size</dt>
          <dd>{fileCount ? formatBytes(bytes) : 'None'}</dd>
          <dd>{fileCount ? `${fileCount} files online` : 'Nothing online yet'}</dd>
        </div>
        <div>
          <dt>Builds that worked</dt>
          <dd>{worked} of {builds.length}</dd>
          <dd>{builds.length - worked ? `${builds.length - worked} failed` : 'None failed'}</dd>
        </div>
        {!project.browser && (
          <div>
            <dt>Versions kept</dt>
            <dd>{versions}</dd>
            <dd>{versions > 1 ? <Link href={`/projects/${project.id}`}>Go back to one</Link> : 'Deploy again to add one'}</dd>
          </div>
        )}
      </dl>

      {recent.length > 1 && (
        <figure>
          <figcaption>Build times, newest on the right</figcaption>
          <ol>
            {recent.map((build) => {
              const bar = (
                <>
                  <span>{time(build.ms)}</span>
                  <i className={build.worked ? undefined : 'bad'} style={{ height: `${Math.max(4, (build.ms / longest) * 72)}px` }} />
                  <small>{build.worked ? 'OK' : 'Failed'}</small>
                </>
              );
              const label = `${build.worked ? 'Finished' : 'Failed'} after ${time(build.ms)}, ${timeAgo(build.createdAt)}`;
              return (
                <li key={build.id} title={label}>
                  {project.browser ? <div>{bar}</div> : <Link href={`/deployments/${build.id}`} aria-label={`${label}. Open the log`}>{bar}</Link>}
                </li>
              );
            })}
          </ol>
        </figure>
      )}
    </section>
  );
}
