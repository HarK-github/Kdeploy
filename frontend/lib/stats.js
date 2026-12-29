// The numbers in the middle of the workspace. deployments come newest first.
export function projectStats(deployments, files) {
  const builds = deployments
    .filter((d) => (d.status === 'READY' || d.status === 'FAIL') && d.startedAt && d.finishedAt)
    .map((d) => ({ id: d.id, worked: d.status === 'READY', createdAt: d.createdAt, ms: new Date(d.finishedAt) - new Date(d.startedAt) }));
  return {
    builds,
    worked: builds.filter((build) => build.worked).length,
    versions: deployments.filter((d) => d.available).length,
    fileCount: files?.length ?? 0,
    bytes: (files ?? []).reduce((sum, file) => sum + (file.size || 0), 0),
  };
}
