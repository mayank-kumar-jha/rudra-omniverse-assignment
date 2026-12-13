import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function proxy(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  if (!path.every((part) => /^[a-zA-Z0-9_-]+$/.test(part))) {
    return NextResponse.json({ error: "Route not found." }, { status: 404 });
  }

  const write = request.method !== "GET";
  const origin = request.headers.get("origin");
  if (write && origin) {
    const host = request.headers.get("host");
    const proto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.slice(0, -1);
    if (origin !== request.nextUrl.origin && origin !== proto + "://" + host) {
      return NextResponse.json({ error: "Cross-origin requests are unavailable." }, { status: 403 });
    }
  }
  if (write && request.headers.get("sec-fetch-site") === "cross-site") {
    return NextResponse.json({ error: "Cross-origin requests are unavailable." }, { status: 403 });
  }

  const body = write ? await request.text() : undefined;
  if (body && new TextEncoder().encode(body).length > 24 * 1024) {
    return NextResponse.json({ error: "Request body is too large." }, { status: 413 });
  }
  const upstream = new URL("/api/" + path.join("/") + request.nextUrl.search, process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000");
  const headers = new Headers();
  for (const name of ["content-type", "cookie"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  try {
    const response = await fetch(upstream, {
      method: request.method, headers, body, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(58000),
    });
    const outgoing = new Headers({ "cache-control": "no-store" });
    for (const name of ["content-type", "ratelimit", "ratelimit-policy", "retry-after"]) {
      const value = response.headers.get(name);
      if (value) outgoing.set(name, value);
    }
    for (const cookie of response.headers.getSetCookie()) outgoing.append("set-cookie", cookie);
    return new NextResponse(response.body, { status: response.status, headers: outgoing });
  } catch {
    return NextResponse.json({ error: "The backend is unavailable. Try again in a moment." }, { status: 502 });
  }
}

export { proxy as GET, proxy as POST, proxy as PATCH };
