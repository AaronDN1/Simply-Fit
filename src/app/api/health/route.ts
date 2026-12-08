import { NextResponse } from "next/server";

export const runtime = "nodejs";

/** Cheap liveness probe for uptime monitors. No database or Stripe calls. */
export async function GET() {
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}