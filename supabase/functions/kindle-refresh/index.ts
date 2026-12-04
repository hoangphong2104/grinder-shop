// Edge Function `kindle-refresh` - app gọi sau khi đổi chế độ Kindle (bán hàng / thường) ⇒ nhờ GitHub vẽ lại
// dashboard ngay (repository_dispatch "refresh" vào repo kindle-dashboard), khỏi đợi lượt 15 phút.
//
//  - Chỉ người đã đăng nhập (JWT) gọi được; function không đọc / ghi bảng nào.
//  - Token GitHub (fine-grained, chỉ repo kindle-dashboard, Contents: Read and write) nằm trong secret
//    KINDLE_DISPATCH_TOKEN của Supabase - không bao giờ tới trình duyệt.
//  - Chưa có secret ⇒ trả { ok: false, reason: "not_configured" } (200) để app im lặng, Kindle vẫn đổi ở lượt 15 phút.

import { createClient } from "npm:@supabase/supabase-js@2";

export const DEFAULT_ALLOWED_ORIGINS = ["https://hoangphong2104.github.io", "http://localhost:5173"];
export const DEFAULT_REPO = "hoangphong2104/kindle-dashboard";

export type Deps = {
  env: (key: string) => string | undefined;
  fetch: typeof fetch;
  getUser?: (url: string, key: string, jwt: string) => Promise<string | null>;
};

function corsHeaders(origin: string | null, allowed: string[], req: Request): Record<string, string> {
  const h: Record<string, string> = { Vary: "Origin" };
  if (origin && allowed.includes(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    h["Access-Control-Allow-Headers"] = req.headers.get("Access-Control-Request-Headers") ??
      "authorization, x-client-info, apikey, content-type";
    h["Access-Control-Max-Age"] = "86400";
  }
  return h;
}

const json = (status: number, body: unknown, cors: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });

async function defaultGetUser(url: string, key: string, jwt: string): Promise<string | null> {
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await sb.auth.getUser(jwt);
  return error ? null : data?.user?.id ?? null;
}

export function createHandler(deps: Deps): (req: Request) => Promise<Response> {
  const getUser = deps.getUser ?? defaultGetUser;
  return async (req: Request): Promise<Response> => {
    const allowed = deps.env("ALLOWED_ORIGINS")?.split(",").map((s) => s.trim()).filter(Boolean) ?? DEFAULT_ALLOWED_ORIGINS;
    const origin = req.headers.get("Origin");
    const cors = corsHeaders(origin, allowed, req);
    if (origin && !allowed.includes(origin)) return json(403, { ok: false, reason: "forbidden" }, cors);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return json(405, { ok: false, reason: "method" }, cors);

    const url = deps.env("SUPABASE_URL");
    const key = deps.env("SUPABASE_ANON_KEY") ?? req.headers.get("apikey") ?? undefined;
    const jwt = /^Bearer\s+(.+)$/i.exec(req.headers.get("Authorization") ?? "")?.[1]?.trim();
    if (!url || !key || !jwt || !(await getUser(url, key, jwt))) return json(401, { ok: false, reason: "not_authenticated" }, cors);

    const gh = deps.env("KINDLE_DISPATCH_TOKEN");
    if (!gh) return json(200, { ok: false, reason: "not_configured" }, cors);
    const repo = deps.env("KINDLE_REPO") ?? DEFAULT_REPO;
    try {
      const r = await deps.fetch(`https://api.github.com/repos/${repo}/dispatches`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${gh}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
          "User-Agent": "kindle-refresh",
        },
        body: JSON.stringify({ event_type: "refresh" }),
      });
      if (r.status === 204) return json(200, { ok: true }, cors);
      console.log(JSON.stringify({ fn: "kindle-refresh", event: "github_error", status: r.status }));
      return json(200, { ok: false, reason: "github", status: r.status }, cors);
    } catch (_e) {
      return json(200, { ok: false, reason: "network" }, cors);
    }
  };
}

if (Deno.env.get("KINDLE_REFRESH_TEST") !== "1") {
  Deno.serve(createHandler({ env: (k) => Deno.env.get(k), fetch: (...args) => fetch(...args) }));
}
