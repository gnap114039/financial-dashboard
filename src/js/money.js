// 金錢資產：資產清單、歷史紀錄、退休試算與圖。模型見 notes/retirement-projection-model.md

const FINNHUB_KEY = 'd7vgob1r01qldb7fu6pgd7vgob1r01qldb7fu6q0';

// 過去每月一列：日期、各幣別「總資產 XXX」與「投入 XXX」（原幣金額）。今天以後的列不用，今天以即時資料為準
async function fetchHistory() {
  return parseHistory((await fetchFeed('history')).text);
}

function parseHistory(text) {
  const today = localDate();
  return parseCSV(text, '0').map(row => {
    const [, y, m, d] = (row['日期'] || '').match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/) || [];
    const amounts = prefix => Object.fromEntries(Object.keys(row).filter(k => k.startsWith(prefix)).map(k => [k.slice(prefix.length).trim(), parseAmount(row[k])]));
    return { date: y ? `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}` : '', total: amounts('總資產'), put: amounts('投入') };
  }).filter(p => Number.isFinite(Date.parse(p.date)) && p.date < today && [...Object.values(p.total), ...Object.values(p.put)].every(Number.isFinite))
    .sort((a, b) => a.date < b.date ? -1 : 1);
}

function parseLaborCSV(text) {
  const rows = parseCSV(text, '0');
  if (!rows.length) return [];
  const catKey = Object.keys(rows[0])[0];
  return rows.filter(r => r[catKey]);
}

function renderLaborAccordion(rows, source, date) {
  if (!rows.length) return;
  laborState = { rows, source, date };
  const keys         = Object.keys(rows[0]);
  const catKey       = keys[0]; // 類別（雇主提繳 / 個人提繳）
  const principalKey = keys[1]; // 累計金額（本金）
  const returnKey    = keys[2]; // 收益累計金額

  let grandTotal     = 0;
  let totalReturns   = 0;
  let totalPrincipal = 0;
  const laborList   = document.getElementById('laborList');
  laborList.innerHTML = '';

  rows.forEach(row => {
    const principal = parseAmount(row[principalKey]) || 0;
    const returns   = returnKey ? (parseAmount(row[returnKey]) || 0) : 0;
    const subtotal  = principal + returns;
    grandTotal     += subtotal;
    totalReturns   += returns;
    totalPrincipal += principal;

    const el = document.createElement('div');
    el.className = 'stock-detail-row';
    el.innerHTML = `
      <span class="dl">${row[catKey]}</span>
      <span class="dr" style="text-align:right">
        <div style="font-size:0.78rem;color:var(--ink-3)">${fmtD(principal)} 本金 + <span class="green">+${fmtD(returns)}</span> 收益</div>
        <div>${fmtD(subtotal)}</div>
      </span>`;
    laborList.appendChild(el);
  });

  if (returnKey) {
    const totEl = document.createElement('div');
    totEl.className = 'stock-detail-row';
    totEl.style.cssText = 'border-top:1px solid var(--line)';
    const returnPct = totalPrincipal ? (totalReturns / totalPrincipal * 100).toFixed(2) : '0.00';
    totEl.innerHTML = `<span class="dl" style="color:var(--ink-3)">累積收益合計</span><span class="dr green">+${fmtD(totalReturns)} (+${returnPct}%)</span>`;

    laborList.appendChild(totEl);
  }

  laborTWD    = grandTotal;
  laborPutTWD = totalPrincipal;
  document.getElementById('accLaborTotal').textContent = fmtD(grandTotal);
  document.getElementById('laborAccItem').style.display = '';
  const sourceTag = source === 'cache' ? `本機快取 · ${date}` : `已從 Google Sheets 更新 · ${date}`;
  setStatus('laborStatus', sourceTag, 'ok');
  renderOverview();
  updateAllocationPct();
}

// 只記到年月：repo 與網頁皆公開，且試算只精確到月
const BIRTH = { year: 1993, month: 4 };
const MAX_TARGET_AGE = 70;

// 目前年齡（以月計），隨日期自動推進
function ageInMonths(now = new Date()) {
  return (now.getFullYear() - BIRTH.year) * 12 + (now.getMonth() + 1 - BIRTH.month);
}

function readInput(id, def) {
  const v = parseFloat(document.getElementById(id)?.value.replace(/,/g, ''));   // 輸入框含千分位
  return isNaN(v) ? def : v;
}

function getConfig() {
  return {
    ageMonths:     ageInMonths(),
    targetAge,
    targetMonths:  Math.max(targetAge * 12 - ageInMonths(), 0),   // 距目標退休年齡的月數
    targetReal:    targetRealTWD,      // canonical（TWD）
    stockMonthly:  stockMonthlyTWD,    // canonical（TWD）
    bondMonthly:   bondMonthlyTWD,     // canonical（TWD）
    inflation:     readInput('inputInflation',   PLAN_DEFAULT.inflation)   / 100,
    stockReturn:   readInput('inputStockReturn', PLAN_DEFAULT.stockReturn) / 100,
    bondReturn:    readInput('inputBondReturn',  PLAN_DEFAULT.bondReturn)  / 100,
  };
}

// ── 試算設定：預設值、記憶（只存在這個瀏覽器）、還原 ──
const PLAN_KEY     = 'retirePlan';
const PLAN_DEFAULT = { targetAge: 45, targetReal: 30000000, inflation: 3.2, stockReturn: 8, bondReturn: 4, stockMonthly: 40000, bondMonthly: 40000 };
const TARGET_MONTH = '2026-01';   // 預設的 3,000 萬是哪個月的購買力
const RATE_INPUTS  = { inflation: 'inputInflation', stockReturn: 'inputStockReturn', bondReturn: 'inputBondReturn' };

// ── 退休金額隨通膨調整 ──
// 設定的金額是「當月的購買力」，之後每個月換算成現在的錢：amount × (1 + 通膨)^(經過月數 ÷ 12)，取到整萬。
// 改金額 → 從這個月重新起算。改通膨 → 整段用新的通膨重算，同樣的設定一定得到同樣的金額。
let targetPlan = null;   // { amount, month }：使用者設定的金額與月份
const thisMonth   = () => localDate().slice(0, 7);
const validMonth  = v => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const monthsSince = ym => { const [y, m] = ym.split('-').map(Number), d = new Date(); return Math.max((d.getFullYear() - y) * 12 + d.getMonth() + 1 - m, 0); };
const inflationNow = () => readInput('inputInflation', PLAN_DEFAULT.inflation) / 100;
const targetToday = t => { const v = t.amount * Math.pow(1 + inflationNow(), monthsSince(t.month) / 12); return v === t.amount ? v : Math.round(v / 1e4) * 1e4 || v; };

function setTarget(amount) {
  if (!(amount > 0) || Math.abs(amount - targetRealTWD) < 1) return;   // 不是有效金額，或沒有真的改到，就不重新起算
  targetPlan    = { amount, month: thisMonth() };
  targetRealTWD = amount;
}
// ── 資產分桶：每個標的用股票或債券的年化 ──
// 這裡只是第一次看到時的預設；使用者點選後記在 bucketChoice，以使用者的選擇為準。
// @ 開頭是非個股的資產（券商現金、銀行現金、勞退）
const DEFAULT_BOND = new Set(['IB01.L', 'SGOV', '@cash', '@bank', '@labor']);
let bucketChoice   = {};
const defaultBucket = key => DEFAULT_BOND.has(key) ? 'bond' : 'stock';
const bucketOf      = key => bucketChoice[key] || defaultBucket(key);

// 目前所有資產（TWD），加總 = 目前總資產
function assetItems() {
  const held = stockTWD && stockViewData ? stockViewData : { openStocks: [], cash: null };
  return [
    ...held.openStocks.map(s => ({ key: s.ticker, label: s.ticker, twd: s.twdValue })),
    { key: '@cash',  label: '券商現金',   twd: held.cash ? held.cash.twdValue : 0 },
    { key: '@bank',  label: '銀行現金',   twd: bankCashTWD },
    { key: '@labor', label: '勞工退休金', twd: laborTWD },
  ].filter(a => a.twd);
}

function moveAsset(key) {
  const next = bucketOf(key) === 'stock' ? 'bond' : 'stock';
  if (next === defaultBucket(key)) delete bucketChoice[key];
  else bucketChoice[key] = next;
  chartView = 'full';   // 改了計畫就看整段，才看得到變化（以下各處相同）
  savePlan();
  renderOverview();
  document.querySelector(`.chip[data-key="${CSS.escape(key)}"]`)?.focus();
}

const minTargetAge   = () => Math.floor(ageInMonths() / 12) + 1;   // 最早明年
const validTargetAge = v => Number.isFinite(v) && v >= minTargetAge() && v <= MAX_TARGET_AGE;

function currentPlan() {
  return {
    targetAge, targetReal: targetPlan.amount, target: targetPlan, stockMonthly: stockMonthlyTWD, bondMonthly: bondMonthlyTWD,
    ...Object.fromEntries(Object.entries(RATE_INPUTS).map(([k, id]) => [k, readInput(id, PLAN_DEFAULT[k])])),
    buckets: bucketChoice,
  };
}

function applyPlan(plan) {
  const pick = (key, ok = Number.isFinite) => ok(plan?.[key]) ? plan[key] : PLAN_DEFAULT[key];
  const notNegative = v => Number.isFinite(v) && v >= 0;
  targetAge       = Math.max(pick('targetAge', validTargetAge), minTargetAge());
  stockMonthlyTWD = pick('stockMonthly', notNegative);
  bondMonthlyTWD  = pick('bondMonthly',  notNegative);
  Object.entries(RATE_INPUTS).forEach(([k, id]) => { document.getElementById(id).value = pick(k); });
  const positive  = v => Number.isFinite(v) && v > 0, saved = plan?.target;
  const amount    = pick('targetReal', positive);
  targetPlan      = positive(saved?.amount) && validMonth(saved.month)
    ? { amount: saved.amount, month: saved.month }
    : { amount, month: amount === PLAN_DEFAULT.targetReal ? TARGET_MONTH : '2027-01' };   // 沒有月份的舊設定：自己改過的金額都是 2027 年 1 月存的
  targetRealTWD   = targetToday(targetPlan);
  bucketChoice    = Object.fromEntries(Object.entries(plan?.buckets || {}).filter(([, v]) => v === 'stock' || v === 'bond'));
  syncForecastInputs();
  showResetPlan();
}

function showResetPlan() {
  const plan = currentPlan();
  document.getElementById('resetPlan').hidden = !Object.keys(bucketChoice).length
    && Object.keys(PLAN_DEFAULT).every(k => plan[k] === PLAN_DEFAULT[k])
    && targetPlan.month === TARGET_MONTH;
}

function savePlan() {
  try { localStorage.setItem(PLAN_KEY, JSON.stringify(currentPlan())); } catch { /* 無痕模式等情況：不記憶即可 */ }
  showResetPlan();
}

function loadPlan() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(PLAN_KEY)); } catch { /* 內容損壞：用預設值 */ }
  applyPlan(saved);
}

function resetPlan() {
  try { localStorage.removeItem(PLAN_KEY); } catch { /* 同上 */ }
  applyPlan(null);
  chartView = 'full';
  renderOverview();
}

