import { canCaptureAnalytics, postHogConfig } from "@/lib/analytics-server";

const privateHeaders = { "Cache-Control": "private, no-store" };

/** Give the browser the public project token only after the server verifies analytics eligibility. */
export async function GET(req: Request) {
  try {
    const config = postHogConfig();
    if (!config || !(await canCaptureAnalytics(req))) return new Response(null, { status: 204, headers: privateHeaders });
    return Response.json(config, { headers: privateHeaders });
  } catch {
    return new Response(null, { status: 204, headers: privateHeaders });
  }
}
