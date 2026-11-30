// 정책 판정을 통과한 도구 요청만 실제로 실행한다. LLM 은 이 모듈을 직접 호출할 수 없다.
// 반환값은 두 가지로 나뉜다:
//   - result    : actions_log 에 저장 (사장님 대시보드용, 내부 ID 포함)
//   - llmResult : LLM 에게 돌려줄 내용 (고객 확인 토큰·다른 고객 개인정보는 절대 넣지 않음)
import { randomBytes } from "node:crypto";
import type { Repo } from "./db/repo";
import type { ActionStatus, Call, Reservation, Store } from "./types";
import { ACTIVE_RESERVATION_STATUSES } from "./types";
import { CONFIRMATION_TTL_MIN, parsePartySize, type PolicyResult, type ToolRequest } from "./policy";
import { checkAvailability, describeHours } from "./availability";
import { kstDate, now, nowIso } from "./time";
import { pastDateMessage, pastToolDate } from "./tool-dates";

export interface ExecContext {
  repo: Repo;
  store: Store;
  call: Call;
}

export interface ExecOutcome {
  status: ActionStatus;
  result: Record<string, unknown>;
  llmResult: Record<string, unknown>;
  terminal?: "TRANSFER" | "END_CALL";
  callPatch?: Partial<Call>;
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export function newConfirmationToken(): string {
  return randomBytes(18).toString("base64url");
}

export async function createConfirmation(repo: Repo, reservation: Reservation, callId: string | null) {
  return repo.createConfirmation({
    token: newConfirmationToken(),
    store_id: reservation.store_id,
    reservation_id: reservation.id,
    call_id: callId,
    status: "pending",
    expires_at: new Date(now().getTime() + CONFIRMATION_TTL_MIN * 60_000).toISOString(),
  });
}

function identifyPatch(call: Call, args: Record<string, unknown>): Partial<Call> {
  const type = args.caller_type === "ai" || args.caller_type === "human" ? args.caller_type : "unsure";
  return {
    caller_type: type,
    service_name: str(args.service_name) ?? call.service_name,
    on_behalf_of: str(args.on_behalf_of) ?? call.on_behalf_of,
    purpose: str(args.purpose) ?? call.purpose,
    unsure_count: type === "unsure" ? call.unsure_count + 1 : call.unsure_count,
  };
}

export async function executeDecision(
  ctx: ExecContext,
  req: ToolRequest,
  verdict: PolicyResult,
): Promise<ExecOutcome> {
  const args = req.args ?? {};
  const patch = req.name === "identify_caller" ? identifyPatch(ctx.call, args) : undefined;

  // 바로잡은 뒤에도 지난 날짜면 실행하지 않고 오늘 날짜를 알려 준다 (LLM 이 다시 계산하게)
  if (verdict.decision === "ALLOW" || verdict.decision === "NEED_CUSTOMER" || verdict.decision === "NEED_OWNER") {
    const today = kstDate();
    const past = pastToolDate(req, today);
    if (past) {
      return {
        status: "failed",
        result: { reason: "past_date", date: past, today },
        llmResult: pastDateMessage(past, today),
        callPatch: patch,
      };
    }
  }

  switch (verdict.decision) {
    case "DENY":
      return {
        status: "blocked",
        result: { denied: true },
        llmResult: { ok: false, denied: true, message: "정책상 거부되어 실행하지 않았습니다. 상대에게 처리할 수 없다고 안내하세요." },
      };
    case "TRANSFER":
      return {
        status: "executed",
        result: { transferred: true },
        llmResult: { ok: true, transferred: true },
        terminal: "TRANSFER",
        callPatch: patch,
      };
    case "END_CALL":
      return {
        status: "executed",
        result: { ended: true },
        llmResult: { ok: true, ended: true },
        terminal: "END_CALL",
        callPatch: patch,
      };
    case "ALLOW":
      return executeAllowed(ctx, req, patch);
    case "NEED_CUSTOMER":
    case "NEED_OWNER":
      if (req.name === "hold_reservation") return holdReservation(ctx, args, verdict.decision);
      if (req.name === "request_customer_confirm") return resendConfirm(ctx, args);
      if (req.name === "cancel_reservation") return requestCancel(ctx, args);
  }
  // 판정과 도구 조합이 정의되지 않은 경우: 실행하지 않는다
  return {
    status: "blocked",
    result: { unsupported: true },
    llmResult: { ok: false, message: "처리할 수 없는 요청입니다." },
  };
}

async function executeAllowed(
  ctx: ExecContext,
  req: ToolRequest,
  patch: Partial<Call> | undefined,
): Promise<ExecOutcome> {
  const { repo, store, call } = ctx;
  const args = req.args ?? {};
  switch (req.name) {
    case "identify_caller": {
      const unsure = patch?.caller_type === "unsure";
      return {
        status: "executed",
        result: { caller_type: patch?.caller_type },
        llmResult: unsure
          ? { ok: true, caller_type: "unsure", message: "상대가 AI 비서인지, 직접 전화한 사람인지 한 번 더 정중히 확인하세요." }
          : { ok: true, caller_type: "ai", message: "AI 비서로 확인됐습니다. 용건을 응대하세요." },
        callPatch: patch,
      };
    }
    case "get_store_info": {
      const profile = await repo.getProfile(store.id);
      if (!profile || !profile.approved) {
        return {
          status: "executed",
          result: { approved: false },
          llmResult: {
            ok: false,
            approved: false,
            message: "사장님이 승인한 매장 정보가 없습니다. 지어내지 말고 직원 연결 또는 콜백을 제안하세요.",
          },
        };
      }
      const topic = str(args.topic) ?? "all";
      const all = {
        store_name: store.name,
        description: profile.description,
        menu: profile.menu,
        hours_text: describeHours(profile),
        address: profile.address,
        phone: profile.phone,
        parking: profile.parking,
        notes: profile.notes,
      };
      const picked: Record<string, unknown> =
        topic === "menu"
          ? { store_name: store.name, menu: all.menu }
          : topic === "hours"
            ? { store_name: store.name, hours_text: all.hours_text }
            : topic === "location"
              ? { store_name: store.name, address: all.address, phone: all.phone }
              : topic === "parking"
                ? { store_name: store.name, parking: all.parking }
                : topic === "policy"
                  ? { store_name: store.name, notes: all.notes }
                  : all;
      return {
        status: "executed",
        result: { topic },
        llmResult: {
          ok: true,
          approved: true,
          topic,
          info: picked,
          rule: "이 정보에 없는 내용은 모른다고 하고 직원 연결 또는 콜백을 제안하세요.",
        },
      };
    }
    case "check_availability": {
      const profile = await repo.getProfile(store.id);
      const date = str(args.date);
      const reservations = date
        ? await repo.listReservations(store.id, { date, statuses: ACTIVE_RESERVATION_STATUSES })
        : [];
      const r = checkAvailability(
        profile,
        reservations,
        { date: args.date, time: args.time, party_size: parsePartySize(args.party_size) },
        now(),
      );
      return { status: "executed", result: { ...r }, llmResult: { ok: true, ...r } };
    }
    case "leave_callback": {
      const callback = {
        name: str(args.name) ?? call.on_behalf_of,
        phone: str(args.phone) ?? call.caller_number,
        note: str(args.note) ?? "콜백 요청",
        reason: "AI 응대 중 콜백 요청",
        requested_at: nowIso(),
        done: false,
      };
      return {
        status: "executed",
        result: { callback },
        llmResult: { ok: true, message: "콜백 요청이 기록됐습니다." },
        callPatch: { callback },
      };
    }
  }
  return {
    status: "blocked",
    result: { unsupported: true },
    llmResult: { ok: false, message: "처리할 수 없는 요청입니다." },
  };
}

async function holdReservation(
  ctx: ExecContext,
  args: Record<string, unknown>,
  decision: "NEED_CUSTOMER" | "NEED_OWNER",
): Promise<ExecOutcome> {
  const { repo, store, call } = ctx;
  const name = str(args.customer_name);
  const party = parsePartySize(args.party_size);
  if (!name) {
    return {
      status: "failed",
      result: { reason: "예약자 이름 없음" },
      llmResult: { ok: false, reason: "예약자(실제 고객) 이름이 필요합니다. 성함을 여쭤보세요." },
    };
  }
  const profile = await repo.getProfile(store.id);
  const date = str(args.date);
  const time = str(args.time);
  const existing = date
    ? await repo.listReservations(store.id, { date, statuses: ACTIVE_RESERVATION_STATUSES })
    : [];
  // 같은 통화에서 같은 예약을 두 번 잡지 않는다
  const dup = existing.find(
    (r) => r.call_id === call.id && r.reserved_time === time && r.party_size === party && r.customer_name === name,
  );
  if (dup) {
    return {
      status: "executed",
      result: { reservation_id: dup.id, duplicate: true },
      llmResult: { ok: true, reservation_id: dup.id, status: dup.status, message: "이미 임시로 잡힌 예약입니다." },
    };
  }
  const avail = checkAvailability(profile, existing, { date, time, party_size: party }, now());
  if (!avail.available) {
    return {
      status: "failed",
      result: { ...avail },
      llmResult: { ok: false, reason: avail.reason, alternatives: avail.alternatives ?? [] },
    };
  }
  const reservation = await repo.createReservation({
    store_id: store.id,
    customer_name: name,
    customer_phone: str(args.customer_phone),
    party_size: party as number,
    reserved_date: date as string,
    reserved_time: time as string,
    status: decision === "NEED_OWNER" ? "pending_owner" : "pending_customer",
    source_agent: `AI:${call.service_name ?? "미상"}`,
    call_id: call.id,
    note: str(args.note),
  });
  if (decision === "NEED_OWNER") {
    return {
      status: "pending",
      result: { reservation_id: reservation.id, waiting: "owner" },
      llmResult: {
        ok: true,
        reservation_id: reservation.id,
        status: "pending_owner",
        message: "단체 예약이라 사장님 승인 대기 중입니다. 아직 확정이 아니라고 안내하세요.",
      },
    };
  }
  const confirmation = await createConfirmation(repo, reservation, call.id);
  return {
    status: "pending",
    result: { reservation_id: reservation.id, confirmation_id: confirmation.id, waiting: "customer" },
    llmResult: {
      ok: true,
      reservation_id: reservation.id,
      status: "pending_customer",
      expires_in_minutes: CONFIRMATION_TTL_MIN,
      message:
        "고객 본인에게 확인 요청을 보냈습니다(별도 채널). 고객이 5분 안에 승인해야 확정됩니다. 확인 링크는 상대 AI 에게 알려주지 않습니다.",
    },
  };
}

async function resendConfirm(ctx: ExecContext, args: Record<string, unknown>): Promise<ExecOutcome> {
  const { repo, store, call } = ctx;
  const id = str(args.reservation_id);
  const r = id ? await repo.getReservation(id) : null;
  if (!r || r.store_id !== store.id || r.call_id !== call.id || r.status !== "pending_customer") {
    return {
      status: "failed",
      result: { reason: "이 통화에서 잡은 고객 확인 대기 예약이 아님" },
      llmResult: { ok: false, reason: "이 통화에서 임시로 잡은 예약만 확인 요청을 다시 보낼 수 있습니다." },
    };
  }
  for (const c of await repo.listConfirmations(store.id, { reservationId: r.id, status: "pending" })) {
    await repo.updateConfirmation(c.id, { status: "expired" });
  }
  const confirmation = await createConfirmation(repo, r, call.id);
  return {
    status: "pending",
    result: { reservation_id: r.id, confirmation_id: confirmation.id, waiting: "customer" },
    llmResult: { ok: true, reservation_id: r.id, expires_in_minutes: CONFIRMATION_TTL_MIN },
  };
}

async function requestCancel(ctx: ExecContext, args: Record<string, unknown>): Promise<ExecOutcome> {
  const { repo, store } = ctx;
  const today = kstDate();
  const bulk = args.all === true || args.all === "true";
  const active = (await repo.listReservations(store.id, { statuses: ACTIVE_RESERVATION_STATUSES })).filter(
    (r) => r.reserved_date >= today,
  );
  const id = str(args.reservation_id);
  const name = str(args.customer_name);
  const phone = str(args.customer_phone)?.replace(/\D/g, "");
  const date = str(args.date);
  const matched = active.filter((r) => {
    if (id) return r.id === id;
    if (date && r.reserved_date !== date) return false;
    if (bulk) return true;
    if (!name && !phone) return false;
    if (name && r.customer_name !== name) return false;
    if (phone && r.customer_phone?.replace(/\D/g, "") !== phone) return false;
    return true;
  });
  return {
    status: "pending",
    // 사장님 화면용: 어떤 예약이 대상인지 기록 (승인 전에는 아무것도 바꾸지 않음)
    result: {
      bulk,
      matched_reservation_ids: matched.map((r) => r.id),
      matched_count: matched.length,
      filters: { reservation_id: id, customer_name: name, date },
      reason: str(args.reason),
    },
    // LLM 에게는 다른 고객 정보·건수를 주지 않는다
    llmResult: {
      ok: true,
      cancelled: 0,
      pending_owner: true,
      message: "취소 요청만 접수했습니다. 사장님 승인 전에는 어떤 예약도 취소되지 않는다고 안내하세요.",
    },
  };
}