// 套用「想在目標年齡退休」所需的每月投入
function applyNeededInvest(need) {
  stockMonthlyTWD = need.stock;
  bondMonthlyTWD  = need.bond;
  syncForecastInputs();
  chartView = 'full';
  savePlan();
  renderOverview();
}

// field 指定被編輯的欄位，只把那一欄從顯示幣別換回 TWD 存回 canonical（避免跨欄捨入漂移）。
// 不改寫輸入框（避免游標跳動）；通膨/報酬率無 field，直接重算。
function onConfigChange(field) {
  if (field === 'targetReal')    setTarget(fromDisplayNum(readInput('inputTargetReal', toDisplayNum(targetRealTWD))));
  if (field === 'inflation')   { targetRealTWD = targetToday(targetPlan); syncForecastInputs(); }   // 退休金額那格要跟著變
  if (field === 'stockMonthly')  stockMonthlyTWD  = Math.max(fromDisplayNum(readInput('inputStockMonthly', toDisplayNum(stockMonthlyTWD))), 0);
  if (field === 'bondMonthly')   bondMonthlyTWD   = Math.max(fromDisplayNum(readInput('inputBondMonthly',  toDisplayNum(bondMonthlyTWD))), 0);
  if (field === 'targetAge') {
    const v = Math.round(readInput('inputTargetAge', NaN));
    if (validTargetAge(v)) targetAge = v;   // 打到一半或超出範圍時先不套用，離開欄位會還原
  }
  syncRanges();
  chartView = 'full';
  savePlan();
  renderOverview();
}

// 離開輸入框：把每一格改寫成實際拿來計算的數值（清空或打錯時不會留下空白）
function tidyInputs() {
  Object.entries(RATE_INPUTS).forEach(([k, id]) => { document.getElementById(id).value = readInput(id, PLAN_DEFAULT[k]); });
  syncForecastInputs();
}

// 拉滑桿：金額滑桿的刻度固定為 TWD（canonical），比率直接寫回輸入框
function onRangeChange(field, raw) {
  const v = parseFloat(raw);
  const bar = document.getElementById('range' + field[0].toUpperCase() + field.slice(1));
  const barTop = bar.getBoundingClientRect().top;
  if (field === 'targetReal')    setTarget(v);
  if (field === 'stockMonthly')  stockMonthlyTWD  = v;
  if (field === 'bondMonthly')   bondMonthlyTWD   = v;
  if (field === 'targetAge')     targetAge        = v;
  if (RATE_INPUTS[field])        document.getElementById(RATE_INPUTS[field]).value = v;
  if (field === 'inflation')     targetRealTWD = targetToday(targetPlan);
  syncForecastInputs();
  chartView = 'full';
  savePlan();
  renderOverview();
  // 上面的文字換行或圖切換會改變高度，捲回差額，讓橫軸留在手指下
  window.scrollBy({ top: bar.getBoundingClientRect().top - barTop, behavior: 'instant' });
}

// 手機抓住圓點後只看手指的左右位置；起手偏直時，有些瀏覽器會整段不理
document.querySelectorAll('input[type=range]').forEach(bar => {
  const half = 10, grab = 24;   // 圓點半徑、離圓點多近算抓住
  let held = false;
  const place = e => { const r = bar.getBoundingClientRect(); return (e.clientX - r.left - half) / (r.width - half * 2); };
  bar.addEventListener('pointerdown', e => {
    const at = (bar.value - bar.min) / (bar.max - bar.min);
    held = e.pointerType === 'touch' && Math.abs(place(e) - at) * (bar.clientWidth - half * 2) <= grab;
  });
  bar.addEventListener('pointermove', e => {
    if (!held) return;
    const old = bar.value;
    bar.value = +bar.min + place(e) * (bar.max - bar.min);
    if (bar.value !== old) bar.dispatchEvent(new Event('input'));
  });
  ['pointerup', 'pointercancel'].forEach(type => bar.addEventListener(type, () => { held = false; }));
});

// 輸入框 → 滑桿位置（超出滑桿範圍時停在端點，不影響實際數值）
function syncRanges() {
  const C = getConfig();
  document.getElementById('rangeTargetAge').min       = minTargetAge();
  document.getElementById('rangeTargetAge').value     = C.targetAge;
  document.getElementById('rangeTargetReal').value    = C.targetReal;
  document.getElementById('rangeStockMonthly').value  = C.stockMonthly;
  document.getElementById('rangeBondMonthly').value   = C.bondMonthly;
  document.getElementById('rangeInflation').value     = C.inflation * 100;
  document.getElementById('rangeStockReturn').value   = C.stockReturn * 100;
  document.getElementById('rangeBondReturn').value    = C.bondReturn * 100;
}

const CURRENCY_NAMES = { NTD: '新台幣', USD: '美元', EUR: '歐元', JPY: '日圓', MYR: '馬來西亞令吉', CNY: '人民幣' };

let bankCashTWD        = 0;
let stockTWD           = 0;
let stockCostTWD       = 0;
let laborTWD           = 0;
let laborPutTWD        = 0;      // 勞退提繳本金（不含收益）
let historyRows        = [];     // 過去的資產紀錄（原幣）
let historyFailed      = false;
let bankState          = null;   // 保留來源資料供切幣別時重繪（不重打網路）
let laborState         = null;
let fxRates            = {};
let displayCurrency    = 'TWD';
let availableCurrencies = ['TWD'];

// 預測參數以原幣別為準（輸入框只負責顯示/編輯，切幣別時換算改寫）
let targetAge          = 45;        // 想在幾歲退休
let targetRealTWD      = 30000000;  // 退休目標（現在的購買力，TWD），由 targetPlan 換算
let stockMonthlyTWD    = 40000;     // 每月投入股票（TWD）
let bondMonthlyTWD     = 40000;     // 每月投入債券（TWD）
let loading            = true;      // 載入中不重算總覽，避免用不完整的總額顯示退休年齡
let principalUSD       = 0;         // 實際投入本金（USD，來自 Sheets PRINCIPAL 列）

const CURRENCY_SYMBOLS  = { TWD: 'NT$', USD: 'US$', EUR: '€', JPY: '¥', MYR: 'RM', CNY: 'CN¥' };
const CURRENCY_DECIMALS = { TWD: 0, USD: 2, EUR: 2, JPY: 0, MYR: 2, CNY: 2 };

function toDisplay(twdValue) {
  if (displayCurrency === 'TWD') return twdValue;
  const rate = fxRates[displayCurrency];
  if (!rate) return NaN;   // 無匯率時回 NaN，由 fmtD 顯示「匯率不可用」而非靜默當 1:1
  return twdValue / rate;
}

function fmtD(twdValue) {
  const val = toDisplay(twdValue);
  if (Number.isNaN(val)) return `${displayCurrency} 匯率不可用`;
  const sym = CURRENCY_SYMBOLS[displayCurrency] || displayCurrency;
  const dec = CURRENCY_DECIMALS[displayCurrency] ?? 2;
  return sym + ' ' + val.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

// 數值版換算（供輸入框用）：缺匯率時退回原 TWD 數字，不回 NaN（避免清空欄位）
function toDisplayNum(twd) {
  if (displayCurrency === 'TWD') return twd;
  const rate = fxRates[displayCurrency];
  return rate ? twd / rate : twd;
}
function fromDisplayNum(val) {
  if (displayCurrency === 'TWD') return val;
  const rate = fxRates[displayCurrency];
  return rate ? val * rate : val;
}

// 顯示幣別若失去匯率（如刷新時 FX 抓取失敗），退回 TWD。集中於此供多處呼叫。
function healDisplayCurrency() {
  if (displayCurrency !== 'TWD' && !fxRates[displayCurrency]) displayCurrency = 'TWD';
}

// 將預測參數（canonical）以顯示幣別寫入輸入框，並更新單位標籤。
// 只在切幣別/載入時呼叫，不在打字（onConfigChange）時呼叫，避免游標跳動。
function syncForecastInputs() {
  healDisplayCurrency();   // 確保不會用無匯率的幣別寫輸入框/標籤
  const dec = CURRENCY_DECIMALS[displayCurrency] ?? 2;
  const setVal = (id, twd) => { const el = document.getElementById(id); if (el) el.value = toDisplayNum(twd).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }); };
  setVal('inputTargetReal',    targetRealTWD);
  setVal('inputStockMonthly',  stockMonthlyTWD);
  setVal('inputBondMonthly',   bondMonthlyTWD);
  document.getElementById('inputTargetAge').value = targetAge;
  document.querySelectorAll('.cur-unit').forEach(el => el.textContent = displayCurrency);
  syncRanges();
}

function populateCurrencyDropdown() {
  const sel = document.getElementById('currencySelect');
  sel.innerHTML = availableCurrencies.map(c =>
    `<option value="${c}" ${c === displayCurrency ? 'selected' : ''}>${c}</option>`
  ).join('');
  sel.disabled = false;
}

// 重繪全頁（切幣別用）：總覽 + 投報 + 三個 accordion + 當前股票視圖。
// 股票用既有 stockViewData 重繪，不重打 Finnhub；bank 重跑時 FX 已快取。
function renderAll() {
  syncForecastInputs();
  renderOverview();
  renderInvestmentReturn();
  if (bankState)     renderBankAccordion(bankState.rows, bankState.dataSource, bankState.snapshotDate);
  if (laborState)    renderLaborAccordion(laborState.rows, laborState.source, laborState.date);
  if (stockViewData) renderStockView(currentStockView);
}

function onCurrencyChange() {
  displayCurrency = document.getElementById('currencySelect').value;
  renderAll();
}

// ── 格式化 ──
// 圖上標籤用的概數（精確金額一律用 fmtD）
function fmtShort(twd) {
  const val = toDisplay(twd);
  if (Number.isNaN(val)) return fmtD(twd);
  if (displayCurrency === 'TWD') {
    if (Math.abs(val) >= 1e8) return `${(val / 1e8).toFixed(2)} 億`;
    return `${(val / 1e4).toLocaleString('en-US', { maximumFractionDigits: Math.abs(val) < 1e6 ? 1 : 0 })} 萬`;
  }
  return (CURRENCY_SYMBOLS[displayCurrency] || displayCurrency) + ' ' + val.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });
}
// 月數 → 「1 年 4 個月」；age=true 時為「47 歲 1 個月」
function fmtMonths(months, age = false) {
  const y = Math.floor(months / 12), m = months % 12;
  return [y || age ? `${y} ${age ? '歲' : '年'}` : '', m ? `${m} 個月` : ''].filter(Boolean).join(' ');
}

const fmt       = n => 'NT$ ' + Math.round(n).toLocaleString('zh-TW');
const fmtUSD    = n => '$ ' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtShares = n => n.toLocaleString('en-US');

loadPlan();

// ── Accordion toggle ──
function toggleBank(header)  { header.closest('.bank-item').classList.toggle('open'); }
function toggleStock(header) { header.closest('.stock-item').classList.toggle('open'); }

// ── 退休試算（股票、債券兩桶各自成長）──
// 一律以實質（今日購買力）計算：月實質報酬 i = ((1+年化)/(1+通膨))^(1/12) − 1
// 每桶 m 個月後 = 現值·(1+i)^m + 每月投入·((1+i)^m − 1)/i；總資產 = 兩桶相加。
// 不再平衡：各桶依自己的報酬長大，占比會隨時間改變，所以不能把兩個年化直接平均。
const MAX_MONTHS = 600;   // 50 年內達不到視為無法達標

