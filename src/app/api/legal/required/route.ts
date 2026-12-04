import { NextResponse } from "next/server";
import { REQUIRED_LEGAL } from "@/lib/legal";

/**
 * The versions of each legal document the server currently requires. The browser asks instead of comparing
 * against a version compiled into its own bundle, so a tab left open across a deploy never prompts by mistake.
 */
export async function GET() {
  return NextResponse.json(REQUIRED_LEGAL, { headers: { "Cache-Control": "no-store" } });
}
