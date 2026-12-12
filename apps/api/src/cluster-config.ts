import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";

// How many CPUs this process may really use. In a container, os.availableParallelism()
// reports the host's cores, not the container's share: a Render Free instance gets
// 0.1 CPU on a many-core host. The container's limit is in its cgroup files: cpu.max
// ("quota period", or "max period" when unlimited) on cgroup v2, or cpu.cfs_quota_us
// and cpu.cfs_period_us (quota -1 when unlimited) on the older cgroup v1.
function readCgroupLimit() {
  try {
    return readFileSync("/sys/fs/cgroup/cpu.max", "utf8");
  } catch {
    const v1 = (file: string) => readFileSync(`/sys/fs/cgroup/cpu/${file}`, "utf8").trim();
    return `${v1("cpu.cfs_quota_us")} ${v1("cpu.cfs_period_us")}`;
  }
}

// Returns null when there is no CPU limit to read (no container limit, macOS, Windows).
export function cpuBudget(readLimit = readCgroupLimit, cores = availableParallelism()): number | null {
  try {
    const [quota, period] = readLimit().trim().split(/\s+/);
    if (quota !== "max" && Number(quota) > 0 && Number(period) > 0) return Math.min(cores, Number(quota) / Number(period));
  } catch { /* No CPU limit files. */ }
  return null;
}

// WEB_CONCURRENCY wins when set (Render and Heroku use this name). Otherwise one worker per
// whole CPU of the container's limit, and never fewer than one. Below one full CPU, extra
// workers would only take turns on the same slice of CPU and use more memory, so the API
// runs as a single process. With no limit to read, it also runs one process: the host's
// core count says nothing about what this instance is allowed to use, and guessing high
// could run a small instance out of memory. Set WEB_CONCURRENCY to use cluster mode there.
export function workerCount(env: NodeJS.ProcessEnv = process.env, cpus = cpuBudget()): number {
  const configured = env.WEB_CONCURRENCY;
  if (configured !== undefined && configured !== "") {
    if (!/^\d{1,2}$/.test(configured) || Number(configured) < 1 || Number(configured) > 32) throw new Error("WEB_CONCURRENCY must be a whole number from 1 to 32.");
    return Number(configured);
  }
  return Math.max(1, Math.floor(cpus ?? 1));
}
