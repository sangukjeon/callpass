// POST /api/setup/save — 사장님이 확인·수정한 매장 정보를 "승인" 상태로 저장
// body: { store_id?, name, address, phone, description, parking, notes, seats, menu[], hours[7], source }
import { NextResponse } from "next/server";
import { DEMO_STORE_ID } from "@/lib/db";
import { approveAndSave } from "@/lib/setup";
import { badRequest, errorResponse, optionalString, readJson, requireOwner } from "@/lib/http";
import { notifyChange } from "@/lib/realtime";

export async function POST(req: Request) {
  const denied = requireOwner(req);
  if (denied) return denied;
  const body = await readJson(req);
  if (!body) return badRequest("JSON 본문이 필요합니다");
  try {
    const state = await approveAndSave(optionalString(body.store_id) ?? DEMO_STORE_ID, body as never);
    await notifyChange(state.store.id, "profile");
    return NextResponse.json(state);
  } catch (err) {
    return errorResponse(err);
  }
}
