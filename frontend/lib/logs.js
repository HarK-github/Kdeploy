const ANSI_CODES = /\x1b\[[0-9;?]*[A-Za-z]/g;

// Socket messages are JSON like {"log":"..."}; anything else, such as the join notice, is ignored.
export function parseLog(message) {
  try {
    return JSON.parse(message).log.replace(/^Err: /, '').replace(ANSI_CODES, '').trim();
  } catch {
    return '';
  }
}

// The API only reports "building", so the pipeline step is guessed from the output. It never goes back.
export function inferStep(line, current) {
  if (/upload|dist\//i.test(line)) return Math.max(current, 3);
  if (/build|vite|transforming/i.test(line)) return Math.max(current, 2);
  if (/npm install|added |executing script/i.test(line)) return Math.max(current, 1);
  return current;
}
