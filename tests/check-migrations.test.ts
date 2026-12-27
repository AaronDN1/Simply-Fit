import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const node = process.platform === "win32" ? "node.exe" : "node";
const script = path.join(root, "scripts", "check-migrations.mjs");

describe("check:migrations script", () => {
  it("passes when supabase migrations are contiguous through 0019", () => {
    const out = execFileSync(node, [script], { cwd: root, encoding: "utf8" });
    expect(out).toMatch(/Migrations OK: 0001–0019/);
  });
});