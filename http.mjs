export const PRIVATE = {
  "Cache-Control": "private, no-store",
  "Netlify-CDN-Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  Vary: "Cookie",
};
export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function requireValue(ok, message, status = 400) {
  if (!ok) throw new Problem(status, message);
}
export const json = (data, status = 200, extra = {}) =>
  Response.json(data, { status, headers: { ...PRIVATE, ...extra } });
export function sameOrigin(req) {
  requireValue(
    req.headers.get("origin") === new URL(req.url).origin,
    "Open the tracker on its own website to make changes.",
    403,
  );
}
export async function readJson(req, limit = 4096) {
  sameOrigin(req);
  requireValue(
    (req.headers.get("content-type") || "").startsWith("application/json"),
    "Send this request as JSON.",
    415,
  );
  requireValue(Number(req.headers.get("content-length")) <= limit, "Request too large.", 413);
  const raw = await req.text();
  requireValue(raw.length <= limit, "Request too large.", 413);
  try {
    const data = JSON.parse(raw);
    requireValue(data && typeof data === "object" && !Array.isArray(data), "Invalid form.");
    return data;
  } catch {
    throw new Problem(400, "The form could not be read.");
  }
}
export function failure(err) {
  if (err instanceof Problem) return json({ error: err.message }, err.status);
  console.error("Calibration service error", err?.name || "Error");
  return json({ error: "The tracker is temporarily unavailable. Please try again." }, 503);
}
