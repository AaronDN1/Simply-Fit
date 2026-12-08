import { expect, it } from "vitest";
import { POST } from "@/app/api/health/ingest/route";

it("keeps the native write endpoint closed during the web launch", async () => {
  const response = POST();
  expect(response.status).toBe(503);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toMatchObject({ error: expect.stringContaining("unavailable") });
});
