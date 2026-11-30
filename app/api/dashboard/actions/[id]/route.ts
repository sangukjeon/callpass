// POST /api/dashboard/actions/:id — 사장님 승인/거부. body: { decision: "approve" | "reject" }
import { NextResponse } from "next/server";
import { decideAction } from "@/lib/owner";
import { badRequest, errorResponse, readJson, requireOwner } from "@/lib/http";
import { notifyChange } from "@/lib/realtime";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const denied = requireOwner(req);
  if (denied) return denied;
  const { id } = await ctx.params;
  const body = await readJson(req);
  if (!body || (body.decision !== "approve" && body.decision !== "reject")) {
    return badRequest("decision 은 approve | reject 중 하나여야 합니다");
  }
  try {
    const result = await decideAction(id, body.decision);
    await notifyChange(result.action.store_id, "approval");
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
