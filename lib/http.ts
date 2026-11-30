// API 라우트 공통 도우미
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { CallError } from "./call-engine";

export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const optionalString = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export function errorResponse(err: unknown) {
  if (err instanceof CallError) {
    const details = (err as CallError & { details?: string[] }).details;
    return NextResponse.json(details ? { error: err.message, details } : { error: err.message }, { status: err.status });
  }
  console.error("[callpass] API 오류", err);
  return NextResponse.json({ error: "서버 오류가 발생했습니다" }, { status: 500 });
}

export const PASSCODE_HEADER = "x-callpass-passcode";

/** 사장님·직원 전용 API 보호. DASHBOARD_PASSCODE 가 설정된 경우에만 확인한다 (시연 기본값: 꺼짐) */
export function requireOwner(req: Request): NextResponse | null {
  const expected = process.env.DASHBOARD_PASSCODE;
  if (!expected) return null;
  const given = req.headers.get(PASSCODE_HEADER) ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length === b.length && timingSafeEqual(a, b)) return null;
  return NextResponse.json({ error: "대시보드 비밀번호가 필요합니다", passcode_required: true }, { status: 401 });
}
