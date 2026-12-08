/** Native imports stay unavailable until a supported companion and atomic import are ready. */
export function POST() {
  return Response.json(
    { error: "Phone health sync is unavailable. You can log steps, sleep, and weight in the app." },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}
