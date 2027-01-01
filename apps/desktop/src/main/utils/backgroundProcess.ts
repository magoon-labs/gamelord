import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Wrap a command so the OS runs it at background priority.
 *
 * On macOS, `taskpolicy -b` keeps the process on the efficiency cores and
 * throttles its disk access, which plain `nice` doesn't.
 */
function atBackgroundPriority(command: string, args: Array<string>): [string, Array<string>] {
  switch (process.platform) {
    case "darwin":
      return ["/usr/sbin/taskpolicy", ["-b", command, ...args]];
    case "win32":
      return [command, args];
    default:
      return ["nice", ["-n", "19", command, ...args]];
  }
}

/**
 * Run bulk file work in a separate low-priority process, so it can't block the
 * main process, fill its shared thread pool, or compete with a running game.
 * Aborting the signal kills the process.
 */
export async function runInBackground(
  command: string,
  args: Array<string>,
  signal?: AbortSignal,
): Promise<void> {
  const [file, fileArgs] = atBackgroundPriority(command, args);
  await execFileAsync(file, fileArgs, { signal });
}