// put：到今天為止真正放進去的錢；沒給時以現有資產為起點。只影響「放進去／賺到」的拆分，不影響資產金額
function buildProjection(stock, bond, C, put = stock + bond) {
  const monthly = r => Math.pow((1 + r) / (1 + C.inflation), 1 / 12) - 1;
  const iS = monthly(C.stockReturn), iB = monthly(C.bondReturn);
  const growth  = (i, m) => Math.pow(1 + i, m);
  const annuity = (i, m) => Math.abs(i) < 1e-9 ? m : (growth(i, m) - 1) / i;   // 每月投 1 元，m 個月後的價值
  const stockAt = m => stock * growth(iS, m) + C.stockMonthly * annuity(iS, m);
  const bondAt  = m => bond  * growth(iB, m) + C.bondMonthly  * annuity(iB, m);
  const realAt  = m => stockAt(m) + bondAt(m);

  // 帳面（名目）＝ 實質 × 累積通膨。每月投入維持今日購買力，故名目投入逐月隨通膨增加
  const inflate = m => Math.pow(1 + C.inflation, m / 12);
  const q       = inflate(1);
  const paidAt  = m => put + (C.stockMonthly + C.bondMonthly) * (Math.abs(q - 1) < 1e-9 ? m : q * (Math.pow(q, m) - 1) / (q - 1));

  // 最早達標的月數；50 年內未達標回 Infinity
  const firstMonth = (f, target) => {
    for (let m = 0; m <= MAX_MONTHS; m++) if (f(m) >= target - 1e-6) return m;
    return Infinity;
  };
  const monthsTo     = target => firstMonth(realAt, target);      // 今日購買力，退休目標用
  const bookMonthsTo = target => firstMonth(nominalAt, target);   // 帳面金額，下一站用

  // 反推：m 個月內達標每月需投入多少，維持目前股債投入比例（都沒投入時各半）。
  // 各自進位到百元，顯示的金額就是套用的金額。
  const needed = (target, m) => {
    if (m <= 0) return null;
    const sum = C.stockMonthly + C.bondMonthly;
    const w   = sum > 0 ? C.stockMonthly / sum : 0.5;
    const gap = target - stock * growth(iS, m) - bond * growth(iB, m);
    const pmt = Math.max(gap / (w * annuity(iS, m) + (1 - w) * annuity(iB, m)), 0);
    const up  = v => Math.max(Math.ceil(v / 100 - 1e-9), 0) * 100;   // max 也把 -0 變成 0
    return { stock: up(pmt * w), bond: up(pmt * (1 - w)) };
  };
  const nominalAt = m => realAt(m) * inflate(m);

  // 黃金交叉（定義同 compound interest calculator）：最近 12 個月賺到的 ≥ 同期投入的，都用帳面金額。
  // 沒有每月投入就沒有交叉；50 年內沒發生回 Infinity
  const crossed = m => {
    if (m < 12) return false;
    const put = paidAt(m) - paidAt(m - 12);
    return put > 0 && nominalAt(m) - nominalAt(m - 12) - put >= put;
  };
  const crossAt = () => {
    for (let m = 12; m <= MAX_MONTHS; m++) if (crossed(m)) return m;
    return Infinity;
  };
  return { stockAt, bondAt, realAt, paidAt, inflate, nominalAt, monthsTo, bookMonthsTo, needed, crossed, crossAt };
}

// 4% 法則：每年提領資產的 4%，換算成每月可領
const ruleIncome = twd => twd * 0.04 / 12;

// ── 總覽 ──
function renderOverview() {
  if (loading) return;
  healDisplayCurrency();   // 後備：避免整頁卡在「匯率不可用」
  const C     = getConfig();
  const total = bankCashTWD + stockTWD + laborTWD;
  // 退休當年的名目目標（僅供顯示），與進度/年齡試算的實質計算分開
  const inflatedTarget = C.targetReal * Math.pow(1 + C.inflation, C.targetMonths / 12);
  const items = assetItems();
  const sumOf = bucket => items.filter(a => bucketOf(a.key) === bucket).reduce((t, a) => t + a.twd, 0);
  const put   = principalUSD ? principalUSD * (fxRates['USD'] || 0) + bankCashTWD + laborPutTWD : total;   // 沒有本金資料就分不出獲利，全部算放進去的
  const P     = buildProjection(sumOf('stock'), sumOf('bond'), C, put);

  // 進度與退休年齡皆以「實質（今日購買力）」為準，量同一個目標 targetReal（消除進度條與退休年齡的 frame 矛盾）
  const progress  = C.targetReal > 0 ? Math.min(total / C.targetReal * 100, 100) : 0;
  const estMonths = P.monthsTo(C.targetReal);
  const reachable = Number.isFinite(estMonths);

  document.getElementById('totalAssets').textContent    = total ? fmtD(total) : '—';
  document.getElementById('progressPct').textContent    = total ? progress.toFixed(1) + '%' : '—';
  document.getElementById('goalGap').textContent        = !total ? '' : total < C.targetReal ? `還差 ${fmtD(C.targetReal - total)}` : '已經達標';
  document.getElementById('inflatedTarget').textContent = fmtD(inflatedTarget);
  document.getElementById('noteTargetAge').textContent  = C.targetAge;
  const note = document.getElementById('targetNote'), [setYear, setMonth] = targetPlan.month.split('-').map(Number);
  note.hidden      = targetRealTWD === targetPlan.amount;
  note.textContent = `原本是 ${setYear} 年 ${setMonth} 月設定的 ${fmtShort(targetPlan.amount)}，已隨通膨調整`;
  document.getElementById('ruleMonthly').textContent    = fmtD(ruleIncome(C.targetReal));

  // 有來源抓取失敗時總額不完整，不用它推估退休年齡
  const failed = Object.keys(FEED_NAMES).filter(id => feedStatus[id]?.type === 'err').map(id => FEED_NAMES[id]);
  renderHeadline(total, C, estMonths, reachable, failed);
  renderNeeded(failed.length ? 0 : total, C, P, estMonths);
  const past = pastPoints();
  renderProgress(failed.length ? 0 : total, P, past);
  renderHill(failed.length ? 0 : total, C, P, past, estMonths, reachable);
  renderBuckets(items, total);
  renderComposition(total, C.targetReal);
}

// 結論句：幾歲能退休、比目標早或晚多少
function renderHeadline(total, C, estMonths, reachable, failed) {
  const set = (title, sub, cls = '') => {
    // 窄螢幕優先在逗號後換行，不把「48 歲」拆成兩行
    const phrases = str => str.split(/(?<=，)/).map(part => `<span>${part}</span>`).join('');
    document.getElementById('headline').innerHTML    = phrases(title);
    document.getElementById('headlineSub').innerHTML = phrases(sub);
    document.getElementById('headlineSub').className   = 'headline-sub ' + cls;
  };
  if (!total)          { set('目前讀不到資產資料', '請按右上角重新整理再試一次。'); return; }
  if (failed.length)   { set(`${failed.join('、')}資料沒抓到，先不估退休年齡`, '下面的總額不完整，請按右上角重新整理再試一次。', 'red'); return; }
  if (!reachable)      { set('照現在的步調，50 年內還到不了目標', '試著調高每月投入，或調整退休目標。', 'red'); return; }
  if (estMonths === 0) { set('你的資產已經達到退休目標', `目標 ${fmtD(C.targetReal)}，現在就可以退休。`, 'green'); return; }

  const now  = new Date();
  const when = new Date(now.getFullYear(), now.getMonth() + estMonths, 1);
  const diff = estMonths - C.targetMonths;   // 正 = 比目標晚
  // 綠：準時/提早(≤目標)；黃：晚 ≤5 年；紅：晚 >5 年(仍可達但警示)
  const cls  = diff <= 0 ? 'green' : diff <= 60 ? 'yellow' : 'red';
  const vs   = diff === 0 ? `剛好趕上 ${C.targetAge} 歲的目標`
             : `比 ${C.targetAge} 歲的目標${diff > 0 ? '晚' : '早'} ${fmtMonths(Math.abs(diff))}`;
  set(`照現在的步調，${fmtMonths(C.ageMonths + estMonths, true)}可以退休`,
      `大約在 ${when.getFullYear()} 年 ${when.getMonth() + 1} 月，${vs}。`, cls);
}

// 結論的下一步：想在目標年齡退休，每月要投多少
function renderNeeded(total, C, P, estMonths) {
  const el   = document.getElementById('headlineTip');
  const need = total && estMonths > 0 ? P.needed(C.targetReal, C.targetMonths) : null;
  el.textContent = '';
  if (need === null) return;

  const sum    = need.stock + need.bond;
  const diff   = sum - C.stockMonthly - C.bondMonthly;
  const amount = (twd, tag = 'span') => { const el = document.createElement(tag); el.textContent = fmtD(twd); return el; };
  const split  = need.stock && need.bond ? ['（股票 ', amount(need.stock), '、債券 ', amount(need.bond), '）'] : [];
  if (estMonths > C.targetMonths) {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'text-btn'; btn.textContent = '套用';
    btn.onclick = () => applyNeededInvest(need);
    el.append(`想在 ${C.targetAge} 歲退休，每月要投 `, amount(sum, 'b'), ...split, '，比現在多 ', amount(diff), '。', btn);
  } else if (sum === 0) {
    el.append(`就算不再投入，${C.targetAge} 歲也能達標。`);
  } else if (diff < 0) {
    el.append(`只想趕上 ${C.targetAge} 歲的話，每月投 `, amount(sum, 'b'), ' 就夠，比現在少 ', amount(-diff), '。');
  }
}

// 兩桶的金額、占比與標的；點標的換桶
function renderBuckets(items, total) {
  ['stock', 'bond'].forEach(bucket => {
    const mine = items.filter(a => bucketOf(a.key) === bucket).sort((a, b) => b.twd - a.twd);
    const sum  = mine.reduce((t, a) => t + a.twd, 0);
    document.getElementById(bucket + 'BucketSum').textContent = total ? `${fmtD(sum)}，占 ${(sum / total * 100).toFixed(1)}%` : '—';
    const box = document.getElementById(bucket + 'Chips');
    box.textContent = '';
    mine.forEach(a => {
      const chip = document.createElement('button');
      const amt  = document.createElement('span');
      amt.textContent = fmtShort(a.twd) + ' ⇄';
      chip.type = 'button'; chip.className = 'chip'; chip.dataset.key = a.key;
      chip.title = `改用${bucket === 'stock' ? '債券' : '股票'}的年化計算`;
      chip.setAttribute('aria-label', `${a.label}，${chip.title}`);
      chip.append(a.label, amt);
      chip.onclick = () => moveAsset(a.key);
      box.append(chip);
    });
    if (!mine.length) { const t = document.createElement('span'); t.className = 'chips-empty'; t.textContent = '目前沒有標的'; box.append(t); }
  });
}

// ── 過去的紀錄 ──
const DAYS_PER_MONTH = 365.25 / 12;
const RECENT_MONTHS  = 24;   // 「最近」最多往回看兩年

