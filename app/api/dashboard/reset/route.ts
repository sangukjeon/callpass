// POST /api/dashboard/reset — 시연 데이터 초기화 (사장님 전용, DASHBOARD_PASSCODE 보호)
// body: { store_id?, confirm: "reset-demo" }
// 통화·판정 기록·고객 확인·콜백을 지우고 예약·매장 정보·규칙을 시드 상태로 되돌린다.
import { NextResponse } from "next/server";
import { DEMO_STORE_ID } from "@/lib/db";
import { resetDemoData } from "@/lib/owner";
import { badRequest, errorResponse, optionalString, readJson, requireOwner } from "@/lib/http";
import { notifyChange } from "@/lib/realtime";

export async function POST(req: Request) {
  const denied = requireOwner(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (!body) return badRequest("JSON 본문이 필요합니다");
  const storeId = optionalString(body.store_id) ?? DEMO_STORE_ID;
  try {
    const deleted = await resetDemoData(storeId, body.confirm);
    await notifyChange(storeId, "reset");
    return NextResponse.json({
      ok: true,
      deleted,
      message: `시연 데이터를 처음 상태로 되돌렸어요 (통화 ${deleted.calls}건·판정 기록 ${deleted.actions}건 삭제)`,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
