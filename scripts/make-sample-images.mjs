#!/usr/bin/env node
// /setup 시연용 예시 사진(메뉴판·영업시간 안내문)을 만든다. 실제 매장 사진이 아닌 가상 매장 이미지다.
// 사진을 다시 만들면 바이트가 바뀌므로 lib/setup-samples.ts 의 SHA-256 값도 갱신해야 한다
// (npm test 의 setup 테스트가 불일치를 알려준다).
import { chromium } from "playwright";

const base = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: "Noto Sans CJK KR", "Noto Sans KR", "Apple SD Gothic Neo", sans-serif; }
`;

const menuHtml = `<html><head><style>${base}
  body { width: 720px; height: 960px; background: #2f3a2f; color: #f6f1e3; padding: 48px 56px; }
  h1 { font-size: 46px; text-align: center; letter-spacing: 6px; }
  .sub { text-align: center; color: #cfc6a8; margin: 10px 0 32px; font-size: 20px; }
  h2 { font-size: 24px; color: #f2c46d; border-bottom: 2px dashed #6b7a5f; padding-bottom: 6px; margin: 26px 0 12px; }
  .item { display: flex; justify-content: space-between; font-size: 28px; margin: 12px 0; }
  .desc { font-size: 17px; color: #cfc6a8; margin-top: -6px; }
  .foot { position: absolute; bottom: 40px; left: 56px; right: 56px; text-align: center; font-size: 18px; color: #cfc6a8; }
</style></head><body>
  <h1>소담식당 메뉴</h1>
  <div class="sub">집밥 한 상 · 가격은 부가세 포함</div>
  <h2>식사</h2>
  <div class="item"><span>된장찌개</span><span>9,000원</span></div>
  <div class="item"><span>김치찌개</span><span>9,000원</span></div>
  <div class="item"><span>제육볶음</span><span>11,000원</span></div>
  <div class="item"><span>들기름 막국수</span><span>10,000원</span></div>
  <h2>정식</h2>
  <div class="item"><span>소담 한상차림 (2인)</span><span>32,000원</span></div>
  <div class="desc">찌개 · 제육 · 생선구이 · 반찬 7종</div>
  <h2>안주 · 추가</h2>
  <div class="item"><span>해물파전</span><span>16,000원</span></div>
  <div class="item"><span>공기밥</span><span>1,000원</span></div>
  <div class="foot">* 콜키지 불가 · 단체석(최대 12명) 문의</div>
</body></html>`;

const hoursHtml = `<html><head><style>${base}
  body { width: 720px; height: 720px; background: #fffdf6; color: #222; padding: 56px; border: 14px solid #c8553d; }
  h1 { font-size: 44px; text-align: center; margin-bottom: 36px; }
  .row { display: flex; justify-content: space-between; font-size: 30px; padding: 14px 0; border-bottom: 1px solid #e5dccb; }
  .note { margin-top: 30px; font-size: 24px; color: #c8553d; text-align: center; line-height: 1.6; }
</style></head><body>
  <h1>영업시간 안내</h1>
  <div class="row"><span>화 ~ 금</span><span>11:00 ~ 21:30</span></div>
  <div class="row"><span>브레이크타임 (평일)</span><span>15:00 ~ 17:00</span></div>
  <div class="row"><span>토 · 일</span><span>11:00 ~ 21:00</span></div>
  <div class="row"><span>월요일</span><span>정기 휴무</span></div>
  <div class="note">라스트오더 20:30<br/>주차: 건물 뒤 2대 (2시간 무료)</div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [name, html, w, h] of [
  ["menu-sample", menuHtml, 720, 960],
  ["hours-sample", hoursHtml, 720, 720],
]) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(html);
  await page.screenshot({ path: `public/samples/${name}.png` });
  console.log(`public/samples/${name}.png`);
}
await browser.close();
