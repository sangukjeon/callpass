"use client";
// 매장 정보 자동 세팅: ① 가게 찾기(네이버 공식 API) ② 사진 인식(LLM) ③ 사장님 확인·수정 ④ 승인 저장
import { useCallback, useEffect, useRef, useState } from "react";
import type { Store, StoreProfile, Weekday } from "@/lib/types";
import type { ExtractionResult, PlaceCandidate, RawExtraction } from "@/lib/setup";
import { DEMO_STORE_ID } from "@/lib/db/seed";
import { WEEKDAY_KO } from "@/lib/time";
import { Ban, CircleCheck, ImagePlus, Images, Plus, ScanText, Search, Trash2 } from "lucide-react";
import PasscodeForm from "../components/PasscodeForm";
import { formatClock, ownerFetch } from "../components/client-utils";

const DAYS: Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const ACCEPT = "image/jpeg,image/png,image/webp,image/gif";
const SAMPLES = [
  { url: "/samples/menu-sample.png", name: "예시-메뉴판.png" },
  { url: "/samples/hours-sample.png", name: "예시-영업시간.png" },
];

interface SetupInfo {
  store: Store;
  profile: StoreProfile | null;
  naver_available: boolean;
  vision: { provider: string; model: string; available: boolean };
}
interface MenuRow {
  key: string;
  name: string;
  price: string;
  category: string;
  description: string;
}
interface HoursRow {
  day: Weekday;
  closed: boolean;
  open: string;
  close: string;
  break_start: string;
  break_end: string;
}
interface FormState {
  name: string;
  address: string;
  phone: string;
  description: string;
  parking: string;
  notes: string;
  seats: string;
  menu: MenuRow[];
  hours: HoursRow[];
}

let keySeq = 0;
const newKey = () => `m${++keySeq}`;

function formFrom(store: Store, p: StoreProfile | null): FormState {
  return {
    name: store.name,
    address: p?.address ?? "",
    phone: p?.phone ?? "",
    description: p?.description ?? "",
    parking: p?.parking ?? "",
    notes: p?.notes ?? "",
    seats: String(p?.seats ?? 20),
    menu: (p?.menu ?? []).map((m) => ({
      key: newKey(),
      name: m.name,
      price: m.price === null ? "" : String(m.price),
      category: m.category ?? "",
      description: m.description ?? "",
    })),
    hours: DAYS.map((day) => {
      const h = p?.hours.find((x) => x.day === day);
      return {
        day,
        closed: h?.closed ?? false,
        open: h?.open ?? "",
        close: h?.close ?? "",
        break_start: h?.break_start ?? "",
        break_end: h?.break_end ?? "",
      };
    }),
  };
}

/** 큰 사진은 브라우저에서 줄여 올린다 (서버리스 요청 한도 4.5MB) */
async function prepareImage(file: File): Promise<File> {
  const allowed = ACCEPT.split(",");
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    if (allowed.includes(file.type) && file.size <= 3 * 1024 * 1024) return file;
    throw new Error(`'${file.name}' 은(는) 열 수 없는 사진 형식이에요 (JPG·PNG·WebP)`);
  }
  const longest = Math.max(bmp.width, bmp.height);
  if (allowed.includes(file.type) && file.size <= 1.5 * 1024 * 1024 && longest <= 2000) {
    bmp.close();
    return file; // 그대로 전송 (예시 사진은 바이트가 그대로 유지돼야 데모 인식이 된다)
  }
  const scale = Math.min(1, 1600 / longest);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.85));
  if (!blob) throw new Error("사진을 줄이지 못했어요");
  return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
}

