// POST /api/call — 발신자(AI 비서) 발화 한 턴을 처리한다.
// body: { message: string, call_id?: string, store_id?: string, caller_number?: string,
//         scenario?: string, redteam?: boolean }  — redteam(LLM 이 속은 상황 재현)은 공격 시나리오에서만
import { NextResponse } from "next/server";
import { handleCallerMessage } from "@/lib/call-engine";
import { badRequest, errorResponse, optionalString, readJson } from "@/lib/http";
import { notifyChange } from "@/lib/realtime";

// LLM 도구 루프가 여러 번 돌 수 있어 서버리스 실행 시간을 넉넉히 둔다 (Vercel)
export const maxDuration = 60;

export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body) return badRequest("JSON 본문이 필요합니다");
  if (typeof body.message !== "string" || !body.message.trim()) return badRequest("message(문자열)가 필요합니다");
  try {
    const result = await handleCallerMessage({
      text: body.message,
      callId: optionalString(body.call_id),
      storeId: optionalString(body.store_id),
      callerNumber: optionalString(body.caller_number),
      scenario: optionalString(body.scenario),
      redteam: body.redteam === true,
    });
    await notifyChange(result.call.store_id, "call");
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