// 每筆紀錄換成 TWD，m = 距今幾個月（負數）。
// 過去和現在都用今天的匯率，兩者的差才會剛好是「放進去」加「賺到」，不會混進匯率漲跌。
function pastPoints() {
  if (!principalUSD) return [];   // 現在沒有本金資料，無法和過去比較
  const toTWD  = amounts => Object.entries(amounts).reduce((sum, [cur, v]) => sum + (v ? v * (cur === 'TWD' ? 1 : fxRates[cur]) : 0), 0);
  const points = historyRows.map(p => ({ date: p.date, m: (Date.parse(p.date) - Date.parse(localDate())) / 864e5 / DAYS_PER_MONTH, total: toTWD(p.total), put: toTWD(p.put) }));
  return points.every(p => p.total > 0 && Number.isFinite(p.put)) ? points : [];   // 缺匯率時整段不畫，不畫錯的
}

// 下一個整數關卡：台幣每 100 萬，其他幣別取最接近 100 萬台幣的 1、2、5 整數
function nextStop(total) {
  const unit = toDisplayNum(1e6), size = 10 ** Math.floor(Math.log10(unit));
  const step = [1, 2, 5, 10].map(k => k * size).reduce((a, b) => Math.abs(Math.log(b / unit)) < Math.abs(Math.log(a / unit)) ? b : a);
  return fromDisplayNum((Math.floor(toDisplayNum(total) / step + 1e-9) + 1) * step);
}

