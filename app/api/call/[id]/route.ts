// GET /api/call/:id — 통화 상태·대화 기록·판정 기록 조회
// (직원 메시지 수신, 30초 콜백 전환, 고객 확인 만료를 조회 시점에 반영)
import { NextResponse } from "next/server";
import { listCallActions, refreshCall } from "@/lib/call-engine";
import { errorResponse } from "@/lib/http";
import { notifyChange } from "@/lib/realtime";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const { call, changed } = await refreshCall(id);
    if (changed) await notifyChange(call.store_id, "call");
    return NextResponse.json({ call, actions: await listCallActions(call) });
  } catch (err) {
    return errorResponse(err);
  }
}
