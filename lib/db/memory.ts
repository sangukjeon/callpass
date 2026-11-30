// 메모리 저장소: Supabase 환경 변수가 없을 때 로컬 시연·자동 테스트용으로 사용한다.
// 같은 Node 프로세스 안에서만 공유된다 (Vercel 서버리스 배포 시에는 Supabase 를 쓰세요).
import { randomUUID } from "node:crypto";
import type { ActionLog, Call, Confirmation, Reservation, Store, StoreProfile } from "../types";
import { kstDate, nowIso } from "../time";
import type { Repo } from "./repo";
import { buildSeed } from "./seed";

interface MemoryState {
  stores: Map<string, Store>;
  profiles: Map<string, StoreProfile>;
  reservations: Map<string, Reservation>;
  calls: Map<string, Call>;
  actions: Map<string, ActionLog>;
  confirmations: Map<string, Confirmation>;
}

const clone = <T>(v: T): T => structuredClone(v);

function freshState(): MemoryState {
  const seed = buildSeed(kstDate());
  return {
    stores: new Map(seed.stores.map((s) => [s.id, s])),
    profiles: new Map(seed.profiles.map((p) => [p.store_id, p])),
    reservations: new Map(seed.reservations.map((r) => [r.id, r])),
    calls: new Map(),
    actions: new Map(),
    confirmations: new Map(),
  };
}

const g = globalThis as unknown as { __callpassMemory?: MemoryState };

function state(): MemoryState {
  if (!g.__callpassMemory) g.__callpassMemory = freshState();
  return g.__callpassMemory;
}

/** 테스트용: 시드 상태로 초기화 */
export function resetMemoryRepo(): void {
  g.__callpassMemory = freshState();
}

function must<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`${what} 를 찾을 수 없습니다`);
  return v;
}

/** 생성 순서를 보장하기 위한 단조 증가 타임스탬프 */
let lastTs = 0;
function stamp(): string {
  const t = Math.max(Date.parse(nowIso()), lastTs + 1);
  lastTs = t;
  return new Date(t).toISOString();
}

const newestFirst = (a: { created_at: string }, b: { created_at: string }) =>
  b.created_at.localeCompare(a.created_at);

export const memoryRepo: Repo = {
  kind: "memory",

  async getStore(id) {
    const s = state().stores.get(id);
    return s ? clone(s) : null;
  },
  async updateStore(id, patch) {
    const s = must(state().stores.get(id), "매장");
    const next = { ...s, ...patch };
    state().stores.set(id, next);
    return clone(next);
  },

  async getProfile(storeId) {
    const p = state().profiles.get(storeId);
    return p ? clone(p) : null;
  },
  async upsertProfile(profile) {
    const next = { ...clone(profile), updated_at: nowIso() };
    state().profiles.set(profile.store_id, next);
    return clone(next);
  },

  async listReservations(storeId, opts) {
    return [...state().reservations.values()]
      .filter(
        (r) =>
          r.store_id === storeId &&
          (!opts?.date || r.reserved_date === opts.date) &&
          (!opts?.statuses || opts.statuses.includes(r.status)),
      )
      .sort((a, b) =>
        `${a.reserved_date} ${a.reserved_time}`.localeCompare(`${b.reserved_date} ${b.reserved_time}`),
      )
      .map(clone);
  },
  async getReservation(id) {
    const r = state().reservations.get(id);
    return r ? clone(r) : null;
  },
  async createReservation(r) {
    const ts = stamp();
    const row: Reservation = { ...clone(r), id: randomUUID(), created_at: ts, updated_at: ts };
    state().reservations.set(row.id, row);
    return clone(row);
  },
  async updateReservation(id, patch) {
    const r = must(state().reservations.get(id), "예약");
    const next = { ...r, ...clone(patch), updated_at: nowIso() };
    state().reservations.set(id, next);
    return clone(next);
  },

  async createCall(c) {
    const ts = stamp();
    const row: Call = { ...clone(c), id: randomUUID(), created_at: ts, updated_at: ts };
    state().calls.set(row.id, row);
    return clone(row);
  },
  async getCall(id) {
    const c = state().calls.get(id);
    return c ? clone(c) : null;
  },
  async updateCall(id, patch) {
    const c = must(state().calls.get(id), "통화");
    const next = { ...c, ...clone(patch), updated_at: nowIso() };
    state().calls.set(id, next);
    return clone(next);
  },
  async listCalls(storeId, opts) {
    return [...state().calls.values()]
      .filter((c) => c.store_id === storeId)
      .sort(newestFirst)
      .slice(0, opts?.limit ?? 50)
      .map(clone);
  },

  async logAction(a) {
    const row: ActionLog = { ...clone(a), id: randomUUID(), created_at: stamp(), resolved_at: null };
    state().actions.set(row.id, row);
    return clone(row);
  },
  async getAction(id) {
    const a = state().actions.get(id);
    return a ? clone(a) : null;
  },
  async updateAction(id, patch) {
    const a = must(state().actions.get(id), "행동 기록");
    const next = { ...a, ...clone(patch) };
    state().actions.set(id, next);
    return clone(next);
  },
  async listActions(storeId, opts) {
    return [...state().actions.values()]
      .filter(
        (a) =>
          a.store_id === storeId &&
          (!opts?.callId || a.call_id === opts.callId) &&
          (!opts?.status || a.status === opts.status),
      )
      .sort(newestFirst)
      .slice(0, opts?.limit ?? 200)
      .map(clone);
  },

  async createConfirmation(c) {
    const row: Confirmation = { ...clone(c), id: randomUUID(), created_at: stamp(), used_at: null };
    state().confirmations.set(row.id, row);
    return clone(row);
  },
  async getConfirmationByToken(token) {
    const c = [...state().confirmations.values()].find((x) => x.token === token);
    return c ? clone(c) : null;
  },
  async updateConfirmation(id, patch) {
    const c = must(state().confirmations.get(id), "고객 확인");
    const next = { ...c, ...clone(patch) };
    state().confirmations.set(id, next);
    return clone(next);
  },
  async listConfirmations(storeId, opts) {
    return [...state().confirmations.values()]
      .filter(
        (c) =>
          c.store_id === storeId &&
          (!opts?.status || c.status === opts.status) &&
          (!opts?.reservationId || c.reservation_id === opts.reservationId),
      )
      .sort(newestFirst)
      .map(clone);
  },

  async resetStore(seed) {
    const st = state();
    const id = seed.store.id;
    const drop = <T extends { store_id: string }>(m: Map<string, T>) => {
      let n = 0;
      for (const [k, v] of m) {
        if (v.store_id === id) {
          m.delete(k);
          n += 1;
        }
      }
      return n;
    };
    const counts = {
      confirmations: drop(st.confirmations),
      actions: drop(st.actions),
      reservations: drop(st.reservations),
      calls: drop(st.calls),
    };
    st.stores.set(id, clone(seed.store));
    st.profiles.set(id, clone(seed.profile));
    for (const r of seed.reservations) st.reservations.set(r.id, clone(r));
    return counts;
  },
};
