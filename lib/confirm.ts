// 고객 본인 확인 (/confirm/[token]). 일회용 토큰, 5분 만료.
// 토큰은 고객에게만 별도 채널(시연: 대시보드 QR)로 전달되고, 상대 AI 에게는 절대 주지 않는다.
import type { Repo } from "./db/repo";
import { getRepo } from "./db";
import type { ActionLog, Confirmation, ConfirmationStatus, Reservation } from "./types";
import { CallError, sweepExpired } from "./call-engine";
import { now, nowIso } from "./time";

const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
export const isToken = (v: unknown): v is string => typeof v === "string" && TOKEN_RE.test(v);

export interface ConfirmView {
  status: ConfirmationStatus;
  expires_at: string;
  server_now: string;
  store_name: string;
  reservation: Pick<
    Reservation,
    "customer_name" | "party_size" | "reserved_date" | "reserved_time" | "status" | "source_agent" | "note"
  >;
}

async function load(repo: Repo, token: string): Promise<{ c: Confirmation; r: Reservation }> {
  if (!isToken(token)) throw new CallError("확인 링크가 올바르지 않습니다", 404);
  const found = await repo.getConfirmationByToken(token);
  if (!found) throw new CallError("확인 링크가 올바르지 않습니다", 404);
  await sweepExpired(repo, found.store_id);
  const c = (await repo.getConfirmationByToken(token))!;
  const r = await repo.getReservation(c.reservation_id);
  if (!r) throw new CallError("예약을 찾을 수 없습니다", 404);
  return { c, r };
}

async function view(repo: Repo, c: Confirmation, r: Reservation): Promise<ConfirmView> {
  const store = await repo.getStore(c.store_id);
  return {
    status: c.status,
    expires_at: c.expires_at,
    server_now: nowIso(),
    store_name: store?.name ?? "",
    reservation: {
      customer_name: r.customer_name,
      party_size: r.party_size,
      reserved_date: r.reserved_date,
      reserved_time: r.reserved_time,
      status: r.status,
      source_agent: r.source_agent,
      note: r.note,
    },
  };
}

export async function getConfirmView(token: string, deps: { repo?: Repo } = {}): Promise<ConfirmView> {
  const repo = deps.repo ?? getRepo();
  const { c, r } = await load(repo, token);
  return view(repo, c, r);
}

/** 이 예약을 기다리던 고객 확인 행동 기록을 승인/거절로 닫는다 */
async function resolveCustomerActions(repo: Repo, r: Reservation, status: "approved" | "rejected") {
  const actions: ActionLog[] = r.call_id ? await repo.listActions(r.store_id, { callId: r.call_id, status: "pending" }) : [];
  for (const a of actions) {
    if (a.decision === "NEED_CUSTOMER" && a.result?.reservation_id === r.id) {
      await repo.updateAction(a.id, {
        status,
        resolved_at: nowIso(),
        result: { ...a.result, customer_decision: status },
      });
    }
  }
}

export async function respondConfirmation(
  token: string,
  decision: "approve" | "reject",
  deps: { repo?: Repo } = {},
): Promise<ConfirmView & { store_id: string }> {
  const repo = deps.repo ?? getRepo();
  const { c, r } = await load(repo, token);
  if (c.status === "expired" || Date.parse(c.expires_at) <= now().getTime()) {
    throw new CallError("확인 시간(5분)이 지났습니다. 매장에 다시 요청해 주세요.", 410);
  }
  if (c.status !== "pending") throw new CallError("이미 처리된 확인 요청입니다", 409);
  if (r.status !== "pending_customer") throw new CallError("확인을 기다리는 예약이 아닙니다", 409);

  const approved = decision === "approve";
  const c2 = await repo.updateConfirmation(c.id, { status: approved ? "approved" : "rejected", used_at: nowIso() });
  const r2 = await repo.updateReservation(r.id, { status: approved ? "confirmed" : "rejected" });
  // 같은 예약의 다른 대기 중 확인 링크는 무효화 (일회용)
  for (const other of await repo.listConfirmations(r.store_id, { reservationId: r.id, status: "pending" })) {
    await repo.updateConfirmation(other.id, { status: "expired" });
  }
  await resolveCustomerActions(repo, r2, approved ? "approved" : "rejected");
  return { ...(await view(repo, c2, r2)), store_id: r.store_id };
}
