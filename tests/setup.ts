import { afterEach, vi } from "vitest";

vi.mock("server-only", () => ({}));

type AfterTask = Promise<unknown> | (() => unknown);
const afterTasks: AfterTask[] = [];

vi.mock("next/server", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/server")>(),
  // Route unit tests invoke handlers directly, outside Next's request lifecycle.
  after: (task: AfterTask) => { afterTasks.push(task); },
}));

export async function flushAfterTasks() {
  while (afterTasks.length) {
    const tasks = afterTasks.splice(0);
    await Promise.all(tasks.map(async (task) => typeof task === "function" ? task() : task));
  }
}

afterEach(flushAfterTasks);