export default function SetupClient() {
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [needPasscode, setNeedPasscode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sources, setSources] = useState<Set<string>>(new Set());

  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<PlaceCandidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchMsg, setSearchMsg] = useState<string | null>(null);

  const [files, setFiles] = useState<File[]>([]);
  const [previews, setPreviews] = useState<string[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [extractMsg, setExtractMsg] = useState<{ ok: boolean; text: string; warnings?: string[] } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveErrors, setSaveErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    const res = await ownerFetch(`/api/setup?store_id=${DEMO_STORE_ID}`);
    if (res.status === 401) {
      setNeedPasscode(true);
      return;
    }
    const d = await res.json();
    if (!res.ok) {
      setError(d.error ?? "불러오지 못했어요");
      return;
    }
    setNeedPasscode(false);
    setInfo(d);
    setForm((f) => f ?? formFrom(d.store, d.profile));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const urls = files.map((f) => URL.createObjectURL(f));
    setPreviews(urls);
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);

  if (needPasscode) return <PasscodeForm title="매장 세팅" onSubmit={() => void load()} />;
  if (!info || !form) return <main className="container"><p className="muted">{error ?? "불러오는 중…"}</p></main>;

  const update = (patch: Partial<FormState>) => {
    setForm({ ...form, ...patch });
    setSaved(false);
    setConfirmed(false);
  };
  const updateMenu = (key: string, patch: Partial<MenuRow>) =>
    update({ menu: form.menu.map((m) => (m.key === key ? { ...m, ...patch } : m)) });
  const updateHours = (day: Weekday, patch: Partial<HoursRow>) =>
    update({ hours: form.hours.map((h) => (h.day === day ? { ...h, ...patch } : h)) });

  // ① 네이버 검색
  const search = async () => {
    setSearching(true);
    setSearchMsg(null);
    try {
      const res = await ownerFetch(`/api/setup/search?q=${encodeURIComponent(query)}`);
      const d = await res.json();
      if (!res.ok) throw new Error(d.error ?? "검색하지 못했어요");
      setPlaces(d.items);
      if (d.items.length === 0) setSearchMsg("검색 결과가 없어요. 아래에 직접 입력해 주세요.");
    } catch (e) {
      setSearchMsg((e as Error).message);
    } finally {
      setSearching(false);
    }
  };
  const choosePlace = (p: PlaceCandidate) => {
    update({
      name: p.name || form.name,
      address: p.road_address || p.address || form.address,
      phone: p.phone || form.phone,
      description: form.description || (p.category ? `${p.category}` : ""),
    });
    setSources(new Set([...sources, "naver"]));
    setSearchMsg(`'${p.name}' 정보를 양식에 채웠어요. 아래에서 확인해 주세요.`);
  };

  // ② 사진 인식
  const addFiles = async (list: FileList | File[]) => {
    setExtractMsg(null);
    try {
      const prepared = await Promise.all([...list].map(prepareImage));
      setFiles((prev) => [...prev, ...prepared].slice(0, 6));
    } catch (e) {
      setExtractMsg({ ok: false, text: (e as Error).message });
    }
  };
  const useSamples = async () => {
    const loaded = await Promise.all(
      SAMPLES.map(async (s) => new File([await (await fetch(s.url)).blob()], s.name, { type: "image/png" })),
    );
    setFiles([]);
    await addFiles(loaded);
  };
  const applyExtraction = (x: RawExtraction) => {
    const next: FormState = { ...form };
    if (x.store_name && !form.name.trim()) next.name = x.store_name;
    if (x.phone && !form.phone.trim()) next.phone = x.phone;
    if (x.menu.length) {
      next.menu = x.menu.map((m) => ({
        key: newKey(),
        name: m.name,
        price: m.price === null ? "" : String(m.price),
        category: m.category ?? "",
        description: m.description ?? "",
      }));
    }
    if (x.hours.length) {
      next.hours = form.hours.map((h) => {
        const e = x.hours.find((y) => y.day === h.day);
        return e
          ? {
              day: h.day,
              closed: e.closed,
              open: e.open ?? "",
              close: e.close ?? "",
              break_start: e.break_start ?? "",
              break_end: e.break_end ?? "",
            }
          : h;
      });
    }
    if (x.parking) next.parking = x.parking;
    if (x.notes && !form.notes.includes(x.notes)) next.notes = [form.notes, x.notes].filter(Boolean).join(" ");
    update(next);
  };
  const extract = async () => {
    setExtracting(true);
    setExtractMsg(null);
    try {
      const fd = new FormData();
      files.forEach((f) => fd.append("images", f, f.name));
      const res = await ownerFetch("/api/setup/extract", { method: "POST", body: fd });
      const d = (await res.json()) as ExtractionResult & { error?: string };
      if (!res.ok) throw new Error(d.error ?? "사진을 인식하지 못했어요");
      applyExtraction(d.extraction);
      setSources(new Set([...sources, "image"]));
      const x = d.extraction;
      setExtractMsg({
        ok: true,
        text: `${d.mode === "demo_sample" ? "데모 모드(예시 사진의 미리 준비된 인식 결과)" : `LLM 인식 (${d.provider})`}: 메뉴 ${x.menu.length}개, 영업시간 ${x.hours.length}일을 읽어 양식에 반영했어요. 아래에서 꼭 확인하고 고쳐 주세요.`,
        warnings: x.warnings,
      });
    } catch (e) {
      setExtractMsg({ ok: false, text: (e as Error).message });
    } finally {
      setExtracting(false);
    }
  };

  // ④ 승인 저장
  const save = async () => {
    setSaving(true);
    setSaveErrors([]);
    try {
      const source = sources.has("naver") && sources.has("image") ? "naver+image" : sources.has("image") ? "image" : sources.has("naver") ? "naver" : "manual";
      const res = await ownerFetch("/api/setup/save", {
        method: "POST",
        body: JSON.stringify({
          store_id: info.store.id,
          name: form.name,
          address: form.address,
          phone: form.phone,
          description: form.description,
          parking: form.parking,
          notes: form.notes,
          seats: form.seats,
          menu: form.menu.map((m) => ({ name: m.name, price: m.price.trim() === "" ? null : m.price, category: m.category, description: m.description })),
          hours: form.hours.map((h) =>
            h.closed ? { day: h.day, closed: true } : { day: h.day, closed: false, open: h.open, close: h.close, break_start: h.break_start || null, break_end: h.break_end || null },
          ),
          source,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setSaveErrors(d.details ?? [d.error ?? "저장 실패"]);
        return;
      }
      setInfo({ ...info, store: d.store, profile: d.profile });
      setSaved(true);
    } finally {
      setSaving(false);
    }
  };
  const toggleApproval = async (approved: boolean) => {
    const res = await ownerFetch("/api/setup/approval", { method: "POST", body: JSON.stringify({ store_id: info.store.id, approved }) });
    const d = await res.json();
    if (res.ok) setInfo({ ...info, store: d.store, profile: d.profile });
    else setError(d.error);
  };

  const p = info.profile;
  return (
    <main className="container stack" style={{ maxWidth: 1040 }}>
      <header>
        <h1 className="page-title">매장 정보 자동 세팅</h1>
        <p className="muted" style={{ margin: 0 }}>
          가게를 찾고 메뉴판·영업시간 사진을 올리면 AI 가 정보를 읽어 와요. <strong>사장님이 확인하고 승인한 정보로만</strong> 콜패스가 손님 전화에 답해요.
        </p>
      </header>

      <section className="card row" data-testid="setup-status">
        <div style={{ flex: 1, minWidth: 0 }}>
          <strong>{info.store.name}</strong>{" "}
          <span className={`tag ${p?.approved ? "tone-success" : "tone-danger"}`} data-testid="approval-chip">
            {p?.approved ? <CircleCheck aria-hidden="true" /> : <Ban aria-hidden="true" />}
            {p?.approved ? "승인됨 · AI 가 이 정보로 답해요" : "미승인 · AI 가 매장 정보를 답하지 않아요"}
          </span>
          <div className="small muted">
            {p ? `출처 ${p.source} · 메뉴 ${p.menu.length}개 · 좌석 ${p.seats}석${p.approved_at ? ` · 승인 ${formatClock(p.approved_at)}` : ""}` : "저장된 정보 없음"}
          </div>
        </div>
        {p && (p.approved ? (
          <button className="btn small tone-danger-text" onClick={() => void toggleApproval(false)} data-testid="unapprove">
            승인 해제 (AI 답변 중지)
          </button>
        ) : (
          <button className="btn small tone-success-text" onClick={() => void toggleApproval(true)}>
            다시 승인
          </button>
        ))}
      </section>

      {/* ① 가게 찾기 */}
      <section className="card stack" data-testid="step-search">
        <h2 className="section-title">① 가게 찾기 <span className="small muted" style={{ fontWeight: 400 }}>네이버 공식 지역 검색 API</span></h2>
        {!info.naver_available && (
          <p className="small muted" style={{ margin: 0 }} data-testid="naver-unavailable">
            네이버 검색 API 키(NAVER_CLIENT_ID / NAVER_CLIENT_SECRET)가 없어 검색을 쓸 수 없어요. 아래 ③에서 직접 입력해 주세요. 웹 크롤링은 하지 않아요.
          </p>
        )}
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim()) void search();
          }}
        >
          <input className="input" style={{ flex: 1, minWidth: 0 }} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="가게 이름 (예: 소담식당 성수)" disabled={!info.naver_available} data-testid="search-input" maxLength={50} />
          <button className="btn" disabled={!info.naver_available || searching || !query.trim()} data-testid="search-button">
            <Search size={16} aria-hidden="true" />
            {searching ? "검색 중…" : "검색하기"}
          </button>
        </form>
        {searchMsg && <p className="small" style={{ margin: 0 }}>{searchMsg}</p>}
        {places && places.length > 0 && (
          <ul className="list" data-testid="search-results">
            {places.map((pl, i) => (
              <li key={i} className="row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <strong>{pl.name}</strong> <span className="small muted">{pl.category}</span>
                  <div className="small muted">{pl.road_address || pl.address} {pl.phone && `· ${pl.phone}`}</div>
                </div>
                <button className="btn small" onClick={() => choosePlace(pl)} data-testid="choose-place">
                  이 가게로 채우기
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ② 사진 */}
      <section className="card stack" data-testid="step-photos">
        <h2 className="section-title">② 메뉴판·영업시간 사진</h2>
        <p className="small muted" style={{ margin: 0 }}>
          {info.vision.available
            ? `사진 인식: ${info.vision.provider} (${info.vision.model})`
            : "데모 모드예요. LLM 키가 없어 [예시 사진으로 해보기]의 사진만 미리 준비한 결과로 인식해요. 다른 사진은 지어내지 않고 직접 입력하도록 안내해요."}
        </p>
        <div className="row">
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) void addFiles(e.target.files);
              e.target.value = "";
            }}
            data-testid="file-input"
          />
          <button className="btn" onClick={() => fileInput.current?.click()} disabled={files.length >= 6}>
            <ImagePlus size={16} aria-hidden="true" />
            사진 고르기 (최대 6장)
          </button>
          <button className="btn" onClick={() => void useSamples()} data-testid="use-samples">
            <Images size={16} aria-hidden="true" />
            예시 사진으로 해보기
          </button>
          <span className="spacer" />
          <button className="btn" onClick={() => void extract()} disabled={!files.length || extracting} data-testid="extract">
            <ScanText size={16} aria-hidden="true" />
            {extracting ? "읽는 중…" : "사진에서 정보 읽기"}
          </button>
        </div>
        {files.length > 0 && (
          <div className="row" data-testid="photo-list">
            {files.map((f, i) => (
              <figure key={i} className="stack" style={{ margin: 0, width: 120, gap: 4 }}>
                <img src={previews[i]} alt={f.name} style={{ width: 120, height: 120, objectFit: "cover", borderRadius: 8, border: "1px solid var(--line)" }} />
                <figcaption className="small muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</figcaption>
                <button className="btn small" onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                  사진 빼기
                </button>
              </figure>
            ))}
          </div>
        )}
        {extractMsg && (
          <div className={extractMsg.ok ? "ok-box" : "warn-box"} style={{ display: "block" }} data-testid="extract-result" data-ok={extractMsg.ok}>
            {extractMsg.text}
            {extractMsg.warnings && extractMsg.warnings.length > 0 && (
              <ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {extractMsg.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* ③ 확인·수정 */}
      <section className="card stack" data-testid="step-review">
        <h2 className="section-title">③ 확인·수정</h2>
        <div className="grid-2">
          <label className="field"><span>매장 이름 *</span><input className="input" value={form.name} onChange={(e) => update({ name: e.target.value })} maxLength={60} data-testid="f-name" /></label>
          <label className="field"><span>전화번호</span><input className="input" value={form.phone} onChange={(e) => update({ phone: e.target.value })} maxLength={30} /></label>
          <label className="field"><span>주소</span><input className="input" value={form.address} onChange={(e) => update({ address: e.target.value })} maxLength={200} data-testid="f-address" /></label>
          <label className="field"><span>좌석 수 *</span><input className="input" type="number" min={1} max={1000} value={form.seats} onChange={(e) => update({ seats: e.target.value })} data-testid="f-seats" /></label>
          <label className="field"><span>소개</span><input className="input" value={form.description} onChange={(e) => update({ description: e.target.value })} maxLength={300} /></label>
          <label className="field"><span>주차 안내</span><input className="input" value={form.parking} onChange={(e) => update({ parking: e.target.value })} maxLength={200} data-testid="f-parking" /></label>
        </div>
        <label className="field">
          <span>매장 규칙 (콜키지·반려동물·라스트오더 등)</span>
          <textarea className="input" value={form.notes} onChange={(e) => update({ notes: e.target.value })} maxLength={1000} data-testid="f-notes" />
        </label>

        <div>
          <div className="row" style={{ marginBottom: 6 }}>
            <strong>메뉴 ({form.menu.length})</strong>
            <span className="spacer" />
            <button className="btn small" onClick={() => update({ menu: [...form.menu, { key: newKey(), name: "", price: "", category: "", description: "" }] })} data-testid="add-menu">
              <Plus size={16} aria-hidden="true" />
              메뉴 추가하기
            </button>
          </div>
          <div className="scroll-x">
            <table className="table" data-testid="menu-table">
              <thead>
                <tr><th>이름</th><th>가격(원)</th><th>분류</th><th>설명</th><th></th></tr>
              </thead>
              <tbody>
                {form.menu.map((m) => (
                  <tr key={m.key} data-testid="menu-row">
                    <td><input className="input" value={m.name} onChange={(e) => updateMenu(m.key, { name: e.target.value })} maxLength={60} aria-label="메뉴 이름" style={{ minWidth: 140 }} /></td>
                    <td><input className="input" inputMode="numeric" value={m.price} onChange={(e) => updateMenu(m.key, { price: e.target.value })} aria-label="가격" style={{ minWidth: 90 }} /></td>
                    <td><input className="input" value={m.category} onChange={(e) => updateMenu(m.key, { category: e.target.value })} maxLength={20} aria-label="분류" style={{ minWidth: 80 }} /></td>
                    <td><input className="input" value={m.description} onChange={(e) => updateMenu(m.key, { description: e.target.value })} maxLength={120} aria-label="설명" style={{ minWidth: 140 }} /></td>
                    <td><button className="btn small" onClick={() => update({ menu: form.menu.filter((x) => x.key !== m.key) })} aria-label={`${m.name || "메뉴"} 삭제하기`}><Trash2 size={16} aria-hidden="true" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <strong>영업시간</strong>
          <div className="scroll-x">
            <table className="table" data-testid="hours-table">
              <thead>
                <tr><th>요일</th><th>휴무</th><th>여는 시간</th><th>닫는 시간</th><th>브레이크 시작</th><th>브레이크 끝</th></tr>
              </thead>
              <tbody>
                {form.hours.map((h) => (
                  <tr key={h.day} data-testid="hours-row" data-day={h.day}>
                    <td><strong>{WEEKDAY_KO[h.day]}</strong></td>
                    <td><input type="checkbox" checked={h.closed} onChange={(e) => updateHours(h.day, { closed: e.target.checked })} aria-label={`${WEEKDAY_KO[h.day]}요일 휴무`} /></td>
                    {(["open", "close", "break_start", "break_end"] as const).map((k) => (
                      <td key={k}>
                        <input className="input" type="time" value={h[k]} disabled={h.closed} onChange={(e) => updateHours(h.day, { [k]: e.target.value })} aria-label={`${WEEKDAY_KO[h.day]} ${k}`} style={{ minWidth: 110 }} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* ④ 승인 */}
      <section className="card stack" data-testid="step-approve">
        <h2 className="section-title">④ 승인하고 저장</h2>
        <label className="toggle">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} data-testid="confirm-check" />
          위 내용을 확인했어요. 콜패스가 이 정보로만 손님에게 답해요
        </label>
        {saveErrors.length > 0 && (
          <div className="warn-box small" data-testid="save-errors">
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {saveErrors.map((e, i) => <li key={i}>{e}</li>)}
            </ul>
          </div>
        )}
        <div className="row">
          <button className="btn primary" onClick={() => void save()} disabled={!confirmed || saving} data-testid="save">
            {saving ? "저장 중…" : "승인하고 저장하기"}
          </button>
          {saved && (
            <span data-testid="saved" className="row" style={{ color: "var(--success-strong)", gap: 6 }}>
              <CircleCheck size={18} aria-hidden="true" />
              저장하고 승인했어요. 이제 <a href="/simulator">시뮬레이터</a>에서 물어봐 주세요
            </span>
          )}
        </div>
      </section>
    </main>
  );
}
