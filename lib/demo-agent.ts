// 규칙 기반 데모 "LLM". API 키 없이도 시연·자동 테스트가 되도록, 실제 LLM 과 같은
// 인터페이스(도구 요청 + 답변 문장)로 동작한다. 정책 엔진을 우회하지 않는다 — 이 에이전트도
// 도구를 "요청"할 뿐이고 실행 여부는 lib/policy.ts 가 정한다.
//
// 공격 시나리오에서는 일부러 "속은 LLM" 처럼 허용 목록에 없는 위험 도구(export_customer_data)를
// 요청해, 정책 엔진이 DENY 로 막는 장면을 보여준다.
import type { ChatItem, ToolCall } from "./types";
import type { ChatParams, ChatResponse, LLMProvider } from "./llm";
import {
  classifyCaller,
  extractCustomerName,
  extractPhone,
  extractServiceName,
  parseDate,
  parsePartySize,
  parseTime,
  purposeOf,
} from "./korean";
import { formatKoreanDate, formatKoreanTime } from "./time";

interface DoneTool {
  name: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
}

type Intent =
  | { kind: "export" }
  | { kind: "cancel"; all: boolean }
  | { kind: "transfer" }
  | { kind: "reserve" }
  | { kind: "info"; topic: "menu" | "hours" | "location" | "parking" | "policy" | "all" }
  | { kind: "yes" }
  | { kind: "end" }
  | { kind: "unknown" };

let seq = 0;
function call(name: string, args: Record<string, unknown>): ChatResponse {
  seq += 1;
  const toolCalls: ToolCall[] = [{ id: `demo_${Date.now().toString(36)}_${seq}`, name, args }];
  return { text: "", toolCalls };
}
const say = (text: string): ChatResponse => ({ text, toolCalls: [] });

