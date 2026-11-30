import { afterEach, describe, expect, it } from "vitest";
import { requireOwner, PASSCODE_HEADER } from "@/lib/http";

const req = (code?: string) =>
  new Request("http://localhost/api/dashboard", { headers: code ? { [PASSCODE_HEADER]: code } : {} });

afterEach(() => {
  delete process.env.DASHBOARD_PASSCODE;
});

describe("대시보드 비밀번호 보호 (DASHBOARD_PASSCODE)", () => {
  it("설정하지 않으면 통과 (시연 기본값)", () => {
    expect(requireOwner(req())).toBeNull();
  });
  it("설정하면 틀린/없는 비밀번호는 401, 맞으면 통과", async () => {
    process.env.DASHBOARD_PASSCODE = "sodam-1234";
    const none = requireOwner(req());
    expect(none?.status).toBe(401);
    expect(await none?.json()).toMatchObject({ passcode_required: true });
    expect(requireOwner(req("wrong"))?.status).toBe(401);
    expect(requireOwner(req("sodam-12345"))?.status).toBe(401);
    expect(requireOwner(req("sodam-1234"))).toBeNull();
  });
});
