// Supabase 저장소의 시연 데이터 초기화: 실제 supabase-js 가 보내는 요청(순서·대상·조건)을 가짜 fetch 로 확인한다.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSupabaseRepo } from "@/lib/db/supabase";
import { buildSeed, DEMO_STORE_ID } from "@/lib/db/seed";

afterEach(() => vi.unstubAllGlobals());

describe("Supabase resetStore", () => {
  it("고객 확인 → 판정 기록 → 예약 → 통화 순서로 이 매장 것만 지우고, 매장·매장 정보·예약을 시드로 upsert", async () => {
    const calls: { method: string; table: string; query: string; prefer: string; body: unknown }[] = [];
    const deleted: Record<string, number> = { confirmations: 2, actions_log: 9, reservations: 6, calls: 3 };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      const url = new URL(req.url);
      const table = url.pathname.split("/").pop() as string;
      const text = req.method === "DELETE" ? "" : await req.text();
      calls.push({
        method: req.method,
        table,
        query: url.search,
        prefer: req.headers.get("prefer") ?? "",
        body: text ? JSON.parse(text) : null,
      });
      if (req.method === "DELETE") {
        return new Response(null, { status: 204, headers: { "content-range": `*/${deleted[table]}` } });
      }
      return new Response(null, { status: 201 });
    });
    const repo = createSupabaseRepo("https://example.supabase.co", "service-role-test");
    const seed = buildSeed("2026-11-30");
    const counts = await repo.resetStore({ store: seed.stores[0], profile: seed.profiles[0], reservations: seed.reservations });

    expect(counts).toEqual({ confirmations: 2, actions: 9, reservations: 6, calls: 3 });
    expect(calls.map((c) => `${c.method} ${c.table}`)).toEqual([
      "DELETE confirmations",
      "DELETE actions_log",
      "DELETE reservations",
      "DELETE calls",
      "POST stores",
      "POST store_profile",
      "POST reservations",
    ]);
    for (const c of calls.slice(0, 4)) {
      expect(c.query).toBe(`?store_id=eq.${DEMO_STORE_ID}`);
      expect(c.prefer).toContain("count=exact");
    }
    // upsert (on conflict 병합)
    for (const c of calls.slice(4)) expect(c.prefer).toContain("resolution=merge-duplicates");
    expect(calls[4].query).toContain("on_conflict=id");
    expect(calls[4].body).toMatchObject({ id: DEMO_STORE_ID, name: "소담식당", allow_ai_calls: true, group_threshold: 6, max_turns: 12 });
    expect(calls[4].body).not.toHaveProperty("created_at");
    expect(calls[5].query).toContain("on_conflict=store_id");
    expect(calls[5].body).toMatchObject({ store_id: DEMO_STORE_ID, approved: true, source: "seed" });
    expect((calls[6].body as unknown[]).length).toBe(4);
  });

  it("지우기가 실패하면 멈추고 이유를 알린다 (다시 누르면 같은 결과가 되도록 순서 유지)", async () => {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      if (new URL(req.url).pathname.endsWith("/actions_log")) {
        return new Response(JSON.stringify({ message: "permission denied" }), {
          status: 403,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(null, { status: 204, headers: { "content-range": "*/0" } });
    });
    const repo = createSupabaseRepo("https://example.supabase.co", "service-role-test");
    const seed = buildSeed("2026-11-30");
    await expect(
      repo.resetStore({ store: seed.stores[0], profile: seed.profiles[0], reservations: seed.reservations }),
    ).rejects.toThrow(/판정 기록 초기화 실패: permission denied/);
  });
});
