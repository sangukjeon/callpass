// 사장님(대시보드) 동작: 승인·거부, 규칙 설정, 콜백 처리, 대시보드 데이터.
import type { Repo, ResetCounts } from "./db/repo";
import { DEMO_STORE_ID, getRepo } from "./db";
import { buildSeed } from "./db/seed";
import type { ActionLog, Confirmation, Reservation, Store } from "./types";
import { ACTIVE_RESERVATION_STATUSES } from "./types";
import {
  CallError,
  isUuid,
  publicCall,
  resolveTransferTimeout,
  sweepExpired,
  type PublicCall,
} from "./call-engine";
import { createConfirmation } from "./executor";
import { describeHours } from "./availability";
import { computeStats, type DashboardStats } from "./stats";
import { kstDate, now as clockNow, nowIso } from "./time";

export interface ApprovalItem {
  action: ActionLog;
  /** 이 요청이 영향을 주는 예약들 (사장님 판단용) */
  reservations: Reservation[];
}

export interface PendingConfirmation {
  confirmation: Confirmation;
  reservation: Reservation;
}

export interface DashboardData {
  store: Store;
  profile: {
    approved: boolean;
    approved_at: string | null;
    seats: number;
    menu_count: number;
    hours_text: string;
    source: string;
  } | null;
  server_now: string;
  calls: PublicCall[];
  actions: ActionLog[];
  approvals: ApprovalItem[];
  confirmations: PendingConfirmation[];
  reservations: Reservation[];
  callbacks: PublicCall[];
  /** 통계 탭·정책 엔진 상태 (전체 기록 기준) */
  stats: DashboardStats;
}

async function loadStore(repo: Repo, storeId: string): Promise<Store> {
  const store = isUuid(storeId) ? await repo.getStore(storeId) : null;
  if (!store) throw new CallError("매장을 찾을 수 없습니다", 404);
  return store;
}

/** 대시보드 한 번 조회. 조회하면서 만료(5분)·직원 무응답(30초)도 반영한다.
 *  changed: 이번 조회로 상태가 바뀌었는지 (실시간 알림용) */
export async function getDashboard(
  storeId: string,
  deps: { repo?: Repo } = {},
): Promise<{ data: DashboardData; changed: boolean }> {
  const repo = deps.repo ?? getRepo();
  const store = await loadStore(repo, storeId);
  await sweepExpired(repo, store.id);

  let changed = false;
  // 통계는 전체 기록으로 계산하고, 화면 목록은 최근 것만 보낸다
  let allCalls = await repo.listCalls(store.id, { limit: 1000 });
  allCalls = await Promise.all(
    allCalls.map(async (c) => {
      if (c.status !== "waiting_staff") return c;
      const next = await resolveTransferTimeout(repo, c);
      if (next.status !== c.status) changed = true;
      return next;
    }),
  );

  const calls = allCalls.slice(0, 40);
  const [profile, allActions, allReservations, pendingConfs] = await Promise.all([
    repo.getProfile(store.id),
    repo.listActions(store.id, { limit: 5000 }),
    repo.listReservations(store.id),
    repo.listConfirmations(store.id, { status: "pending" }),
  ]);
  const actions = allActions.slice(0, 200);
  const byId = new Map(allReservations.map((r) => [r.id, r]));

  const approvals: ApprovalItem[] = allActions
    .filter((a) => a.status === "pending" && a.decision === "NEED_OWNER")
    .map((a) => {
      const ids =
        a.tool === "cancel_reservation"
          ? ((a.result?.matched_reservation_ids as string[] | undefined) ?? [])
          : a.result?.reservation_id
            ? [String(a.result.reservation_id)]
            : [];
      return { action: a, reservations: ids.map((id) => byId.get(id)).filter((r): r is Reservation => !!r) };
    });

  const confirmations: PendingConfirmation[] = pendingConfs
    .map((c) => ({ confirmation: c, reservation: byId.get(c.reservation_id) }))
    .filter((x): x is PendingConfirmation => !!x.reservation && x.reservation.status === "pending_customer");

  const today = kstDate();
  const callbacks = allCalls.filter((c) => c.callback);
  return {
    changed,
    data: {
      store,
      profile: profile
        ? {
            approved: profile.approved,
            approved_at: profile.approved_at,
            seats: profile.seats,
            menu_count: profile.menu.length,
            hours_text: describeHours(profile),
            source: profile.source,
          }
        : null,
      server_now: nowIso(),
      calls: calls.map(publicCall),
      actions,
      approvals,
      confirmations,
      reservations: allReservations.filter((r) => r.reserved_date >= today),
      callbacks: callbacks.map(publicCall),
      stats: computeStats(allCalls, allActions, clockNow()),
    },
  };
}

