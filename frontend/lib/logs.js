const ANSI_CODES = /\x1b\[[0-9;?]*[A-Za-z]?/g;

export const STAGE_STEP = {
  clone: 0,
  install: 1,
  build: 2,
  upload: 3,
  ready: 4,
  fail: -1,
};

export function cleanLogLine(raw) {
  return String(raw || '').replace(/^Err: /, '').replace(ANSI_CODES, '').trim();
}

export function inferStep(line, current) {
  if (/upload|dist\//i.test(line)) return Math.max(current, 3);
  if (/build|vite|transforming/i.test(line)) return Math.max(current, 2);
  if (/npm install|added |executing script/i.test(line)) return Math.max(current, 1);
  return current;
}

export function stageToStep(stage, line, current = 0) {
  if (stage && stage in STAGE_STEP) return STAGE_STEP[stage];
  return inferStep(line, current);
}

// Socket messages are JSON like {"log":"...","stage":"build","deploymentId":"..."};
// anything else, such as the join notice or messages from another deploy, is ignored.
export function parseLog(message, expectedDeploymentId) {
  let data;
  try {
    data = JSON.parse(message);
  } catch {
    return null;
  }
  if (expectedDeploymentId && data.deploymentId && data.deploymentId !== expectedDeploymentId) {
    return null;
  }
  const line = cleanLogLine(data.log);
  if (!line) return null;
  return { line, step: stageToStep(data.stage, line, 0), files: data.files };
}

// The lines that say why a build failed, so nobody has to search the whole log.
export function findError(lines) {
  const all = lines.flatMap((line) => line.split('\n'));
  const at = all.findIndex((line) => /\berror\b(?! Command)|ERR!|Stopped after|Couldn't run|restarted during/i.test(line) && !/npm (warn|notice)/i.test(line));
  return at === -1 ? [] : all.slice(at, at + 4).filter((line) => line.trim());
}

// How long each step took, in ms, from the saved logs. A step ends when the next one starts.
export function stepTimes(entries, finishedAt) {
  const starts = [];
  for (const { stage, createdAt } of entries) {
    const step = STAGE_STEP[stage];
    if (step >= 0 && starts[step] === undefined) starts[step] = new Date(createdAt).getTime();
  }
  return [0, 1, 2, 3].map((step) => {
    if (starts[step] === undefined) return undefined;
    const next = starts.slice(step + 1).find((start) => start !== undefined) ?? new Date(finishedAt).getTime();
    return next - starts[step];
  });
}
