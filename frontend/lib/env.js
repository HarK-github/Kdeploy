// "NAME=value" lines, like a .env file -> { NAME: 'value' }
export function parseEnv(text) {
  const env = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) throw new Error(`Write each variable as NAME=value. This line isn't: ${line}`);
    env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  return env;
}

export const formatEnv = (env) => Object.entries(env).map(([name, value]) => `${name}=${value}`).join('\n');
