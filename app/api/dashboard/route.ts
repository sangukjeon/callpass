// GET /api/dashboard?store_id= — 사장님 대시보드 데이터 (통화·판정·승인 대기·고객 확인·예약·콜백)
import { NextResponse } from "next/server";
import { DEMO_STORE_ID, getRepo } from "@/lib/db";
import { getDashboard } from "@/lib/owner";
import { errorResponse, requireOwner } from "@/lib/http";
import { notifyChange, realtimeConfigured } from "@/lib/realtime";
import { llmInfo } from "@/lib/llm";

export async function GET(req: Request) {
  const denied = requireOwner(req);
  if (denied) return denied;
  const storeId = new URL(req.url).searchParams.get("store_id") || DEMO_STORE_ID;
  try {
    const { data, changed } = await getDashboard(storeId);
    if (changed) await notifyChange(storeId, "timeout");
    return NextResponse.json({
      ...data,
      mode: { db: getRepo().kind, llm: llmInfo(), realtime: realtimeConfigured() },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
