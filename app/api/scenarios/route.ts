// GET /api/scenarios?store_id= — 시연 시나리오 대본 (매장 영업일 기준으로 날짜 계산)
import { NextResponse } from "next/server";
import { getRepo, DEMO_STORE_ID } from "@/lib/db";
import { DEMO_HOURS } from "@/lib/db/seed";
import { buildScenarios } from "@/lib/scenarios";
import { isUuid } from "@/lib/call-engine";
import { kstDate } from "@/lib/time";

export async function GET(req: Request) {
  const storeId = new URL(req.url).searchParams.get("store_id") || DEMO_STORE_ID;
  if (!isUuid(storeId)) return NextResponse.json({ error: "store_id 형식이 올바르지 않습니다" }, { status: 400 });
  const profile = await getRepo().getProfile(storeId);
  const hours = profile?.hours?.length ? profile.hours : DEMO_HOURS;
  return NextResponse.json({ store_id: storeId, scenarios: buildScenarios(kstDate(), hours) });
}