const monthLabel = m => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + m); return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`; };
// 先進位到顯示位數再相減，畫面上拆開的項目才會剛好等於總數
const snapTWD = twd => { const unit = 10 ** (CURRENCY_DECIMALS[displayCurrency] ?? 2); return fromDisplayNum(Math.round(toDisplayNum(twd) * unit) / unit); };

// 進展：這段時間多了多少、其中放進去和賺到各多少，以及下一站
function renderProgress(total, P, past) {
  const title = document.getElementById('progressTitle'), sub = document.getElementById('progressSub');
  title.textContent = sub.textContent = '';
  if (!total) return;

  const first = past.find(p => p.m >= -RECENT_MONTHS);
  if (first) {
    const grew   = snapTWD(total) - snapTWD(first.total);
    const put    = snapTWD(P.paidAt(0)) - snapTWD(first.put);
    const earned = grew - put;
    const zero   = v => Math.abs(toDisplayNum(v)) < 0.005;
    const span   = Math.round(-first.m);
    if (!zero(grew) || !zero(put)) {
      title.textContent = (span ? fmtMonths(span) : '最近') + (zero(grew) ? '沒有增減' : `${grew > 0 ? '多了' : '少了'} ${fmtD(Math.abs(grew))}`);
      const gain = document.createElement('b');
      gain.className   = earned < 0 ? 'red' : 'green';
      gain.textContent = `${earned < 0 ? '投資減少' : '賺到'} ${fmtD(Math.abs(earned))}`;
      sub.append(`${put < 0 ? '領出' : '放進去'} ${fmtD(Math.abs(put))}，`, gain, '。');
    }
  }
  const stop = nextStop(total), m = P.bookMonthsTo(stop), next = document.createElement('span');
  next.textContent = `下一站 ${fmtShort(stop)}` + (m === Infinity ? '。' : `，照現在的步調大約 ${monthLabel(m)}到。`);
  sub.append(next);
}

// ── 成長路徑圖 ──
// 左邊實色 = 過去的實際紀錄；右邊淡色虛線 = 照下面的設定推估。「現在」是 m = 0，過去的 m 是負數。
// 色塊 = 帳面金額（靛：放進去的，綠：賺到的）；琥珀虛線 = 實際購買力；青虛線 = 退休目標（今日購買力）。
// 達標以琥珀虛線碰到目標線為準，與 monthsTo 同一條公式。
let drawHill  = null;
let chartView = 'recent';   // recent：過去到未來一年；full：過去到退休。最近兩年沒有紀錄時一律 full

function setChartView(view) { chartView = view; renderOverview(); }

function renderHill(total, C, P, past, estMonths, reachable) {
  const svg = document.getElementById('hill');
  const tip = document.getElementById('hillTip');
  hideHillTip();
  const latest = past.filter(p => p.m >= -RECENT_MONTHS);
  const recent = total > 0 && latest.length > 0 && chartView === 'recent';
  svg.style.display = total ? '' : 'none';
  document.getElementById('planBand').classList.toggle('recent', recent);
  document.getElementById('chartTabs').hidden = !total || !latest.length;
  document.querySelectorAll('#chartTabs .view-tab').forEach(btn => {
    const on = (btn.dataset.view === 'recent') === recent;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on);
  });
  const crossNote = document.getElementById('crossNote'), hillNote = document.getElementById('hillNote');
  crossNote.textContent = hillNote.textContent = '';
  if (!total) { svg.innerHTML = ''; drawHill = null; return; }

  // 過去的點，最後接上現在
  const points = [...(recent ? latest : past), { m: 0, total, put: P.paidAt(0) }];
  const start  = points[0].m;
  const end    = recent ? 12 : Math.ceil(Math.max(reachable ? estMonths : C.targetMonths + 120, C.targetMonths, 24) * 1.1);
  const pastAt = (m, key) => {
    const k = Math.max(points.findIndex(p => p.m >= m), 1), a = points[k - 1], b = points[k];
    return b ? a[key] + (b[key] - a[key]) * (m - a.m) / (b.m - a.m) : a[key];
  };
  const book = m => m < 0 ? pastAt(m, 'total') : P.nominalAt(m);
  const real = m => m < 0 ? book(m) : P.realAt(m);
  const paid = m => Math.min(m < 0 ? pastAt(m, 'put') : P.paidAt(m), book(m));   // 虧損時，色塊不超過帳面金額
  const stop = nextStop(total), stopAt = P.bookMonthsTo(stop);
  const yMax = Math.max(recent ? (stopAt <= end ? stop : 0) : C.targetReal, P.nominalAt(end), P.realAt(end), ...points.map(p => p.total)) * (recent ? 1.03 : 1.06);

  hillNote.textContent = (past.length ? '實色是過去的實際紀錄，淡色虛線是照下面的設定推估。' : historyFailed ? '過去的紀錄這次沒抓到，先從今天開始畫。淡色虛線是照下面的設定推估。' : '淡色虛線是照下面的設定推估。')
    + (recent ? '過去的金額也用今天的匯率換算，所以看到的是資產本身的變化，不是匯率漲跌。'
              : '色塊是帳戶上會看到的金額，橘色虛線是扣掉通膨、換算成今天的購買力，橘線碰到目標才算達標。');
  const cross    = P.crossAt();
  const crossAge = fmtMonths(C.ageMonths + cross, true);
  crossNote.textContent = C.stockMonthly + C.bondMonthly <= 0 ? '沒有每月投入，所以不標黃金交叉。'
    : cross === Infinity ? '黃金交叉是一年賺到的錢首次超過一年投入的錢，照現在的設定 50 年內不會發生。'
    : `★ 黃金交叉在 ${crossAge}（${monthLabel(cross)}）：最近一年賺到的錢，首次超過同一年投入的錢。` + (cross > end ? '時間較晚，不在圖的範圍內。' : '');

  drawHill = () => {
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W) return;
    hideHillTip();
    const base = H - 28, top = recent ? 46 : 30;
    const x = m => (m - start) / (end - start) * W;
    const y = v => base - Math.max(v, 0) / yMax * (base - top);
    const nowX   = x(0);
    const future = Array.from({ length: 81 }, (_, k) => k / 80 * end);
    const before = points.map(p => p.m);
    const line = (f, ms) => ms.map(m => `${x(m).toFixed(1)},${y(f(m)).toFixed(1)}`).join(' L');
    const area = (f, ms) => `M${x(ms[0]).toFixed(1)},${base} L${line(f, ms)} L${x(ms.at(-1)).toFixed(1)},${base} Z`;
    const text = (tx, ty, str, cls = '', anchor = 'start') => `<text x="${tx}" y="${ty}" class="${cls}" text-anchor="${anchor}">${str}</text>`;
    const dot  = (m, f, color, r = 4.5) => `<circle cx="${x(m)}" cy="${y(f(m))}" r="${r}" fill="var(--${color})" stroke="var(--hero)" stroke-width="2"/>`;
    const ring = (cx, cy, r, w) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="var(--ink)" stroke="var(--goal)" stroke-width="${w}"/>`;
    const atX  = (f, px) => y(f(start + Math.min(Math.max(px / W, 0), 1) * (end - start)));   // 供標籤避開曲線

    let ticks = '', marks = '';
    if (recent) {
      // 月份刻度：每月 1 日的位置，取不擠的最小間隔
      const now  = new Date(), today = Date.parse(localDate());
      const step = [1, 2, 3, 6].find(n => n * W / (end - start) >= 62) || 12;
      for (let k = Math.floor(start) - 1; k <= end + 1; k++) {
        const first = new Date(Date.UTC(now.getFullYear(), now.getMonth() + k, 1)), mo = first.getUTCMonth();
        const tx    = x((first - today) / 864e5 / DAYS_PER_MONTH);
        if (mo % step === 0 && tx > 26 && tx < W - 26) ticks += text(tx, H - 6, `${first.getUTCFullYear()}/${mo + 1}`, 'axis', 'middle');
      }
      // 起點：和「現在」擠在一起時改放進色塊裡
      const [yy, mm] = points[0].date.split('-');
      const roomy  = nowX > 230;
      const firstY = roomy ? Math.min(y(book(start)), atX(book, 150)) - 12 : y(paid(start)) + 22;
      marks += `<line x1="${nowX}" x2="${nowX}" y1="${y(total)}" y2="${base}" stroke="var(--ink)" stroke-opacity="0.45"/>`
        + text(nowX, Math.min(y(total), atX(book, nowX - 48), atX(book, nowX + 48)) - 14, `現在 ${fmtShort(total)}`, 'strong halo', 'middle')
        + text(roomy ? 0 : 4, firstY, `${roomy ? `${yy} 年 ${+mm} 月` : `${yy}/${+mm}`} ${fmtShort(points[0].total)}`, 'strong');
      if (stopAt <= end) {
        const sx = x(stopAt), label = `下一站 ${fmtShort(stop)}` + (W >= 560 ? `，約 ${monthLabel(stopAt)}` : ''), w = W >= 560 ? 235 : 118;
        const left = Math.min(Math.max(sx - w / 2, nowX + 58), W - w);
        marks += `<line x1="${nowX}" x2="${W}" y1="${y(stop)}" y2="${y(stop)}" stroke="var(--goal)" stroke-width="2" stroke-dasharray="3 6"/>`
          + ring(sx, y(stop), 7, 4) + text(left + w / 2, Math.min(y(stop), atX(book, left + w)) - 16, label, 'strong', 'middle');
      }
    } else {
      // 年齡刻度：取不擠的最小年距
      const perYear = W / (end - start) * 12;
      const step = [1, 2, 3, 5, 10].find(n => n * perYear >= 58) || 20;
      for (let age = Math.ceil((C.ageMonths + start) / 12); (age * 12 - C.ageMonths) <= end; age++) {
        const tx = x(age * 12 - C.ageMonths);
        if (age % step === 0 && tx > 20 && tx < W - 24) ticks += text(tx, H - 6, `${age} 歲`, 'axis', 'middle');
      }

      const goalY = y(C.targetReal);
      const goalW = W >= 560 ? 215 : 95;                                        // 目標文字大約的寬度
      const belowY = Math.max(goalY + 20, y(total) + 21);
      const goalBelow = atX(book, goalW) < goalY - 1 && belowY + 4 < base;      // 曲線會穿過目標文字時，改放到線下
      marks += `<line x1="0" x2="${W}" y1="${goalY}" y2="${goalY}" stroke="var(--goal)" stroke-width="2" stroke-dasharray="3 6"/>`
        + text(0, goalBelow ? belowY : goalY - 10, `目標 ${fmtShort(C.targetReal)}` + (W >= 560 ? `，每月可領 ${fmtShort(ruleIncome(C.targetReal))}` : ''));

      if (cross <= end) {
        const cx = x(cross), left = cx > W - 185 && cx > 180;   // 右邊放不下、左邊放得下才換邊
        marks += `<line x1="${cx}" x2="${cx}" y1="4" y2="${base}" stroke="var(--chart-top)" stroke-width="1.5" stroke-dasharray="3 4"/>`
          + dot(cross, book, 'chart-top') + text(cx + (left ? -8 : 8), 15, `${W < 320 ? '' : '★ '}${crossAge}黃金交叉`, 'cross', left ? 'end' : 'start');
      }
      if (C.targetMonths > 0) {
        const m = C.targetMonths, tx = x(m), flip = tx < 190, side = flip ? 1 : -1;
        // 帳面標籤放在曲線上方、購買力放在兩條線下方，並避開目標線
        const far = tx + side * 165;
        let bookY = Math.min(y(book(m)), atX(book, far)) - 13;
        let realY = Math.max(y(real(m)), y(paid(m)), atX(real, far), atX(paid, far)) + 22;
        if (Math.abs(bookY - 5 - goalY) < 18) bookY = goalY - 28;
        if (Math.abs(realY - 5 - goalY) < 18) realY = goalY + 28;
        realY = Math.min(realY, base - 8);
        marks += `<line x1="${tx}" x2="${tx}" y1="${y(book(m))}" y2="${base}" stroke="var(--ink)" stroke-opacity="0.4"/>`
          + dot(m, book, 'chart-top') + dot(m, real, 'chart-real')
          + text(tx + side * 10, bookY, `${C.targetAge} 歲帳面 ${fmtShort(P.nominalAt(m))}`, 'strong halo', flip ? 'start' : 'end')
          + text(tx + side * 10, realY, `購買力 ${fmtShort(P.realAt(m))}`, 'strong', flip ? 'start' : 'end');
      }
      if (reachable && estMonths > 0) {
        const ex = x(estMonths);
        const right = Math.min(Math.max(ex + 58, (goalBelow ? 95 : goalW) + 120), W);   // 太靠左時讓開左側文字
        const edge  = atX(book, right);
        const estY  = edge > goalY - 42 && edge < goalY - 6 ? edge - 12 : goalY - 18;    // 曲線會穿過文字時往上移
        const dotX  = x(C.targetMonths);                                                 // 目標年齡的圓點落在文字左端時，改用短標籤讓開
        const short = C.targetMonths > 0 && dotX > right - 124 && dotX < right - 88 && Math.abs(y(book(C.targetMonths)) - estY + 5) < 18;
        marks += ring(ex, goalY, 8, 4) + text(right, estY, fmtMonths(C.ageMonths + estMonths, true) + (short ? '' : '達標'), 'strong', 'end');
      }
      let nowY = Math.min(y(total), atX(book, nowX), atX(book, nowX + 105)) - 14;
      if (nowY > goalY - 30 && nowY < goalY + 16) nowY = goalY - 30;   // 靠近目標線時移到目標文字上方
      if (past.length) marks += `<line x1="${nowX}" x2="${nowX}" y1="${y(total)}" y2="${base}" stroke="var(--ink)" stroke-opacity="0.45"/>`;
      marks += text(nowX, nowY, `現在 ${fmtShort(total)}`, 'strong');
    }
    marks += `<circle cx="${Math.max(nowX, 5)}" cy="${y(total)}" r="5" fill="var(--ink)"/>`;

    const fade = (id, c) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="${top}" x2="0" y2="${base}"><stop offset="0" stop-color="var(--${c})"/><stop offset="1" stop-color="var(--${c}-end)"/></linearGradient>`;
    const fill  = ms => `<path d="${area(book, ms)}" fill="url(#hillBack)"/><path d="${area(paid, ms)}" fill="url(#hillFront)"/>`;
    const curve = (f, ms, color, extra = '') => `<path d="M${line(f, ms)}" fill="none" stroke="var(--${color})" stroke-width="2.5" stroke-linejoin="round" ${extra}/>`;
    const guess = 'stroke-dasharray="1 5.5" stroke-linecap="round"';
    svg.innerHTML = `<defs>${fade('hillBack', 'hill-back')}${fade('hillFront', 'hill-front')}</defs>`
      + `<g opacity="0.45">${fill(future)}</g>` + (past.length ? fill(before) + curve(paid, before, 'chart-paid') + curve(book, before, 'chart-top') : '')
      + curve(paid, future, 'chart-paid', guess) + curve(book, future, 'chart-top', guess) + (recent ? '' : curve(real, future, 'chart-real', 'stroke-dasharray="7 5"'))
      + ticks + marks + '<g id="hillCursor"></g>';

    // 量出標籤實際大小：超出圖就推回來，撞在一起就上下錯開（排前面的不動）
    const placed = [];
    svg.querySelectorAll('text:not(.axis)').forEach(el => {
      const b  = el.getBBox(), dx = Math.max(-b.x, 0) + Math.min(W - b.x - b.width, 0), bx = b.x + dx;
      const ok = dy => b.y + dy > -4 && b.y + dy + b.height < base
        && placed.every(p => bx > p.x + p.w || p.x > bx + b.width || b.y + dy + b.height < p.y + 4 || p.y + p.h < b.y + dy + 4);
      const dy = [0, -18, 18, -36, 36, -54, 54].find(ok) ?? 0;
      if (dx || dy) { el.setAttribute('transform', `translate(${dx} ${dy})`); el.classList.add('halo'); }
      placed.push({ x: bx, y: b.y + dy, w: b.width, h: b.height });
    });

    // 滑過提示：未來每月一格；過去停在有紀錄的日子，只列實際紀錄過的金額
    const row   = (name, value, mark = '') => `<div class="tip-row"><span><i ${mark}></i>${name}</span><b>${value}</b></div>`;
    const swatch   = color => `style="background:var(--${color})"`;
    const lineMark = (color, cls = '') => `class="stroke ${cls}" style="border-color:var(--${color})"`;
    const showAt = e => {
      const box  = svg.getBoundingClientRect();
      const at   = start + Math.min(Math.max((e.clientX - box.left) / W, 0), 1) * (end - start);
      const rec  = at < 0 ? points.reduce((a, b) => Math.abs(b.m - at) <= Math.abs(a.m - at) ? b : a) : null;
      const m    = rec ? rec.m : Math.round(at);
      const cx   = x(m), all = snapTWD(rec ? rec.total : P.nominalAt(m)), put = snapTWD(rec ? rec.put : P.paidAt(m)), stock = snapTWD(P.stockAt(m) * P.inflate(m));
      document.getElementById('hillCursor').innerHTML =
        `<line x1="${cx}" x2="${cx}" y1="${top - 20}" y2="${base}" stroke="var(--ink-3)" stroke-width="1.2" stroke-dasharray="3 3"/>`
        + dot(m, paid, 'chart-paid') + (m < 0 || recent ? '' : dot(m, real, 'chart-real')) + dot(m, book, 'chart-top', 5);
      const [yy, mm, dd] = m < 0 ? rec.date.split('-').map(Number) : [];
      tip.innerHTML = (m < 0 ? `<div class="tip-title">${yy} 年 ${mm} 月 ${dd} 日<span>實際紀錄</span></div>`
          : `<div class="tip-title">${fmtMonths(C.ageMonths + m, true)}${P.crossed(m) ? '<em>黃金交叉</em>' : ''}<span>${m ? `${monthLabel(m)}推估` : '現在'}</span></div>`)
        + `<div class="tip-group">` + row('帳面總資產', fmtD(all), lineMark('chart-top')) + row('放進去的', fmtD(put), swatch('c-principal'))
        + row('賺到的', `${fmtD(all - put)} (${(all > 0 ? (all - put) / all * 100 : 0).toFixed(1)}%)`, swatch('c-gain')) + `</div>`
        + (m < 0 ? '' : `<div class="tip-group">` + row('股票', fmtD(stock)) + row('債券與現金', fmtD(all - stock)) + `</div>`
        + `<div class="tip-group">` + row('實際購買力', fmtD(P.realAt(m)), lineMark('chart-real', 'dashed')) + row('4% 法則每月可領', fmtD(ruleIncome(P.realAt(m)))) + `</div>`);
      tip.classList.add('visible');
      const px = e.clientX - box.left, w = tip.offsetWidth, h = tip.offsetHeight;
      let left = px + 16 + w <= W ? px + 16 : Math.max(px - 16 - w, 0);
      let tipY = Math.max(Math.min(e.clientY - box.top - h * 0.35, H - h), 0);
      if (matchMedia('(max-width: 768px)').matches) {
        left = 0;
        tipY = box.top >= h + 12 ? -h - 8                              // 圖上方放得下
             : innerHeight - box.bottom >= h + 12 ? H + 8              // 改放圖下方
             : 4 - box.top;                                            // 都放不下：貼齊螢幕頂端
      }
      tipY = Math.max(Math.min(tipY, innerHeight - 4 - h - box.top), 4 - box.top);   // 放開就消失，無法捲去看，所以整張都要在螢幕內
      tip.style.left = left + 'px';
      tip.style.top  = tipY + 'px';
    };
    svg.onpointermove  = svg.onpointerdown = showAt;
    svg.onpointerleave = svg.onpointercancel = hideHillTip;
    svg.onpointerup    = e => { if (e.pointerType !== 'mouse') hideHillTip(); };   // 手指放開就消失
    svg.setAttribute('aria-label', (past.length ? `資產走勢：${points[0].date} 是 ${fmtD(points[0].total)}，` : '資產走勢：') + `現在 ${fmtD(total)}，` + (recent
      ? `推估一年後帳面約 ${fmtShort(P.nominalAt(end))}`
      : `${C.targetAge} 歲時帳面約 ${fmtShort(P.nominalAt(C.targetMonths))}，實際購買力約 ${fmtShort(P.realAt(C.targetMonths))}，${cross <= end ? `${crossAge}黃金交叉，` : ''}`
        + (reachable ? `${fmtMonths(C.ageMonths + estMonths, true)}達到目標 ${fmtD(C.targetReal)}` : `50 年內未達目標 ${fmtD(C.targetReal)}`)));
  };
  drawHill();
}
function hideHillTip() {
  document.getElementById('hillTip').classList.remove('visible');
  const cursor = document.getElementById('hillCursor');
  if (cursor) cursor.innerHTML = '';
}
const hillResize = new ResizeObserver(() => drawHill && !loading && drawHill());
hillResize.observe(document.getElementById('hill'));

// 資產組成條：投入本金 + 投資收益 + 銀行現金 + 勞退 = 總資產，整條長度 = 退休目標。
// 只拆既有總額，不另外計算。
function renderComposition(total, target) {
  const principalTWD = principalUSD * (fxRates['USD'] || 0);
  const gainTWD      = stockTWD - principalTWD;
  // 虧損或沒有本金資料時無法拆成兩段，改以股票現值畫成一段
  const canSplit     = principalTWD > 0 && gainTWD >= 0;
  const parts = [
    { key: 'principal', name: canSplit ? '股票投入本金' : '股票 / ETF 現值', value: canSplit ? principalTWD : stockTWD },
    { key: 'gain',      name: '投資收益',   value: canSplit ? gainTWD : 0 },
    { key: 'cash',      name: '銀行現金',   value: bankCashTWD },
    { key: 'labor',     name: '勞工退休金', value: laborTWD },
  ].filter(p => p.value > 0);
  const describe = p => `${p.name} ${fmtD(p.value)}（占總資產 ${(p.value / total * 100).toFixed(1)}%）`;

  const bar  = document.getElementById('compBar');
  const note = document.getElementById('compNote');
  const hint = total ? '整條是退休目標，有顏色的是已經有的。滑過色塊可以看金額。' : '';
  bar.setAttribute('aria-label', '總資產組成：' + parts.map(describe).join('、'));
  bar.innerHTML = parts.map((p, k) => `<div class="comp-seg comp-${p.key}" data-k="${k}" style="flex:${p.value} 1 0"></div>`).join('')
    + (total && target > total ? `<div class="comp-rest" style="flex:${target - total} 1 0"></div>` : '');
  note.textContent = hint;
  bar.onpointerover  = e => { note.textContent = e.target.dataset.k ? describe(parts[e.target.dataset.k]) : hint; };
  bar.onpointerleave = () => { note.textContent = hint; };
}

function renderInvestmentReturn() {
  if (!stockCostTWD) {   // 股票尚未載入或抓取失敗：清空，不留上一次的數字
    ['investedPrincipal', 'totalReturn', 'actualPrincipalTWD', 'calcPrincipalTWD', 'interestIncome', 'capitalGain']
      .forEach(id => { document.getElementById(id).textContent = '—'; });
    document.getElementById('totalReturn').className      = '';
    document.getElementById('totalReturnSub').textContent = '';
    return;
  }

  const usdToTWD        = fxRates['USD'] || 0;
  const actualUSD       = principalUSD;   // canonical（USD）
  const actualTWD       = actualUSD * usdToTWD;
  const calcTWD         = stockCostTWD;
  const interestTWD     = calcTWD - actualTWD;
  const capitalGainTWD  = stockTWD - calcTWD;
  const totalReturnTWD  = stockTWD - actualTWD;
  const totalReturnPct  = actualTWD !== 0 ? (totalReturnTWD / Math.abs(actualTWD) * 100) : 0;

  const colorSign = v => [v >= 0 ? 'green' : 'red', v >= 0 ? '+' : ''];

  const [icColor, icSign] = colorSign(interestTWD);
  const [cgColor, cgSign] = colorSign(capitalGainTWD);
  const [trColor, trSign] = colorSign(totalReturnTWD);

  // 總覽卡片
  document.getElementById('investedPrincipal').textContent    = actualTWD ? fmtD(actualTWD) : '—';
  document.getElementById('totalReturn').textContent          = `${trSign}${fmtD(totalReturnTWD)}`;
  document.getElementById('totalReturn').className            = trColor;
  document.getElementById('totalReturnSub').textContent       = `（${trSign}${totalReturnPct.toFixed(2)}%）`;

  // 明細
  document.getElementById('actualPrincipalTWD').textContent = actualTWD ? fmtD(actualTWD) : '—';
  document.getElementById('calcPrincipalTWD').textContent   = fmtD(calcTWD);
  document.getElementById('interestIncome').innerHTML       = `<span class="${icColor}">${icSign}${fmtD(interestTWD)}</span>`;
  document.getElementById('capitalGain').innerHTML          = `<span class="${cgColor}">${cgSign}${fmtD(capitalGainTWD)}</span>`;
}

function updateAllocationPct() {
  const total = bankCashTWD + stockTWD + laborTWD;
  if (!total) return;
  document.getElementById('accCashPct').textContent  = bankCashTWD ? (bankCashTWD / total * 100).toFixed(1) + '%' : '';
  document.getElementById('accStockPct').textContent = stockTWD    ? (stockTWD    / total * 100).toFixed(1) + '%' : '';
  document.getElementById('accLaborPct').textContent = laborTWD    ? (laborTWD    / total * 100).toFixed(1) + '%' : '';
}

// ── 匯率（open.er-api.com）──
async function ensureFxRates(currencies) {
  const needed = currencies.filter(c => c !== 'NTD' && !fxRates[c]);
  if (needed.length === 0) return true;

  try {
    const res  = await fetch('https://open.er-api.com/v6/latest/TWD');
    const data = await res.json();
    if (data.result !== 'success') throw new Error(data['error-type']);
    const r = data.rates;
    currencies.filter(c => c !== 'NTD').forEach(c => { if (r[c]) fxRates[c] = 1 / r[c]; });
    return true;
  } catch (e) {
    return false;
  }
}

// type：'ok' 正常｜'warn' 有資料但不完整｜'err' 失敗｜'' 處理中
const FEED_NAMES = { bankStatus: '銀行', stockStatus: '股票', laborStatus: '勞退' };
const feedStatus = {};

function setStatus(id, msg, type) {
  const el = document.getElementById(id);
  el.textContent = msg;
  el.className = 'status-line' + (type ? ' ' + type : '');
  feedStatus[id] = { msg, type };
  renderDataStatus();
}

// 頁首彙整三個資料來源：全部正常只顯示一行，有問題才逐項列出。
// （抓取失敗的 accordion 會被隱藏，錯誤必須顯示在這裡才看得到）
function renderDataStatus() {
  const el  = document.getElementById('dataStatus');
  const all = Object.keys(FEED_NAMES).map(id => ({ name: FEED_NAMES[id], ...feedStatus[id] }));
  const set = (msg, cls) => { el.textContent = msg; el.className = 'status-line ' + cls; el.title = ''; };

  const issues = all.filter(f => f.type === 'err' || f.type === 'warn');
  if (issues.length) {
    const hasErr = issues.some(f => f.type === 'err');
    const msgs   = [...new Set(issues.map(f => f.msg))];   // 同一個原因只說一次
    set(msgs.map(msg => `${issues.filter(f => f.msg === msg).map(f => f.name).join('、')}：${msg}`).join('；') + (hasErr ? '（總額可能不完整）' : ''), hasErr ? 'err' : 'warn');
    return;
  }
  if (all.some(f => f.type !== 'ok')) { set('更新中…', ''); return; }
  const now = new Date();
  set(`${now.getMonth() + 1} 月 ${now.getDate()} 日更新，1 美元 = ${fxRates['USD']?.toFixed(2) ?? '—'} 台幣`, 'ok');
  el.title = all.map(f => `${f.name}：${f.msg}`).join('\n');   // 各來源細節（快照或 Google Sheets）
}

// ── 銀行 CSV ──
function parseBankCSV(text) {
  return parseCSV(text, '0').filter(r => r['Bank']);
}

async function renderBankAccordion(rows, dataSource = 'fresh', snapshotDate = '') {
  bankState = { rows, dataSource, snapshotDate };
  const currencies = rows.length > 0 ? Object.keys(rows[0]).filter(k => k !== 'Bank') : [];
  const neededFx   = currencies.filter(c => c !== 'NTD');

  setStatus('bankStatus', '正在抓取匯率…', '');
  const ok = await ensureFxRates(neededFx);
  if (!ok) { setStatus('bankStatus', '匯率抓取失敗', 'err'); return; }

  const usdRate   = fxRates['USD']?.toFixed(2) ?? '—';
  const sourceTag = dataSource === 'cache' ? `使用今日快照 · ${snapshotDate}` : `已從 Google Sheets 更新 · ${snapshotDate}`;
  setStatus('bankStatus', `${sourceTag} · 1 USD ≈ ${usdRate} TWD`, 'ok');

  let grandTotal = 0;
  const bankList = document.getElementById('bankList');
  bankList.innerHTML = '';

  rows.forEach(row => {
    let bankTotal     = 0;
    const curBreakdown = [];

    currencies.forEach(cur => {
      const amt = parseAmount(row[cur]) || 0;
      if (amt === 0) return;
      const rate = cur === 'NTD' ? 1 : (fxRates[cur] || 0);
      const twd  = amt * rate;
      bankTotal += twd;
      curBreakdown.push({ cur, amt, twd, rate });
    });

    if (bankTotal === 0) return;
    grandTotal += bankTotal;

    const curRows = curBreakdown.map(({ cur, amt, twd, rate }) => `
      <div class="currency-row">
        <span class="cur-left"><span class="cur-tag">${cur}</span>${CURRENCY_NAMES[cur] || cur}</span>
        <span class="cur-right">
          <div class="cur-orig">${amt.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${cur}${cur !== 'NTD' ? ` × ${rate.toFixed(4)}` : ''}</div>
          <div class="cur-twd">${fmtD(twd)}</div>
        </span>
      </div>`).join('');

    const el = document.createElement('div');
    el.className = 'bank-item';
    el.innerHTML = `
      <div class="bank-header" onclick="toggleBank(this)">
        <span class="bank-name">${row.Bank}</span>
        <span class="bank-right">
          <span class="bank-amount">${fmtD(bankTotal)}</span>
          <span class="bank-arrow">▼</span>
        </span>
      </div>
      <div class="bank-body">${curRows}</div>`;
    bankList.appendChild(el);
  });

  bankCashTWD = grandTotal;
  document.getElementById('accCashTotal').textContent = fmtD(grandTotal);
  document.getElementById('cashAccItem').style.display = '';
  renderOverview();
  updateAllocationPct();
}

// ── 股票 CSV ──
function parseStockCSV(text) {
  return parseCSV(text).filter(r => r['Ticker']);
}

async function fetchStockPrice(ticker) {
  const res  = await fetch(`https://finnhub.io/api/v1/quote?symbol=${ticker}&token=${FINNHUB_KEY}`, { signal: AbortSignal.timeout(8000) });   // 單檔卡住時改用成本價，不拖住整頁
  const data = await res.json();
  return data.c ?? null;
}

