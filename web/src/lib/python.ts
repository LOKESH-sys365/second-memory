import { execFile } from "node:child_process";
import path from "node:path";

/**
 * Server-only bridge to the Phase 1 Python engine.
 * The Python package in ../src is the single source of truth for
 * vault/search/ask/graph — the web UI never reimplements it.
 * Only import this from Route Handlers / Server Components.
 */

const projectRoot = path.resolve(process.cwd(), ".."); // web/ -> project root
export const PROJECT_ROOT = projectRoot;

export function runPythonJson<T>(args: string[], timeoutMs = 30_000): Promise<T> {
  const python = process.env.PYTHON_BIN || "python";
  const srcDir = path.join(projectRoot, "src");
  const env = {
    ...process.env,
    PYTHONPATH: process.env.PYTHONPATH
      ? `${srcDir}${path.delimiter}${process.env.PYTHONPATH}`
      : srcDir,
  };
  return new Promise((resolve, reject) => {
    execFile(
      python,
      ["-m", "second_brain", ...args],
      { cwd: projectRoot, env, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.trim() || err.message));
          return;
        }
        try {
          resolve(JSON.parse(stdout.trim()) as T);
        } catch {
          reject(new Error(`Engine returned non-JSON output: ${stdout.slice(0, 300)}`));
        }
      },
    );
  });
}
