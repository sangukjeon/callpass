// GET /api/call/:id — 통화 상태·대화 기록 조회 (직원 메시지 수신, 30초 콜백 전환 반영)
import { NextResponse } from "next/server";
import { getCallState } from "@/lib/call-engine";
import { errorResponse } from "@/lib/http";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    return NextResponse.json({ call: await getCallState(id) });
  } catch (err) {
    return errorResponse(err);
  }
}
