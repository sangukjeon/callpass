"use client";
import { useEffect, useState } from "react";

/** 1초마다 갱신되는 현재 시각(ms). offset: 서버시각 - 브라우저시각 */
export function useNow(intervalMs = 1000, offset = 0): number {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    setNow(Date.now() + offset);
    const t = setInterval(() => setNow(Date.now() + offset), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs, offset]);
  return now;
}

export function secondsLeft(untilIso: string | null | undefined, now: number): number {
  if (!untilIso) return 0;
  return Math.max(0, Math.ceil((Date.parse(untilIso) - now) / 1000));
}

/** 18:45:16 (좁은 칸용 24시간제) */
export function formatTime24(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "Asia/Seoul" });
}

export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Seoul" });
}

const PASSCODE_KEY = "callpass-passcode";
export function getPasscode(): string {
  try {
    return sessionStorage.getItem(PASSCODE_KEY) ?? "";
  } catch {
    return "";
  }
}
export function setPasscode(v: string): void {
  try {
    sessionStorage.setItem(PASSCODE_KEY, v);
  } catch {
    /* 저장 불가(사생활 보호 모드 등) → 이번 화면에서만 사용 */
  }
}

/** 사장님 전용 API 호출 (DASHBOARD_PASSCODE 가 설정된 경우 헤더로 전달) */
export async function ownerFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const code = getPasscode();
  if (code) headers.set("x-callpass-passcode", code);
  // FormData(사진 업로드)는 브라우저가 boundary 를 붙이도록 content-type 을 비워 둔다
  if (typeof init.body === "string" && !headers.has("content-type")) headers.set("content-type", "application/json");
  return fetch(url, { ...init, headers, cache: "no-store" });
}

export async function postJson<T>(url: string, body: unknown, owner = false): Promise<T> {
  const res = owner
    ? await ownerFetch(url, { method: "POST", body: JSON.stringify(body) })
    : await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `요청 실패 (${res.status})`);
  return data as T;
}
