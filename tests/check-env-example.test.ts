import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const node = process.platform === "win32" ? "node.exe" : "node";
const script = path.join(root, "scripts", "check-env-example.mjs");

describe("check:env-example script", () => {
  it("passes when .env.example documents required operator keys", () => {
    const out = execFileSync(node, [script], { cwd: root, encoding: "utf8" });
    expect(out).toMatch(/documents \d+ required operator keys/);
  });
});