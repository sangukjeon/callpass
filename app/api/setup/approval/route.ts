// POST /api/setup/approval — 매장 정보 승인 해제/재승인. body: { store_id?, approved: boolean }
import { NextResponse } from "next/server";
import { DEMO_STORE_ID } from "@/lib/db";
import { setApproval } from "@/lib/setup";
import { badRequest, errorResponse, optionalString, readJson, requireOwner } from "@/lib/http";
import { notifyChange } from "@/lib/realtime";

export async function POST(req: Request) {
  const denied = requireOwner(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (!body || typeof body.approved !== "boolean") return badRequest("approved(true/false)가 필요합니다");
  try {
    const state = await setApproval(optionalString(body.store_id) ?? DEMO_STORE_ID, body.approved);
    await notifyChange(state.store.id, "profile");
    return NextResponse.json(state);
  } catch (err) {
    return errorResponse(err);
  }
}
