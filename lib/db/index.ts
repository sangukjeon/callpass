// 저장소 선택: Supabase 환경 변수가 있으면 Supabase, 없으면 메모리 저장소.
import type { Repo } from "./repo";
import { memoryRepo } from "./memory";
import { createSupabaseRepo } from "./supabase";

export type { Repo } from "./repo";
export { DEMO_STORE_ID } from "./seed";

let cached: Repo | null = null;

export function getRepo(): Repo {
  if (cached) return cached;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  cached = url && key ? createSupabaseRepo(url, key) : memoryRepo;
  return cached;
}