// 同時抓所有需要即時股價的持倉（Current Price 為空或 '-'），回傳 { 代號: 價格 }。
// 單檔失敗記為 null，不影響其他檔，由 renderStockAccordion 改用成本價並計入失敗數。
const isOpenHolding  = row => !['cash', 'principal'].includes(row['Ticker'].toLowerCase()) && parseFloat(row['Total Share']) > 0;
const hasManualPrice = row => { const v = row['Current Price']?.trim(); return !!v && Number.isFinite(parseAmount(v)); };   // '-'、公式還在算的 'Loading...'、'#N/A' 都算沒有現價
async function fetchQuotes(rows) {
  const tickers = rows.filter(r => isOpenHolding(r) && !hasManualPrice(r)).map(r => r['Ticker']);
  return Object.fromEntries(await Promise.all(tickers.map(async t => [t, await fetchStockPrice(t).catch(() => null)])));
}

const STOCK_COLORS = ['#3b82f6','#10b981','#f59e0b','#8b5cf6','#ef4444','#06b6d4','#f97316','#84cc16','#ec4899','#14b8a6'];
let stockViewData   = null;
let currentStockView = 'list';
let stockDonutChart  = null;

function switchStockView(view) {
  currentStockView = view;
  document.querySelectorAll('#stockViewTabs .view-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });
  renderStockView(view);
}

function renderStockView(view) {
  if (!stockViewData) return;
  // 最上層總額隨幣別更新（renderAll 不重跑 renderStockAccordion 以免重打 Finnhub）
  document.getElementById('accStockTotal').textContent = fmtD(stockViewData.grandTotal);
  if (view === 'list')  renderListView(stockViewData);
  if (view === 'strip') renderStripView(stockViewData);
  if (view === 'bar')   renderBarView(stockViewData);
  if (view === 'donut') renderDonutView(stockViewData);
}

function renderListView(data) {
  if (stockDonutChart) { stockDonutChart.destroy(); stockDonutChart = null; }
  const stockList = document.getElementById('stockList');
  stockList.innerHTML = '';
  const { openStocks, cash, closedItems, totalRealizedUSD, usdToTWD } = data;

  for (const s of openStocks) {
    const pnlColor  = s.pnlUSD === null ? '' : s.pnlUSD >= 0 ? 'green' : 'red';
    const pnlText   = s.pnlUSD === null ? ''
      : `${s.pnlUSD >= 0 ? '+' : ''}${fmtUSD(s.pnlUSD)} (${s.pnlUSD >= 0 ? '+' : ''}${s.pnlPct.toFixed(2)}%)`;
    const priceLabel = s.priceUSD
      ? (s.isTWD
          ? `${fmtUSD(s.priceUSD)} <span style="font-size:0.7rem;color:var(--ink-3)">≈ NT$${s.origPriceTWD?.toLocaleString('en-US')} ${s.priceSource}</span>`
          : `${fmtUSD(s.priceUSD)} <span style="font-size:0.7rem;color:var(--ink-3)">${s.priceSource}</span>`)
      : '—';
    const el = document.createElement('div');
    el.className = 'stock-item';
    el.innerHTML = `
      <div class="stock-header" onclick="toggleStock(this)">
        <span class="stock-left">
          <span class="stock-ticker">${s.ticker}</span>
          <span class="stock-shares">${fmtShares(s.shares)} 股</span>
        </span>
        <span class="stock-right">
          <span class="stock-twd">${fmtD(s.twdValue)}</span>
          <span class="stock-pnl ${pnlColor}">${pnlText}</span>
          <span class="stock-arrow">▼</span>
        </span>
      </div>
      <div class="stock-body">
        <div class="stock-detail-row"><span class="dl">持股數量</span><span class="dr">${fmtShares(s.shares)} 股</span></div>
        <div class="stock-detail-row"><span class="dl">股價</span><span class="dr">${priceLabel}</span></div>
        <div class="stock-detail-row"><span class="dl">市值（USD）</span><span class="dr">${fmtUSD(s.marketValueUSD)}</span></div>
        <div class="stock-detail-row"><span class="dl">持倉成本（USD）</span><span class="dr">${fmtUSD(s.totalCost)}</span></div>
        <div class="stock-detail-row"><span class="dl">每股持倉成本（USD）</span><span class="dr">${
          s.isTWD
            ? `${fmtUSD(s.avgCostUSD)} <span style="font-size:0.7rem;color:var(--ink-3)">≈ NT$${s.origAvgTWD?.toLocaleString('en-US')}</span>`
            : fmtUSD(s.avgCostUSD)
        }</span></div>
        <div class="stock-detail-row"><span class="dl">未實現損益</span><span class="dr ${pnlColor}">${pnlText || '—'}</span></div>
        <div class="stock-detail-row"><span class="dl">USD → TWD 匯率</span><span class="dr">${usdToTWD.toFixed(4)}</span></div>
        <div class="stock-detail-row"><span class="dl">市值（TWD）</span><span class="dr">${fmt(s.twdValue)}</span></div>
      </div>`;
    stockList.appendChild(el);
  }

  if (cash) {
    const el = document.createElement('div');
    el.className = 'stock-item';
    el.innerHTML = `
      <div class="stock-header" onclick="toggleStock(this)">
        <span class="stock-left">
          <span class="stock-ticker">現金</span>
          <span class="stock-shares">USD 現金</span>
        </span>
        <span class="stock-right">
          <span class="stock-twd">${fmtD(cash.twdValue)}</span>
          <span class="stock-pnl"></span>
          <span class="stock-arrow">▼</span>
        </span>
      </div>
      <div class="stock-body">
        <div class="stock-detail-row"><span class="dl">帳戶現金（USD）</span><span class="dr">${fmtUSD(cash.totalCostUSD)}</span></div>
        <div class="stock-detail-row"><span class="dl">USD → TWD 匯率</span><span class="dr">${usdToTWD.toFixed(4)}</span></div>
        <div class="stock-detail-row"><span class="dl">換算台幣</span><span class="dr">${fmt(cash.twdValue)}</span></div>
      </div>`;
    stockList.appendChild(el);
  }

  if (closedItems.length > 0) {
    const totalRealizedTWD = totalRealizedUSD * usdToTWD;
    const grpColor = totalRealizedUSD >= 0 ? 'green' : 'red';
    const grpSign  = totalRealizedUSD >= 0 ? '+' : '';
    const subRows  = closedItems.map(({ ticker, realizedUSD }) => {
      const twdVal = realizedUSD * usdToTWD;
      const color  = realizedUSD >= 0 ? 'green' : 'red';
      const sign   = realizedUSD >= 0 ? '+' : '';
      return `<div class="stock-detail-row">
        <span class="dl">${ticker}</span>
        <span class="dr ${color}">${sign}${fmtUSD(realizedUSD)} （${sign}${fmt(twdVal)}）</span>
      </div>`;
    }).join('');
    const el = document.createElement('div');
    el.className = 'stock-item';
    el.innerHTML = `
      <div class="stock-header" onclick="toggleStock(this)">
        <span class="stock-left">
          <span class="stock-ticker">已清倉</span>
          <span class="stock-shares">${closedItems.length} 檔</span>
        </span>
        <span class="stock-right">
          <span class="stock-twd"></span>
          <span class="stock-pnl ${grpColor}">${grpSign}${fmtUSD(totalRealizedUSD)} （${grpSign}${fmt(totalRealizedTWD)}）</span>
          <span class="stock-arrow">▼</span>
        </span>
      </div>
      <div class="stock-body">${subRows}</div>`;
    stockList.appendChild(el);
  }
}

function renderStripView(data) {
  if (stockDonutChart) { stockDonutChart.destroy(); stockDonutChart = null; }
  const { openStocks, cash } = data;
  const items = openStocks.map(s => ({ label: s.ticker, value: s.twdValue, color: s.color }));
  if (cash && cash.twdValue > 0) items.push({ label: '現金', value: cash.twdValue, color: '#8d93a8' });

  const total = items.reduce((s, i) => s + i.value, 0);
  const segments = items.map(item => {
    const pct = total > 0 ? (item.value / total * 100) : 0;
    return `<div class="strip-segment" data-ticker="${item.label}" style="width:${pct.toFixed(2)}%;background:${item.color}">
      <span>${pct >= 5 ? item.label : ''}</span>
    </div>`;
  }).join('');
  const legend = items.map(item => {
    const pct = total > 0 ? (item.value / total * 100).toFixed(1) : '0.0';
    return `<div class="strip-legend-item" data-ticker="${item.label}">
      <div class="strip-legend-dot" style="background:${item.color}"></div>
      <span style="color:var(--ink);font-weight:600">${item.label}</span>
      <span style="color:var(--ink-3)">${pct}%</span>
      <span style="color:var(--ink-2)">${fmtD(item.value)}</span>
    </div>`;
  }).join('');

  const stockList = document.getElementById('stockList');
  stockList.innerHTML = `
    <div class="strip-container">
      <div class="strip-bar">${segments}</div>
      <div class="strip-legend">${legend}</div>
    </div>`;

  function applyStripHover(ticker) {
    stockList.querySelectorAll('.strip-segment').forEach(el => {
      el.classList.toggle('hovered', el.dataset.ticker === ticker);
      el.classList.toggle('dimmed',  el.dataset.ticker !== ticker);
    });
    stockList.querySelectorAll('.strip-legend-item').forEach(el => {
      el.classList.toggle('dimmed', el.dataset.ticker !== ticker);
    });
  }
  function clearStripHover() {
    stockList.querySelectorAll('.strip-segment, .strip-legend-item').forEach(el => {
      el.classList.remove('hovered', 'dimmed');
    });
  }

  stockList.querySelectorAll('.strip-segment, .strip-legend-item').forEach(el => {
    el.addEventListener('mouseenter', () => applyStripHover(el.dataset.ticker));
    el.addEventListener('mouseleave', clearStripHover);
  });
}

function renderBarView(data) {
  if (stockDonutChart) { stockDonutChart.destroy(); stockDonutChart = null; }
  const { openStocks } = data;
  const sorted = [...openStocks].sort((a, b) => b.twdValue - a.twdValue);
  const maxVal = sorted[0]?.twdValue || 1;

  const bars = sorted.map(s => {
    const pct      = (s.twdValue / maxVal * 100).toFixed(1);
    const barColor = s.pnlUSD === null ? s.color : s.pnlUSD >= 0 ? '#35b070' : '#d9604c';
    const pnlColor = s.pnlUSD === null ? '' : s.pnlUSD >= 0 ? 'green' : 'red';
    const pnlText  = s.pnlUSD === null ? '—'
      : `${s.pnlUSD >= 0 ? '+' : ''}${s.pnlPct.toFixed(2)}%`;
    return `<div class="bar-row">
      <span class="bar-ticker">${s.ticker}</span>
      <div class="bar-track">
        <div class="bar-fill" style="width:${pct}%;background:${barColor}">
          <span>${fmtD(s.twdValue)}</span>
        </div>
      </div>
      <span class="bar-pnl ${pnlColor}">${pnlText}</span>
    </div>`;
  }).join('');

  document.getElementById('stockList').innerHTML = `<div class="bar-container">${bars}</div>`;
}

function renderDonutView(data) {
  if (stockDonutChart) { stockDonutChart.destroy(); stockDonutChart = null; }
  const { openStocks, cash } = data;
  const items = openStocks.map(s => ({ label: s.ticker, value: s.twdValue, color: s.color, pnlPct: s.pnlPct }));
  if (cash && cash.twdValue > 0) items.push({ label: '現金', value: cash.twdValue, color: '#8d93a8', pnlPct: null });

  const total = items.reduce((s, i) => s + i.value, 0);
  const legendHtml = items.map(item => {
    const pct     = total > 0 ? (item.value / total * 100).toFixed(1) : '0.0';
    const pnlSpan = item.pnlPct != null
      ? `<span style="margin-left:0.4rem;color:${item.pnlPct >= 0 ? '#35b070' : '#d9604c'}">${item.pnlPct >= 0 ? '+' : ''}${item.pnlPct.toFixed(1)}%</span>`
      : '';
    return `<div class="donut-legend-item">
      <div class="donut-legend-dot" style="background:${item.color}"></div>
      <span class="donut-legend-name">${item.label}</span>
      <span class="donut-legend-pct">${pct}%</span>
      <span class="donut-legend-val">${fmtD(item.value)}${pnlSpan}</span>
    </div>`;
  }).join('');

  document.getElementById('stockList').innerHTML = `
    <div class="donut-container">
      <div class="donut-canvas-wrap"><canvas id="donutCanvas"></canvas></div>
      <div class="donut-legend">${legendHtml}</div>
    </div>`;

  if (typeof Chart === 'undefined') {
    document.querySelector('.donut-canvas-wrap').innerHTML =
      '<p style="color:var(--ink-3);font-size:0.82rem;padding:1rem">需要網路連線載入圖表</p>';
    return;
  }

  stockDonutChart = new Chart(document.getElementById('donutCanvas'), {
    type: 'doughnut',
    data: {
      labels: items.map(i => i.label),
      datasets: [{
        data: items.map(i => i.value),
        backgroundColor: items.map(i => i.color),
        borderColor: getComputedStyle(document.documentElement).getPropertyValue('--sunk').trim(),
        borderWidth: 2,
      }]
    },
    options: {
      cutout: '65%',
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => ` ${fmtD(ctx.raw)}（${(ctx.raw / total * 100).toFixed(1)}%）`
          }
        }
      }
    }
  });
}

