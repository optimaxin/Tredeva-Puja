// Same-origin bandwidth probe for the pre-call network test (src/lib/live/network.ts).
// GET ?bytes=N answers N bytes (capped), POST swallows a small body. Nothing is stored or logged.
export const dynamic = "force-dynamic";

const MAX_DOWN = 512 * 1024;
const MAX_UP = 512 * 1024;
const HEADERS = {
  "Cache-Control": "no-store",
  "Content-Type": "application/octet-stream",
};

export function GET(request: Request) {
  const raw = Number(new URL(request.url).searchParams.get("bytes") ?? 1);
  const bytes = Number.isFinite(raw)
    ? Math.min(Math.max(Math.floor(raw), 1), MAX_DOWN)
    : 1;
  return new Response(new Uint8Array(bytes), { headers: HEADERS });
}

export async function POST(request: Request) {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_UP) return new Response(null, { status: 413, headers: HEADERS });
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > MAX_UP)
    return new Response(null, { status: 413, headers: HEADERS });
  return Response.json(
    { received: buffer.byteLength },
    { headers: { "Cache-Control": "no-store" } },
  );
}
