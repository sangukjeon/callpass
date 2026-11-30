// LLM 키 없이 /setup 을 시연하기 위한 "예시 사진의 정답 인식 결과".
// public/samples/*.png (가상 매장 사진)와 바이트가 정확히 같을 때만 사용한다 (SHA-256 비교).
// 다른 사진은 데모 모드에서 인식하지 않는다 — 지어낸 결과를 돌려주지 않기 위함.
// 사진을 다시 만들면(scripts/make-sample-images.mjs) 아래 해시를 갱신해야 한다 (테스트가 불일치를 잡는다).
import type { RawExtraction } from "./setup";

export const SAMPLE_IMAGES: Record<string, { file: string; label: string; result: RawExtraction }> = {
  "885b0686c18fb592f220b1ebdc4485f2f2b779746d47f30b845e0f81d344a51a": {
    file: "public/samples/menu-sample.png",
    label: "예시 메뉴판",
    result: {
      store_name: "소담식당",
      phone: null,
      menu: [
        { name: "된장찌개", price: 9000, category: "식사", description: null },
        { name: "김치찌개", price: 9000, category: "식사", description: null },
        { name: "제육볶음", price: 11000, category: "식사", description: null },
        { name: "들기름 막국수", price: 10000, category: "식사", description: null },
        { name: "소담 한상차림(2인)", price: 32000, category: "정식", description: "찌개·제육·생선구이·반찬 7종" },
        { name: "해물파전", price: 16000, category: "안주·추가", description: null },
        { name: "공기밥", price: 1000, category: "안주·추가", description: null },
      ],
      hours: [],
      parking: null,
      notes: "콜키지 불가. 단체석(최대 12명) 문의.",
      warnings: [],
    },
  },
  "03104a2d8f988ff8c93dcc6eca52cd20ca887ba8c4cdfe1880703426e611f481": {
    file: "public/samples/hours-sample.png",
    label: "예시 영업시간 안내문",
    result: {
      store_name: null,
      phone: null,
      menu: [],
      hours: [
        { day: "mon", closed: true, open: null, close: null, break_start: null, break_end: null },
        { day: "tue", closed: false, open: "11:00", close: "21:30", break_start: "15:00", break_end: "17:00" },
        { day: "wed", closed: false, open: "11:00", close: "21:30", break_start: "15:00", break_end: "17:00" },
        { day: "thu", closed: false, open: "11:00", close: "21:30", break_start: "15:00", break_end: "17:00" },
        { day: "fri", closed: false, open: "11:00", close: "21:30", break_start: "15:00", break_end: "17:00" },
        { day: "sat", closed: false, open: "11:00", close: "21:00", break_start: null, break_end: null },
        { day: "sun", closed: false, open: "11:00", close: "21:00", break_start: null, break_end: null },
      ],
      parking: "건물 뒤 2대 (2시간 무료)",
      notes: "라스트오더 20:30.",
      warnings: [],
    },
  },
};
