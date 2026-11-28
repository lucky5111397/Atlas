import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

/**
 * Loads agent-runner/.env explicitly so the backend never falls back to a root .env,
 * regardless of whether it is launched from the repo root or inside agent-runner/.
 */
export function loadAgentRunnerEnv(): string | null {
  const candidates = [
    path.resolve(__dirname, '../.env'),
    path.resolve(__dirname, '../../../.env'),
    path.resolve(process.cwd(), 'agent-runner', '.env'),
    ...(path.basename(process.cwd()) === 'agent-runner'
      ? [path.resolve(process.cwd(), '.env')]
      : [])
  ];

  for (const envPath of candidates) {
    if (
      path.basename(path.dirname(envPath)) === 'agent-runner' &&
      fs.existsSync(envPath)
    ) {
      dotenv.config({ path: envPath });
      return envPath;
    }
  }

  return null;
}

loadAgentRunnerEnv();
