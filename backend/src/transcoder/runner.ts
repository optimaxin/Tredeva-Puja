import { spawn } from 'node:child_process';

export interface RunResult {
  code: number;
  stdout: string;
  /** The last few KB only. */
  stderrTail: string;
}

/** Runs a program with an argv array (never a shell). The pipeline talks to ffmpeg/ffprobe only through this. */
export interface CommandRunner {
  run(cmd: string, args: readonly string[], opts?: { timeoutMs?: number }): Promise<RunResult>;
}

const MAX_STDOUT = 4 * 1024 * 1024;
const STDERR_TAIL = 8 * 1024;

/** The real runner (child_process.spawn). Kills the process when the timeout passes. */
export class SpawnRunner implements CommandRunner {
  run(cmd: string, args: readonly string[], opts: { timeoutMs?: number } = {}): Promise<RunResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(cmd, [...args], { stdio: ['ignore', 'pipe', 'pipe'], shell: false });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const timer = opts.timeoutMs
        ? setTimeout(() => {
            timedOut = true;
            child.kill('SIGKILL');
          }, opts.timeoutMs)
        : null;
      child.stdout.on('data', (d: Buffer) => {
        if (stdout.length < MAX_STDOUT) stdout += d.toString('utf8');
      });
      child.stderr.on('data', (d: Buffer) => {
        stderr = (stderr + d.toString('utf8')).slice(-STDERR_TAIL);
      });
      child.on('error', (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        if (timer) clearTimeout(timer);
        if (timedOut) {
          reject(new Error(`${cmd} timed out after ${Math.round((opts.timeoutMs ?? 0) / 1000)} s`));
          return;
        }
        resolve({ code: code ?? -1, stdout, stderrTail: stderr });
      });
    });
  }
}