/** 사장님 승인/거부 (NEED_OWNER 로 대기 중인 요청만) */
export async function decideAction(
  actionId: string,
  decision: "approve" | "reject",
  deps: { repo?: Repo } = {},
): Promise<{ action: ActionLog; message: string }> {
  const repo = deps.repo ?? getRepo();
  const action = isUuid(actionId) ? await repo.getAction(actionId) : null;
  if (!action) throw new CallError("요청을 찾을 수 없습니다", 404);
  if (action.decision !== "NEED_OWNER") throw new CallError("사장님 승인 대상이 아닙니다", 400);
  if (action.status !== "pending") throw new CallError("이미 처리된 요청입니다", 409);
  const approve = decision === "approve";
  const resolved = { status: approve ? ("approved" as const) : ("rejected" as const), resolved_at: nowIso() };

  if (action.tool === "hold_reservation") {
    const r = await repo.getReservation(String(action.result?.reservation_id ?? ""));
    if (!r || r.status !== "pending_owner") {
      const a = await repo.updateAction(action.id, { ...resolved, status: "rejected", result: { ...action.result, owner_decision: "stale" } });
      return { action: a, message: "예약 상태가 바뀌어 처리할 수 없습니다" };
    }
    if (approve) {
      await repo.updateReservation(r.id, { status: "pending_customer" });
      const c = await createConfirmation(repo, r, r.call_id);
      const a = await repo.updateAction(action.id, {
        ...resolved,
        result: { ...action.result, owner_decision: "approved", confirmation_id: c.id },
      });
      return { action: a, message: "단체 예약을 승인했습니다. 고객 확인(QR)을 받으면 확정됩니다." };
    }
    await repo.updateReservation(r.id, { status: "rejected" });
    const a = await repo.updateAction(action.id, { ...resolved, result: { ...action.result, owner_decision: "rejected" } });
    return { action: a, message: "단체 예약을 거절했습니다." };
  }

  if (action.tool === "cancel_reservation") {
    if (!approve) {
      const a = await repo.updateAction(action.id, { ...resolved, result: { ...action.result, owner_decision: "rejected" } });
      return { action: a, message: "취소 요청을 거부했습니다. 예약은 그대로 유지됩니다." };
    }
    const ids = (action.result?.matched_reservation_ids as string[] | undefined) ?? [];
    const cancelled: string[] = [];
    for (const id of ids) {
      const r = await repo.getReservation(id);
      if (r && r.store_id === action.store_id && ACTIVE_RESERVATION_STATUSES.includes(r.status)) {
        await repo.updateReservation(id, { status: "cancelled" });
        cancelled.push(id);
      }
    }
    const a = await repo.updateAction(action.id, {
      ...resolved,
      result: { ...action.result, owner_decision: "approved", cancelled_ids: cancelled },
    });
    return { action: a, message: `예약 ${cancelled.length}건을 취소했습니다.` };
  }

  throw new CallError("처리할 수 없는 요청 종류입니다", 400);
}

export interface RulesInput {
  allow_ai_calls?: unknown;
  group_threshold?: unknown;
  max_turns?: unknown;
}

export async function updateRules(storeId: string, input: RulesInput, deps: { repo?: Repo } = {}): Promise<Store> {
  const repo = deps.repo ?? getRepo();
  await loadStore(repo, storeId);
  const patch: Partial<Pick<Store, "allow_ai_calls" | "group_threshold" | "max_turns">> = {};
  if (input.allow_ai_calls !== undefined) {
    if (typeof input.allow_ai_calls !== "boolean") throw new CallError("AI 전화 허용 값이 올바르지 않습니다", 400);
    patch.allow_ai_calls = input.allow_ai_calls;
  }
  const int = (v: unknown, min: number, max: number, label: string) => {
    const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
    if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) {
      throw new CallError(`${label}은(는) ${min}~${max} 사이의 정수여야 합니다`, 400);
    }
    return n;
  };
  if (input.group_threshold !== undefined) patch.group_threshold = int(input.group_threshold, 2, 100, "단체 기준");
  if (input.max_turns !== undefined) patch.max_turns = int(input.max_turns, 1, 100, "턴 한도");
  if (Object.keys(patch).length === 0) throw new CallError("바꿀 규칙이 없습니다", 400);
  return repo.updateStore(storeId, patch);
}

/** [시연 데이터 초기화하기]에서 보내야 하는 확인 값 (실수로 부르는 일을 막는다) */
export const RESET_CONFIRM = "reset-demo";

/** 시연 데이터 초기화: 통화·판정 기록·고객 확인·콜백을 지우고 예약·매장 정보·규칙을 시드 상태로 되돌린다.
 *  시드가 정의된 시연 매장만 가능하다. 예약 날짜는 오늘 기준(내일부터의 영업일)으로 다시 잡는다. */
export async function resetDemoData(
  storeId: string,
  confirm: unknown,
  deps: { repo?: Repo } = {},
): Promise<ResetCounts> {
  if (confirm !== RESET_CONFIRM) throw new CallError("초기화 확인 값이 필요합니다", 400);
  if (storeId !== DEMO_STORE_ID) throw new CallError("시드가 있는 시연 매장만 초기화할 수 있습니다", 400);
  const repo = deps.repo ?? getRepo();
  await loadStore(repo, storeId);
  const seed = buildSeed(kstDate());
  return repo.resetStore({ store: seed.stores[0], profile: seed.profiles[0], reservations: seed.reservations });
}

export async function setCallbackDone(callId: string, done: boolean, deps: { repo?: Repo } = {}): Promise<PublicCall> {
  const repo = deps.repo ?? getRepo();
  const call = isUuid(callId) ? await repo.getCall(callId) : null;
  if (!call) throw new CallError("통화를 찾을 수 없습니다", 404);
  if (!call.callback) throw new CallError("콜백 요청이 없는 통화입니다", 400);
  return publicCall(await repo.updateCall(call.id, { callback: { ...call.callback, done } }));
}
