// POST /api/dashboard/rules — 규칙 설정. body: { store_id?, allow_ai_calls?, group_threshold?, max_turns? }
import { NextResponse } from "next/server";
import { DEMO_STORE_ID } from "@/lib/db";
import { updateRules } from "@/lib/owner";
import { badRequest, errorResponse, optionalString, readJson, requireOwner } from "@/lib/http";
import { notifyChange } from "@/lib/realtime";

export async function POST(req: Request) {
  const denied = requireOwner(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (!body) return badRequest("JSON 본문이 필요합니다");
  const storeId = optionalString(body.store_id) ?? DEMO_STORE_ID;
  try {
    const store = await updateRules(storeId, body);
    await notifyChange(store.id, "rules");
    return NextResponse.json({ store });
  } catch (err) {
    return errorResponse(err);
  }
}
