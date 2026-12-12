// Test `kindle-refresh` (Deno): KINDLE_REFRESH_TEST=1 deno test supabase/functions/kindle-refresh/test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { createHandler } from "./index.ts";

const ORIGIN = "https://hoangphong2104.github.io";
function setup(env: Record<string, string>, ghStatus = 204, user: string | null = "u1") {
  const calls: { url: string; init?: RequestInit }[] = [];
  const h = createHandler({
    env: (k) => ({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon", ...env })[k],
    fetch: (async (url: string, init?: RequestInit) => { calls.push({ url, init }); return new Response(null, { status: ghStatus }); }) as typeof fetch,
    getUser: async () => user,
    checkCron: async (_u, _k, s) => s === "dung",
  });
  return { h, calls };
}
const req = (headers: Record<string, string> = { Authorization: "Bearer jwt", Origin: ORIGIN }, method = "POST") =>
  new Request("https://x/functions/v1/kindle-refresh", { method, headers });

Deno.test("gửi repository_dispatch refresh tới repo kindle-dashboard", async () => {
  const { h, calls } = setup({ KINDLE_DISPATCH_TOKEN: "ghp" });
  const r = await h(req());
  assertEquals(await r.json(), { ok: true });
  assertEquals(calls[0].url, "https://api.github.com/repos/hoangphong2104/kindle-dashboard/dispatches");
  assertEquals(JSON.parse(String(calls[0].init?.body)), { event_type: "refresh" });
  assertEquals((calls[0].init?.headers as Record<string, string>).Authorization, "Bearer ghp");
  assertEquals(r.headers.get("Access-Control-Allow-Origin"), ORIGIN);
});
Deno.test("chưa có token GitHub ⇒ not_configured, không gọi GitHub", async () => {
  const { h, calls } = setup({});
  assertEquals(await (await h(req())).json(), { ok: false, reason: "not_configured" });
  assertEquals(calls.length, 0);
});
Deno.test("không đăng nhập ⇒ 401", async () => {
  const { h, calls } = setup({ KINDLE_DISPATCH_TOKEN: "ghp" }, 204, null);
  assertEquals((await h(req())).status, 401);
  assertEquals((await h(req({ Origin: ORIGIN }))).status, 401);
  assertEquals(calls.length, 0);
});
Deno.test("origin lạ ⇒ 403; OPTIONS ⇒ 204", async () => {
  const { h } = setup({ KINDLE_DISPATCH_TOKEN: "ghp" });
  assertEquals((await h(req({ Authorization: "Bearer jwt", Origin: "https://evil.example" }))).status, 403);
  assertEquals((await h(req({ Origin: ORIGIN }, "OPTIONS"))).status, 204);
});
Deno.test("GitHub từ chối ⇒ ok false kèm status", async () => {
  const { h } = setup({ KINDLE_DISPATCH_TOKEN: "ghp" }, 401);
  assertEquals(await (await h(req())).json(), { ok: false, reason: "github", status: 401 });
});
Deno.test("lịch pg_cron: secret đúng ⇒ gọi GitHub, sai ⇒ 401 (kể cả kèm JWT)", async () => {
  const a = setup({ KINDLE_DISPATCH_TOKEN: "ghp" }, 204, null);
  assertEquals(await (await a.h(req({ "x-kindle-cron": "dung" }))).json(), { ok: true });
  assertEquals(a.calls.length, 1);
  const b = setup({ KINDLE_DISPATCH_TOKEN: "ghp" });
  assertEquals((await b.h(req({ "x-kindle-cron": "sai", Authorization: "Bearer jwt" }))).status, 401);
  assertEquals(b.calls.length, 0);
});
