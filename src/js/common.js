// 兩頁共用：環境、登入與拿資料（門房）、讀 CSV、切換頁面。
// 四個檔案依 common → money → health → main 的順序載入，共用同一個全域範圍；載入當下只能用前面檔案的東西。

const IS_LOCAL = ['localhost', '127.0.0.1'].includes(window.location.hostname);

// 本機資料來源切換：
//   true  → 走 FastAPI（localhost:8000），每日快照 + Finnhub 股價回寫（需 docker compose up）
//   false → 網頁模式，與 GitHub Pages 相同向門房拿資料，不存快照（不需 Docker）
const USE_SNAPSHOT_BACKEND = false;
const USE_BACKEND = IS_LOCAL && USE_SNAPSHOT_BACKEND;

// ── 門房（apps_script/gate.gs）：密碼由 Google 那端比對，對了才給資料；這裡不存密碼也不存比對用的雜湊 ──
const GATE_URL     = 'https://script.google.com/macros/s/AKfycbysZaxkyIwQ8Xs5Cxq21ci_zHDAzQfchPfgqdLe4lR_2l-Ras40b3QKkTMaY3c0UXbf/exec';
const PASSWORD_KEY = 'gatePassword';
let sheetsReady    = null;   // 這次載入的四張表（Promise）

const savedPassword = () => sessionStorage.getItem(PASSWORD_KEY) || localStorage.getItem(PASSWORD_KEY) || '';
function forgetPassword() {
  sessionStorage.removeItem(PASSWORD_KEY);
  localStorage.removeItem(PASSWORD_KEY);
}

async function fetchSheets(password) {
  let res;
  try {
    // 不設 Content-Type：維持簡單請求，Apps Script 不支援預檢（OPTIONS）
    const r = await fetch(GATE_URL, { method: 'POST', body: JSON.stringify({ password }), signal: AbortSignal.timeout(30000) });
    res = r.ok ? await r.json() : null;
  } catch (e) { res = null; }
  if (!res) throw new Error('連不到資料來源，請稍後再試');
  if (!res.ok) throw Object.assign(new Error(res.message), { reason: res.reason });
  return res.sheets;
}

function askPassword(message = '') {
  document.getElementById('authError').textContent = message;
  document.getElementById('authOverlay').style.display = 'flex';
  document.getElementById('authInput').focus();
}

async function signIn(event) {
  event.preventDefault();
  const input = document.getElementById('authInput'), btn = document.getElementById('authSubmit');
  const password = input.value.trim();
  document.getElementById('authError').textContent = '';
  btn.disabled = true;
  btn.textContent = '確認中…';
  try {
    const sheets = await fetchSheets(password);
    forgetPassword();
    (document.getElementById('rememberMe').checked ? localStorage : sessionStorage).setItem(PASSWORD_KEY, password);
    document.getElementById('authOverlay').style.display = 'none';
    input.value = '';
    loadAll(sheets);
  } catch (e) {
    if (e.reason === 'password') input.value = '';
    askPassword(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '進入';
  }
}

function signOut() {
  forgetPassword();
  location.reload();
}

// 本地日期 YYYY-MM-DD（避免 toISOString 的 UTC 造成午夜後 off-by-one）
function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const SHEET_NAMES = { stock: '股票資料', bank: '銀行資料', pension: '勞退資料', history: '過去的紀錄', health: '健康資料' };

async function fetchFeed(feed) {
  const today = localDate();
  if (USE_BACKEND) {
    const r = await fetch(`http://localhost:8000/api/${feed}/refresh`);
    if (!r.ok) throw new Error('API 回應錯誤');
    return { text: await r.text(), source: r.headers.get('X-Data-Source') || 'fresh', date: r.headers.get('X-Snapshot-Date') || today };
  }
  const text = (await sheetsReady)[feed];
  if (text == null) throw new Error(`無法取得${SHEET_NAMES[feed]}`);   // 空白分頁是 ''，不算失敗
  return { text, source: 'fresh', date: today };
}

function parseAmount(str) {
  return parseFloat((str || '0').replace(/[$,"]/g, ''));
}

// ── 共用 CSV parser（引號感知，處理 "1,234" 這種含逗號的值）──
function splitCSVLine(line) {
  const parts = [];
  let cur = '', inQ = false;
  for (const ch of line) {
    if (ch === '"') { inQ = !inQ; }
    else if (ch === ',' && !inQ) { parts.push(cur.trim()); cur = ''; }
    else { cur += ch; }
  }
  parts.push(cur.trim());
  return parts;
}

// 回傳物件陣列；defaultValue 用於缺格（銀行/勞退填 '0'，股票填 ''）。
// 跳過空白標題，並以原始欄位索引對齊，避免中間空欄造成位移。
function parseCSV(text, defaultValue = '') {
  const lines = text.trim().split('\n').filter(l => l.trim());
  if (!lines.length) return [];
  const headers = splitCSVLine(lines[0]);
  return lines.slice(1).map(line => {
    const vals = splitCSVLine(line);
    const obj  = {};
    headers.forEach((h, i) => { if (h) obj[h] = vals[i] || defaultValue; });
    return obj;
  });
}

// ── 金錢資產／健康資產：同一個密碼進來，切換只換畫面，不重抓資料 ──
function showPage(page) {
  document.body.dataset.page = page;
  document.querySelectorAll('[data-page-tab]').forEach(btn => {
    const on = btn.dataset.pageTab === page;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on);
  });
  history.replaceState(null, '', page === 'health' ? '#health' : location.pathname + location.search);   // 重新整理網頁時留在同一頁
  scrollTo(0, 0);
}

// ── 收合 ──
function toggleAcc(header)   { header.setAttribute('aria-expanded', header.closest('.acc-item').classList.toggle('open')); }
