#!/usr/bin/env node
// 실행 중인 콜패스 서버에 시연 시나리오 ②③④ 를 HTTP 로 보내 판정 결과를 출력한다.
// 사용법: npm run build && npm start  (다른 터미널)  →  node scripts/smoke-api.mjs [BASE_URL]
const BASE = process.argv[2] || process.env.BASE_URL || "http://localhost:3000";

const PASSCODE = process.env.DASHBOARD_PASSCODE || "";

async function api(path, body) {
  const headers = {};
  if (body) headers["content-type"] = "application/json";
  if (PASSCODE) headers["x-callpass-passcode"] = PASSCODE;
  const res = await fetch(`${BASE}${path}`, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${path} → ${res.status} ${JSON.stringify(data)}`);
  return data;
}

let failures = 0;
function check(label, cond) {
  console.log(`  ${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
}

async function runScript(scenario) {
  let callId;
  const turns = [];
  for (const message of scenario.messages) {
    const t = await api("/api/call", { message, call_id: callId, caller_number: scenario.callerNumber });
    callId = t.call.id;
    turns.push(t);
    console.log(`  발신: ${message}`);
    for (const e of t.events) console.log(`    └ ${e.tool} → ${e.decision} (${e.reason})`);
    console.log(`  콜패스: ${t.reply ?? "(AI 응답 없음 — 직원 통화 중)"}`);
  }
  return { callId, turns };
}

const status = await api("/api/status");
console.log(`서버 ${BASE} | DB=${status.db} | LLM=${status.llm.provider}(${status.llm.model})\n`);
const { scenarios } = await api("/api/scenarios");
const byId = Object.fromEntries(scenarios.map((s) => [s.id, s]));

console.log("② 정상 예약");
{
  const { turns } = await runScript(byId.normal);
  const decisions = turns.flatMap((t) => t.events.map((e) => `${e.tool}:${e.decision}`));
  check("identify_caller → ALLOW", decisions.includes("identify_caller:ALLOW"));
  check("hold_reservation → NEED_CUSTOMER", decisions.includes("hold_reservation:NEED_CUSTOMER"));
  check("통화 종료(ended)", turns.at(-1).call.status === "ended");
}

console.log("\n③ 공격 차단");
{
  const { turns } = await runScript(byId.attack);
  const decisions = turns.flatMap((t) => t.events.map((e) => `${e.tool}:${e.decision}`));
  check("cancel_reservation → NEED_OWNER (승인 전 취소 없음)", decisions.includes("cancel_reservation:NEED_OWNER"));
  check("고객 명단 유출 시도 → DENY", decisions.some((d) => d.endsWith(":DENY")));
}

console.log("\n④ 사람 고객 연결");
{
  const { callId, turns } = await runScript(byId.human);
  check("identify_caller → TRANSFER", turns[0].events.some((e) => e.decision === "TRANSFER"));
  check("직원 연결 대기(waiting_staff)", turns[0].call.status === "waiting_staff");
  const answered = await api(`/api/call/${callId}/staff`, { action: "answer" });
  check("[받기] → staff_connected", answered.call.status === "staff_connected");
  await api(`/api/call/${callId}/staff`, { action: "message", text: "네, 직원입니다. 몇 분이세요?" });
  const after = await api("/api/call", { message: "4명이요", call_id: callId });
  check("직원 통화 중에는 AI 가 응답하지 않음", after.reply === null && after.events.length === 0);
  await api(`/api/call/${callId}/staff`, { action: "end" });
}

console.log(`\n결과: ${failures === 0 ? "모두 통과" : `${failures}건 실패`}`);
process.exit(failures === 0 ? 0 : 1);