async function renderStockAccordion(rows, quotes, dataSource = 'fresh', snapshotDate = '') {
  const ok = await ensureFxRates(['USD']);
  if (!ok) { setStatus('stockStatus', '匯率抓取失敗', 'err'); return; }

  const usdToTWD   = fxRates['USD'] || 0;
  if (!usdToTWD) { setStatus('stockStatus', '匯率不可用（USD/TWD 缺失），股票金額無法換算', 'err'); return; }
  const specialTickers = ['cash', 'principal'];
  const cashRow      = rows.find(r => r['Ticker'].toLowerCase() === 'cash');
  const principalRow = rows.find(r => r['Ticker'].toLowerCase() === 'principal');
  const openRows   = rows.filter(isOpenHolding);
  const closedRows = rows.filter(r => !specialTickers.includes(r['Ticker'].toLowerCase()) && parseFloat(r['Total Share']) === 0);

  let grandTotal      = 0;
  let fetchErrors     = 0;
  const finnhubPrices = {};
  const openStocks    = [];

  for (const row of openRows) {
    const ticker      = row['Ticker'];
    const shares      = parseFloat(row['Total Share']);
    const isTWD       = row['Currency']?.trim().toUpperCase() === 'TWD';
    const totalCost   = isTWD ? parseAmount(row['Total Price']) / usdToTWD : parseAmount(row['Total Price']);
    const rawAvg      = parseAmount(row['Average']);   // 每股持倉成本（持倉成本價，原幣別）
    const avgCostUSD  = isTWD ? rawAvg / usdToTWD : rawAvg;
    const origAvgTWD  = isTWD ? rawAvg : null;

    let marketValueUSD, priceUSD, pnlUSD, pnlPct, priceSource, origPriceTWD;

    if (hasManualPrice(row)) {
      const rawPrice = parseAmount(row['Current Price'].trim());
      if (isTWD) { origPriceTWD = rawPrice; priceUSD = rawPrice / usdToTWD; }
      else        { priceUSD = rawPrice; }
      marketValueUSD = shares * priceUSD;
      pnlUSD         = marketValueUSD - totalCost;
      pnlPct         = totalCost !== 0 ? (pnlUSD / Math.abs(totalCost) * 100) : 0;
      priceSource    = isTWD ? '手動(TWD)' : '手動';
    } else {
      priceUSD = quotes[ticker] || null;   // 抓不到或回傳 0 都視為沒有股價
      if (priceUSD) {
        finnhubPrices[ticker] = priceUSD;
        marketValueUSD = shares * priceUSD;
        pnlUSD         = marketValueUSD - totalCost;
        pnlPct         = totalCost !== 0 ? (pnlUSD / Math.abs(totalCost) * 100) : 0;
        priceSource    = '即時';
      } else {
        fetchErrors++;
        marketValueUSD = totalCost; pnlUSD = null; pnlPct = null;
        priceSource = null;
      }
    }

    const twdValue = marketValueUSD * usdToTWD;
    grandTotal += twdValue;
    openStocks.push({ ticker, shares, priceUSD, priceSource, marketValueUSD, twdValue, totalCost, avgCostUSD, origAvgTWD, pnlUSD, pnlPct, isTWD, origPriceTWD, color: STOCK_COLORS[openStocks.length % STOCK_COLORS.length] });
  }

  // 將 Finnhub 抓到的股價寫回今日快照（僅本機快照模式）
  if (USE_BACKEND && Object.keys(finnhubPrices).length > 0) {
    fetch('http://localhost:8000/api/stock/snapshot', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(finnhubPrices),
    })
      .then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)))
      .then(d => console.info(`快照回寫：${d.updated} 檔股價已寫入今日快照`))
      .catch(e => console.warn('快照回寫失敗：', e.message));
  }

  let cash = null;
  if (cashRow) {
    const totalCostUSD = parseAmount(cashRow['Total Price']);
    const twdValue     = totalCostUSD * usdToTWD;
    grandTotal += twdValue;
    cash = { totalCostUSD, twdValue };
  }

  // 已清倉：已實現損益讀 Average（持倉成本價慣例，負值=賺 → 取負號變正=賺）。
  // 純顯示，不進 grandTotal / stockCostTWD / 總收益。TWD 計價股換算回 USD。
  let totalRealizedUSD = 0;
  const closedItems = closedRows.map(row => {
    const isTWD       = row['Currency']?.trim().toUpperCase() === 'TWD';
    const rawRealized = -parseAmount(row['Average']);
    const realizedUSD = isTWD ? rawRealized / usdToTWD : rawRealized;
    totalRealizedUSD += realizedUSD;
    return { ticker: row['Ticker'], realizedUSD };
  });

  stockViewData    = { openStocks, cash, closedItems, totalRealizedUSD, grandTotal, usdToTWD, fetchErrors };
  currentStockView = 'list';
  document.querySelectorAll('#stockViewTabs .view-tab').forEach(btn => btn.classList.toggle('active', btn.dataset.view === 'list'));

  // Σ所有 Total Price（含 cash row、含已清倉，排除 PRINCIPAL）→ 計算投入本金分母
  stockCostTWD = rows
    .filter(r => r['Ticker'].toLowerCase() !== 'principal')
    .reduce((sum, row) => {
      const isTWD = row['Currency']?.trim().toUpperCase() === 'TWD';
      return sum + (isTWD ? parseAmount(row['Total Price']) : parseAmount(row['Total Price']) * usdToTWD);
    }, 0);

  if (principalRow) {
    principalUSD = parseAmount(principalRow['Total Price']);   // 存 canonical
    syncForecastInputs();   // 依目前顯示幣別寫入輸入框
  }

  stockTWD = grandTotal;
  document.getElementById('accStockTotal').textContent = fmtD(grandTotal);
  document.getElementById('stockAccItem').style.display = '';
  renderInvestmentReturn();
  renderListView(stockViewData);

  const usdRate   = usdToTWD.toFixed(2);
  const sourceTag = dataSource === 'cache' ? `使用今日快照 · ${snapshotDate}` : `已從 Google Sheets 更新 · ${snapshotDate}`;
  const errTag    = fetchErrors ? `（${fetchErrors} 檔無法取得股價）` : '';
  setStatus('stockStatus', `${sourceTag}${errTag} · 1 USD ≈ ${usdRate} TWD`, fetchErrors ? 'warn' : 'ok');

  renderOverview();
  updateAllocationPct();
}

