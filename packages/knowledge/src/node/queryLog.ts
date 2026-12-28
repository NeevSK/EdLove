import fs from 'node:fs';
import path from 'node:path';
import type { AgentQueryLogEntry } from '../core/index.js';
import type { QueryLogSink } from '../oxigraph/index.js';

export class JsonlQueryLogSink implements QueryLogSink {
  constructor(private readonly filePath: string) {}

  append(entry: AgentQueryLogEntry): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, 'utf8');
  }

  list(limit = 50): AgentQueryLogEntry[] {
    if (!fs.existsSync(this.filePath)) return [];
    const lines = fs
      .readFileSync(this.filePath, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);
    const parsed: AgentQueryLogEntry[] = [];
    for (let i = lines.length - 1; i >= 0 && parsed.length < limit; i--) {
      const line = lines[i];
      if (!line) continue;
      try {
        parsed.push(JSON.parse(line) as AgentQueryLogEntry);
      } catch {
        // Ignore malformed partial lines
      }
    }
    return parsed;
  }
}
