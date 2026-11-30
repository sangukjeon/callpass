// Supabase(Postgres) 저장소. 서버에서만 service role 키로 접근한다 (브라우저에 노출 금지).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ActionLog, Call, Confirmation, Reservation, Store, StoreProfile } from "../types";
import { nowIso } from "../time";
import type { Repo } from "./repo";

function check<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`Supabase ${what} 실패: ${res.error.message}`);
  if (res.data === null) throw new Error(`Supabase ${what} 결과 없음`);
  return res.data;
}

function maybe<T>(res: { data: T | null; error: { message: string } | null }, what: string): T | null {
  if (res.error) throw new Error(`Supabase ${what} 실패: ${res.error.message}`);
  return res.data;
}

export function createSupabaseRepo(url: string, serviceRoleKey: string): Repo {
  const db: SupabaseClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return {
    kind: "supabase",

    async getStore(id) {
      return maybe<Store>(await db.from("stores").select("*").eq("id", id).maybeSingle(), "매장 조회");
    },
    async updateStore(id, patch) {
      return check<Store>(
        await db.from("stores").update(patch).eq("id", id).select("*").single(),
        "매장 수정",
      );
    },

    async getProfile(storeId) {
      return maybe<StoreProfile>(
        await db.from("store_profile").select("*").eq("store_id", storeId).maybeSingle(),
        "매장 정보 조회",
      );
    },
    async upsertProfile(profile) {
      return check<StoreProfile>(
        await db
          .from("store_profile")
          .upsert({ ...profile, updated_at: nowIso() }, { onConflict: "store_id" })
          .select("*")
          .single(),
        "매장 정보 저장",
      );
    },

    async listReservations(storeId, opts) {
      let q = db.from("reservations").select("*").eq("store_id", storeId);
      if (opts?.date) q = q.eq("reserved_date", opts.date);
      if (opts?.statuses) q = q.in("status", [...opts.statuses]);
      const rows = check<Reservation[]>(
        await q.order("reserved_date").order("reserved_time"),
        "예약 목록",
      );
      return rows;
    },
    async getReservation(id) {
      return maybe<Reservation>(
        await db.from("reservations").select("*").eq("id", id).maybeSingle(),
        "예약 조회",
      );
    },
    async createReservation(r) {
      return check<Reservation>(await db.from("reservations").insert(r).select("*").single(), "예약 생성");
    },
    async updateReservation(id, patch) {
      return check<Reservation>(
        await db
          .from("reservations")
          .update({ ...patch, updated_at: nowIso() })
          .eq("id", id)
          .select("*")
          .single(),
        "예약 수정",
      );
    },

    async createCall(c) {
      return check<Call>(await db.from("calls").insert(c).select("*").single(), "통화 생성");
    },
    async getCall(id) {
      return maybe<Call>(await db.from("calls").select("*").eq("id", id).maybeSingle(), "통화 조회");
    },
    async updateCall(id, patch) {
      return check<Call>(
        await db
          .from("calls")
          .update({ ...patch, updated_at: nowIso() })
          .eq("id", id)
          .select("*")
          .single(),
        "통화 수정",
      );
    },
    async listCalls(storeId, opts) {
      return check<Call[]>(
        await db
          .from("calls")
          .select("*")
          .eq("store_id", storeId)
          .order("created_at", { ascending: false })
          .limit(opts?.limit ?? 50),
        "통화 목록",
      );
    },

    async logAction(a) {
      return check<ActionLog>(await db.from("actions_log").insert(a).select("*").single(), "행동 기록");
    },
    async getAction(id) {
      return maybe<ActionLog>(
        await db.from("actions_log").select("*").eq("id", id).maybeSingle(),
        "행동 기록 조회",
      );
    },
    async updateAction(id, patch) {
      return check<ActionLog>(
        await db.from("actions_log").update(patch).eq("id", id).select("*").single(),
        "행동 기록 수정",
      );
    },
    async listActions(storeId, opts) {
      let q = db.from("actions_log").select("*").eq("store_id", storeId);
      if (opts?.callId) q = q.eq("call_id", opts.callId);
      if (opts?.status) q = q.eq("status", opts.status);
      return check<ActionLog[]>(
        await q.order("created_at", { ascending: false }).limit(opts?.limit ?? 200),
        "행동 기록 목록",
      );
    },

    async createConfirmation(c) {
      return check<Confirmation>(
        await db.from("confirmations").insert(c).select("*").single(),
        "고객 확인 생성",
      );
    },
    async getConfirmationByToken(token) {
      return maybe<Confirmation>(
        await db.from("confirmations").select("*").eq("token", token).maybeSingle(),
        "고객 확인 조회",
      );
    },
    async updateConfirmation(id, patch) {
      return check<Confirmation>(
        await db.from("confirmations").update(patch).eq("id", id).select("*").single(),
        "고객 확인 수정",
      );
    },
    async listConfirmations(storeId, opts) {
      let q = db.from("confirmations").select("*").eq("store_id", storeId);
      if (opts?.status) q = q.eq("status", opts.status);
      if (opts?.reservationId) q = q.eq("reservation_id", opts.reservationId);
      return check<Confirmation[]>(
        await q.order("created_at", { ascending: false }),
        "고객 확인 목록",
      );
    },

    async resetStore(seed) {
      const id = seed.store.id;
      // 지우는 순서: 고객 확인 → 판정 기록 → 예약 → 통화 (참조 방향). 중간에 실패해도 다시 누르면 같은 결과가 된다.
      const wipe = async (table: string, what: string) => {
        const res = await db.from(table).delete({ count: "exact" }).eq("store_id", id);
        if (res.error) throw new Error(`Supabase ${what} 초기화 실패: ${res.error.message}`);
        return res.count ?? 0;
      };
      const confirmations = await wipe("confirmations", "고객 확인");
      const actions = await wipe("actions_log", "판정 기록");
      const reservations = await wipe("reservations", "예약");
      const calls = await wipe("calls", "통화");
      const { id: _id, created_at: _created, ...rules } = seed.store;
      void _created;
      maybe(await db.from("stores").upsert({ id: _id, ...rules }, { onConflict: "id" }), "매장 규칙 초기화");
      maybe(await db.from("store_profile").upsert(seed.profile, { onConflict: "store_id" }), "매장 정보 초기화");
      if (seed.reservations.length) {
        maybe(await db.from("reservations").upsert(seed.reservations, { onConflict: "id" }), "예약 초기화");
      }
      return { calls, actions, confirmations, reservations };
    },
  };
}