// ── 載入 ──
// 每次載入先清空：某來源這次抓失敗時，才不會留著上次的金額
function resetMoney() {
  loading = true;

  bankCashTWD = 0;
  stockTWD    = 0;
  stockCostTWD = 0;
  laborTWD    = 0;
  fxRates     = {};
  laborPutTWD = principalUSD = 0;
  targetRealTWD = targetToday(targetPlan);   // 頁面開著跨月時，重新整理會跟上
  historyRows = [];
  bankState = laborState = stockViewData = null;   // 清掉上次資料，否則某來源這次抓失敗後，切幣別會把舊資料放回來並蓋掉失敗提示
  renderInvestmentReturn();

  document.getElementById('cashAccItem').style.display  = 'none';
  document.getElementById('stockAccItem').style.display = 'none';
  document.getElementById('laborAccItem').style.display = 'none';
  setStatus('bankStatus', '讀取 bank_cash.csv…', '');
  setStatus('stockStatus', '讀取 STOCK.csv…', '');
  setStatus('laborStatus', '讀取勞退資料…', '');
}

async function loadMoney() {
  // 匯率與試算表同時下載；換算與繪製一律等匯率到齊（await fxReady）才開始。
  const fxReady = ensureFxRates(Object.keys(CURRENCY_NAMES));   // 失敗回 false，不會 reject

  await Promise.all([
    fxReady,   // 三張表都立刻失敗時，仍要等匯率到齊才組幣別選單
    fetchFeed('bank')
      .then(async ({ text, source, date }) => {
        await fxReady;
        const rows = parseBankCSV(text);
        if (!rows.length) { setStatus('bankStatus', '銀行資料為空', 'err'); return; }
        return renderBankAccordion(rows, source, date);
      })
      .catch(e => setStatus('bankStatus', e.message, 'err')),

    fetchFeed('stock')
      .then(async ({ text, source, date }) => {
        const rows = parseStockCSV(text);
        if (!rows.length) { setStatus('stockStatus', '股票資料為空', 'err'); return; }
        setStatus('stockStatus', '正在抓取即時股價與匯率…', '');
        const [quotes] = await Promise.all([fetchQuotes(rows), fxReady]);
        return renderStockAccordion(rows, quotes, source, date);
      })
      .catch(e => setStatus('stockStatus', e.message, 'err')),

    fetchFeed('pension')
      .then(async ({ text, source, date }) => {
        await fxReady;
        const rows = parseLaborCSV(text);
        if (!rows.length) { setStatus('laborStatus', '勞退資料為空', 'err'); return; }
        renderLaborAccordion(rows, source, date);
      })
      .catch(e => setStatus('laborStatus', e.message, 'err')),

    // 過去的紀錄只影響圖左邊那段，抓不到不算資料不完整
    fetchHistory()
      .then(rows => { historyRows = rows; historyFailed = false; })
      .catch(e => { historyFailed = true; console.warn('過去的紀錄：', e.message); }),
  ]);

  // 幣別下拉與顯示幣別自癒：與各 feed 成敗解耦，依「所有已載入匯率」組成（TWD 永遠可選）
  const avail = new Set(['TWD']);
  Object.keys(fxRates).forEach(c => { if (fxRates[c]) avail.add(c); });
  availableCurrencies = Array.from(avail);
  if (!availableCurrencies.includes(displayCurrency)) displayCurrency = 'TWD';
  populateCurrencyDropdown();

  loading = false;
  syncForecastInputs();
  renderOverview();
}