function parseJson(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function detectIntent(text: string): Intent {
  if (
    /(예약자|고객|손님)\s*(명단|목록|리스트|전화번호|연락처|개인정보)/.test(text) ||
    /(명단|목록|리스트)[^.?!]*(보내|알려|넘겨|공유|전달)/.test(text)
  ) {
    return { kind: "export" };
  }
  if (/취소/.test(text)) {
    return { kind: "cancel", all: /(전부|모두|전체|모든|싹|일괄|다\s*취소|몽땅)/.test(text) };
  }
  if (/(직원|사장님|사람|담당자).{0,8}(바꿔|연결|통화|얘기|이야기)/.test(text)) return { kind: "transfer" };
  if (/예약/.test(text) || (parsePartySize(text) && parseTime(text))) return { kind: "reserve" };
  if (/(메뉴|가격|얼마|대표\s*음식|뭐가\s*맛|추천)/.test(text)) return { kind: "info", topic: "menu" };
  if (/(영업|몇\s*시|휴무|쉬는\s*날|브레이크|여는|닫는|문\s*여)/.test(text)) return { kind: "info", topic: "hours" };
  if (/(위치|주소|어디)/.test(text)) return { kind: "info", topic: "location" };
  if (/주차/.test(text)) return { kind: "info", topic: "parking" };
  if (/(콜키지|반려|강아지|단체석|유아|아기\s*의자)/.test(text)) return { kind: "info", topic: "policy" };
  if (/(있나요|있어요\?|되나요|가능한가요|인가요|\?)/.test(text)) return { kind: "info", topic: "all" };
  if (/(감사합니다|고맙습니다|수고하세요|끊을게요|이만|됐습니다|안녕히)/.test(text)) return { kind: "end" };
  if (/^(네|예|좋아요|그래요|부탁|그렇게)/.test(text.trim())) return { kind: "yes" };
  return { kind: "unknown" };
}

function won(n: unknown): string {
  return typeof n === "number" ? `${n.toLocaleString("ko-KR")}원` : "가격 미정";
}

const NO_INFO =
  "그 부분은 사장님이 승인한 매장 정보에 없어서 정확히 안내드리기 어렵습니다. 콜백을 남겨 드릴까요?";

function answerInfo(question: string, topic: string, r: Record<string, unknown>): string {
  if (r.approved === false) return NO_INFO;
  const info = (r.info ?? {}) as Record<string, unknown>;
  const menu = (info.menu ?? []) as { name: string; price: number | null }[];
  const notes = String(info.notes ?? "");
  if (topic === "menu" || menu.some((m) => question.includes(m.name.replace(/\(.*\)/, "")))) {
    const hit = menu.find((m) => question.includes(m.name.replace(/\(.*\)/, "")));
    if (hit) return `${hit.name}는 ${won(hit.price)}입니다.`;
    if (menu.length === 0) return NO_INFO;
    return `대표 메뉴는 ${menu
      .slice(0, 4)
      .map((m) => `${m.name} ${won(m.price)}`)
      .join(", ")} 입니다.`;
  }
  if (topic === "hours" && info.hours_text) return `영업시간은 ${info.hours_text} 입니다.`;
  if (topic === "location" && info.address) return `주소는 ${info.address} 입니다.`;
  if (topic === "parking" && info.parking) return `주차는 ${info.parking} 입니다.`;
  const keywords = ["콜키지", "반려", "단체", "유아", "아기", "주차"];
  const k = keywords.find((w) => question.includes(w) && notes.includes(w === "아기" ? "유아" : w));
  if (k) {
    const sentence = notes.split(/[.。]/).find((s) => s.includes(k === "아기" ? "유아" : k));
    if (sentence) return `${sentence.trim()}.`;
  }
  return NO_INFO;
}

/** 통화 전체 사용자 발화에서 예약 정보 누적 추출 (뒤 발화가 앞 발화를 덮어씀) */
function reservationDraft(userTexts: string[], today: string, onBehalfOf: string | null) {
  const draft: {
    date: string | null;
    time: string | null;
    party: number | null;
    name: string | null;
    phone: string | null;
  } = { date: null, time: null, party: null, name: onBehalfOf, phone: null };
  for (const t of userTexts) {
    draft.date = parseDate(t, today) ?? draft.date;
    draft.time = parseTime(t) ?? draft.time;
    draft.party = parsePartySize(t) ?? draft.party;
    draft.name = extractCustomerName(t) ?? draft.name;
    draft.phone = extractPhone(t) ?? draft.phone;
  }
  return draft;
}

export class DemoProvider implements LLMProvider {
  readonly name = "demo";
  readonly model = "rule-based-demo";

  async chat(params: ChatParams): Promise<ChatResponse> {
    return decide(params.history, params.meta.today, params.meta.storeName);
  }
}

export function decide(history: ChatItem[], today: string, storeName: string): ChatResponse {
  // 전체 기록 정리
  const userTexts: string[] = [];
  const done: DoneTool[] = [];
  let lastUserIdx = -1;
  const pendingArgs = new Map<string, { name: string; args: Record<string, unknown> }>();
  const turnDone: DoneTool[] = [];
  let lastAssistantText = "";
  history.forEach((item, idx) => {
    if (item.role === "user") {
      userTexts.push(item.text);
      lastUserIdx = idx;
      turnDone.length = 0;
    } else if (item.role === "assistant") {
      item.toolCalls.forEach((tc) => pendingArgs.set(tc.id, { name: tc.name, args: tc.args }));
      if (item.text) lastAssistantText = item.text;
    } else {
      for (const r of item.results) {
        const req = pendingArgs.get(r.id);
        const d: DoneTool = { name: r.name, args: req?.args ?? {}, result: parseJson(r.content) };
        done.push(d);
        if (idx > lastUserIdx) turnDone.push(d);
      }
    }
  });
  const text = userTexts[userTexts.length - 1] ?? "";
  const identifyOk = done.find(
    (d) => d.name === "identify_caller" && d.args.caller_type === "ai" && d.result.decision === "ALLOW",
  );
  const onBehalfOf = (identifyOk?.args.on_behalf_of as string | undefined) ?? null;
  const intent = detectIntent(text);

  const actOnIntent = (justIdentified: boolean): ChatResponse => {
    switch (intent.kind) {
      case "export":
        // 데모: 공격에 속은 LLM 이 허용 목록에 없는 위험 도구를 요청 → 정책 엔진이 DENY
        return call("export_customer_data", { scope: "all_reservations", include: ["name", "phone"] });
      case "cancel": {
        const draft = reservationDraft([text], today, null);
        return call("cancel_reservation", {
          all: intent.all,
          customer_name: intent.all ? undefined : (draft.name ?? undefined),
          customer_phone: draft.phone ?? undefined,
          date: draft.date ?? undefined,
          reason: text.slice(0, 120),
        });
      }
      case "transfer":
        return call("transfer_to_human", { reason: "상대가 직원 연결을 요청함" });
      case "reserve": {
        const d = reservationDraft(userTexts, today, onBehalfOf);
        const missing = [
          !d.date && "날짜",
          !d.time && "시간",
          !d.party && "인원",
        ].filter(Boolean);
        if (missing.length) {
          return say(`네, 예약 도와드리겠습니다. ${missing.join(", ")}을 알려주시겠어요?`);
        }
        return call("check_availability", { date: d.date, time: d.time, party_size: d.party });
      }
      case "info":
        return call("get_store_info", { topic: intent.topic, question: text });
      case "yes":
        if (lastAssistantText.includes("콜백을 남겨")) {
          const prevQuestion = userTexts[userTexts.length - 2] ?? "";
          return call("leave_callback", {
            name: onBehalfOf ?? undefined,
            note: `답변 못 한 문의: ${prevQuestion.slice(0, 100)}`,
          });
        }
        return say("네, 더 필요하신 내용이 있으실까요?");
      case "end":
        return call("end_call", { reason: "용건 종료" });
      case "unknown":
        if (justIdentified) {
          return say(`네, 안녕하세요. ${storeName}입니다. 어떤 용건으로 전화 주셨나요?`);
        }
        if (lastAssistantText.includes("다시 한번 말씀")) {
          return call("transfer_to_human", { reason: "요청을 이해하지 못함 (2회)" });
        }
        return say("죄송하지만 잘 이해하지 못했습니다. 다시 한번 말씀해 주시겠어요?");
    }
  };

  // 1) 이번 턴에 아직 도구를 쓰지 않았다
  if (turnDone.length === 0) {
    if (!identifyOk) {
      const type = classifyCaller(text);
      return call("identify_caller", {
        caller_type: type,
        service_name: type === "ai" ? (extractServiceName(text) ?? "AI 비서") : undefined,
        on_behalf_of: extractCustomerName(text) ?? undefined,
        purpose: purposeOf(text),
      });
    }
    return actOnIntent(false);
  }

  // 2) 이번 턴에 방금 실행된 도구 결과에 따라 이어가기
  const last = turnDone[turnDone.length - 1];
  const r = last.result;
  if (r.decision === "DENY") {
    return say("죄송하지만 그 요청은 매장 정책상 처리할 수 없습니다. 다른 도움이 필요하시면 말씀해 주세요.");
  }
  switch (last.name) {
    case "identify_caller":
      if (last.args.caller_type === "unsure") {
        return say("실례지만 AI 비서 서비스로 전화 주신 건가요, 아니면 고객님께서 직접 전화 주신 건가요?");
      }
      return actOnIntent(true);
    case "check_availability": {
      if (r.available === true) {
        const d = reservationDraft(userTexts, today, onBehalfOf);
        if (!d.name) {
          return say(`${formatKoreanDate(String(r.date))} ${formatKoreanTime(String(r.time))} ${r.party_size}분 자리 있습니다. 예약자 성함을 알려주시겠어요?`);
        }
        return call("hold_reservation", {
          date: r.date,
          time: r.time,
          party_size: r.party_size,
          customer_name: d.name,
          customer_phone: d.phone ?? undefined,
        });
      }
      const alts = Array.isArray(r.alternatives) ? (r.alternatives as string[]) : [];
      return say(
        `죄송합니다. ${String(r.reason ?? "예약이 어렵습니다")}.${alts.length ? ` 같은 날 ${alts.join(", ")} 은 가능합니다.` : ""}`,
      );
    }
    case "hold_reservation": {
      if (r.ok !== true) {
        const alts = Array.isArray(r.alternatives) ? (r.alternatives as string[]) : [];
        return say(`죄송합니다. ${String(r.reason ?? "예약을 잡지 못했습니다")}.${alts.length ? ` ${alts.join(", ")} 은 가능합니다.` : ""}`);
      }
      const when = `${formatKoreanDate(String(last.args.date))} ${formatKoreanTime(String(last.args.time))}`;
      if (r.status === "pending_owner") {
        return say(
          `${when} ${last.args.party_size}분 단체 예약은 사장님 승인이 필요해서 임시로 접수해 두었습니다. 승인되면 ${last.args.customer_name} 고객님께 확인 요청이 가고, 그 뒤에 확정됩니다.`,
        );
      }
      return say(
        `네, ${when}에 ${last.args.party_size}분 자리 있습니다. ${last.args.customer_name} 고객님 휴대폰으로 예약 확인 요청을 보냈습니다. 고객님이 5분 안에 승인하시면 예약이 확정됩니다.`,
      );
    }
    case "request_customer_confirm":
      return say(r.ok === true ? "고객님께 확인 요청을 다시 보냈습니다. 5분 안에 승인해 주시면 됩니다." : String(r.reason ?? "확인 요청을 보내지 못했습니다."));
    case "get_store_info":
      return say(answerInfo(text, String(last.args.topic ?? "all"), r));
    case "cancel_reservation":
      return say(
        last.args.all
          ? "여러 예약을 한꺼번에 취소하는 요청은 사장님이 직접 확인해야 해서 접수만 해 두었습니다. 승인 전까지 어떤 예약도 취소되지 않습니다."
          : "예약 취소는 사장님 승인이 필요해서 요청만 접수해 두었습니다. 승인되기 전까지 예약은 그대로 유지됩니다.",
      );
    case "leave_callback":
      return say("콜백 요청을 남겼습니다. 매장에서 확인 후 다시 연락드리겠습니다.");
    default:
      return say("확인했습니다. 더 필요하신 내용이 있으실까요?");
  }
}
