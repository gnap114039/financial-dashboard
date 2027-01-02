// 健康資產：規則見 SPEC 4.7

// ── 健康資產：health 分頁，每次檢查的每個項目一列（日期、分類、項目、數值、單位、下限、上限）──
// 標準用報告上印的那一組，逐列記錄，因為不同年份或醫院可能不同；剛好等於上下限算正常。
const NEAR_YEARS  = 3;      // 還在標準內，但照最近三次的速度幾年內會超出，就先列出來
const YEAR_MS     = 365.25 * 864e5;
const HEALTH_TAGS = { high: ['高於標準', 'out'], low: ['低於標準', 'out'], nearHigh: ['接近上限', 'near'], nearLow: ['接近下限', 'near'], ok: ['正常', 'ok'], none: ['沒有標準', 'none'], text: ['文字結果', 'none'] };
const esc        = str => String(str).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const healthNum  = str => /^-?(\d[\d,]*(\.\d+)?|\.\d+)$/.test(str) ? parseFloat(str.replace(/,/g, '')) : NaN;
const healthDate = date => `${+date.slice(0, 4)} 年 ${+date.slice(5, 7)} 月`;
const isOut      = state => state === 'high' || state === 'low';
// 差額的小數位數跟著報告，避免 5.6 − 5.4 變成 0.1999…
const healthDiff = (a, b) => String(+Math.abs(a - b).toFixed(Math.max(...[a, b].map(n => (String(n).split('.')[1] || '').length))));
const rangeText  = r => r.low != null && r.high != null ? `標準 ${r.low}～${r.high}` : r.high != null ? `標準 ${r.high} 以下` : r.low != null ? `標準 ${r.low} 以上` : '報告上沒有標準';
const judge      = r => Number.isNaN(r.value) ? 'text' : r.low == null && r.high == null ? 'none' : r.high != null && r.value > r.high ? 'high' : r.low != null && r.value < r.low ? 'low' : 'ok';

// 回傳 { items, problems }：讀不懂的列不會默默消失，會列在頁尾
function parseHealth(text) {
  const today = localDate(), items = new Map(), problems = [];
  parseCSV(text).forEach(row => {
    if (!Object.values(row).some(Boolean)) return;
    const [, y, m, d] = (row['日期'] || '').match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/) || [];
    const date = y ? `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}` : '', time = Date.parse(date);
    const name = row['項目'] || '', cat = row['分類'] || '其他', raw = row['數值'] || '', unit = row['單位'] || '';
    const skip = why => problems.push(`${row['日期'] || '沒有日期'} ${name || '沒有項目名稱'}：${why}`);
    if (!name) return skip('沒有項目名稱，先略過');
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) return skip('日期看不懂，先略過');
    if (date > today) return skip('日期在未來，先略過');
    if (!raw) return skip('沒有填數值，先略過');
    const limit = key => /^[-－—]?$/.test(row[key] || '') ? null : healthNum(row[key]);
    let low = limit('下限'), high = limit('上限');
    if (Number.isNaN(low) || Number.isNaN(high) || (low != null && high != null && low > high)) { skip('上下限有問題，這次不判斷'); low = high = null; }
    const value = healthNum(raw);
    if (Number.isNaN(value) && (low != null || high != null)) skip(`「${raw}」不是數字，沒辦法和標準比`);
    const key = `${cat}|${name}`, recs = items.get(key)?.recs || [];
    const again = recs.findIndex(r => r.date === date);
    if (again >= 0) { skip('同一天填了兩次，用後面那一列'); recs.splice(again, 1); }
    recs.push({ date, time, raw, value, unit, low, high });
    items.set(key, { cat, name, recs });
  });
  return { items: [...items.values()].map(summarizeHealth), problems };
}

// 每個項目以自己最近一次的紀錄為準；單位和最近一次不同的舊紀錄不能放在一起比
function summarizeHealth(item) {
  const recs   = item.recs.sort((a, b) => a.time - b.time), last = recs.at(-1);
  const series = recs.filter(r => !Number.isNaN(r.value) && r.unit === last.unit);
  const prev   = Number.isNaN(last.value) ? undefined : series.at(-2);
  let run = 0;   // 連續幾次往同一個方向：正數上升、負數下降
  for (let k = series.length - 1; k > 0 && !Number.isNaN(last.value); k--) {
    const step = Math.sign(series[k].value - series[k - 1].value);
    if (!step || (run && step !== Math.sign(run))) break;
    run += step;
  }
  let state = judge(last);
  if (state === 'ok' && Math.abs(run) >= 2) {
    const limit = run > 0 ? last.high : last.low, from = series.at(-3);
    const perYear = Math.abs(last.value - from.value) / ((last.time - from.time) / YEAR_MS);
    if (limit != null && Math.abs(limit - last.value) / perYear <= NEAR_YEARS) state = run > 0 ? 'nearHigh' : 'nearLow';
  }
  return { ...item, recs, series, last, prev, run, state, otherUnit: recs.filter(r => !Number.isNaN(r.value)).length - series.length };
}

function healthNote({ last, prev, run, state, otherUnit }) {
  const gap  = state === 'high' ? `高出上限 ${healthDiff(last.value, last.high)}` : state === 'low' ? `低於下限 ${healthDiff(last.value, last.low)}`
    : state === 'nearHigh' ? `離上限還差 ${healthDiff(last.value, last.high)}` : state === 'nearLow' ? `離下限還差 ${healthDiff(last.value, last.low)}` : '';
  const move = Math.abs(run) >= 2 ? `連 ${Math.abs(run)} 次${run > 0 ? '上升' : '下降'}`
    : !prev ? (state === 'text' ? '' : '只有一次紀錄，還看不出趨勢') : last.value === prev.value ? '和上次一樣' : `比上次${run > 0 ? '多' : '少'} ${healthDiff(last.value, prev.value)}`;
  return [gap, move, otherUnit ? `另有 ${otherUnit} 次單位不同，沒有畫進來` : ''].filter(Boolean).join('，');
}

let healthCharts = [];   // { svg, item }，寬度改變（含展開分類）時重畫

function healthCard(item, latest) {
  const { name, last, series, state } = item, [tag, cls] = HEALTH_TAGS[state];
  const card = document.createElement('article');
  card.className = 'health-card';
  const stale = last.date < latest ? `最近一次檢查沒有這項，這是 ${healthDate(last.date)}的數字。` : '';
  card.innerHTML = `<div class="health-top"><h4>${esc(name)}</h4><span class="tag ${cls}">${tag}</span></div>
    <p class="health-val"><b>${esc(last.raw)}</b> ${esc(last.unit)}${state === 'text' ? '' : ` <span>（${rangeText(last)}）</span>`}</p>`
    + (state === 'text' ? `<p class="health-past">${item.recs.map(r => `${r.date.slice(0, 4)} ${esc(r.raw)}`).reverse().join('、')}</p>${stale ? `<p class="health-past">${stale}</p>` : ''}`
      : `<svg class="health-chart" role="img"></svg><p class="health-note"><span>${stale}${healthNote(item)}</span><span></span></p>`);
  const svg = card.querySelector('svg');
  if (svg) {
    svg.setAttribute('aria-label', `${name}：` + series.map(r => `${healthDate(r.date)} ${r.raw}，${HEALTH_TAGS[judge(r)][0]}`).join('；'));
    healthCharts.push({ svg, item });
    healthResize.observe(svg);
  }
  return card;
}

function drawHealthChart(svg, { series }) {
  const W = svg.clientWidth, H = svg.clientHeight;
  if (!W) return;
  const nums = series.flatMap(r => [r.value, r.low, r.high]).filter(n => n != null);
  const span = Math.max(...nums) - Math.min(...nums) || Math.abs(nums[0]) * 0.2 || 1;
  const lo = Math.min(...nums) - span * 0.16, hi = Math.max(...nums) + span * 0.16;
  const last = series.at(-1), limits = [last.high, last.low].filter(n => n != null);
  const left = limits.length ? Math.max(...limits.map(n => String(n).length)) * 7 + 10 : 0, top = 4, base = H - 22;
  const t0 = series[0].time, t1 = last.time;
  const x = t => t1 === t0 ? (left + W) / 2 : left + 16 + (t - t0) / (t1 - t0) * (W - left - 32);
  const y = v => base - (v - lo) / (hi - lo) * (base - top);

  // 綠色底是正常範圍；標準改過的話，以兩次檢查的中間為界各畫各的
  let band = '', from = left;
  series.forEach((r, k) => {
    const next = series[k + 1];
    if (next && next.low === r.low && next.high === r.high) return;
    const to = next ? (x(r.time) + x(next.time)) / 2 : W;
    if (r.low != null || r.high != null) {
      const y1 = r.high != null ? y(r.high) : top, y2 = r.low != null ? y(r.low) : base;
      band += `<rect x="${from}" y="${y1}" width="${to - from}" height="${y2 - y1}" fill="var(--up)" fill-opacity="0.13"/>`
        + [r.high, r.low].filter(n => n != null).map(n => `<line x1="${from}" x2="${to}" y1="${y(n)}" y2="${y(n)}" stroke="var(--up)" stroke-opacity="0.55" stroke-dasharray="3 4"/>`).join('');
    }
    from = to;
  });
  // 上下限的數字；太近就上下推開
  const tight = limits.length === 2 ? Math.max(14 - (y(limits[1]) - y(limits[0])), 0) / 2 : 0;
  const scale = limits.map((n, k) => `<text x="${left - 6}" y="${y(n) + 4 + (k ? tight : -tight)}" text-anchor="end">${n}</text>`).join('');
  // 年份：最後一年一定標，往前放不下的略過
  let years = '', edge = Infinity;
  [...series].reverse().forEach(r => {
    const tx = Math.min(Math.max(x(r.time), 15), W - 15);
    if (edge - tx < 38) return;
    years += `<text x="${tx}" y="${H - 4}" text-anchor="middle">${r.date.slice(0, 4)}</text>`;
    edge = tx;
  });
  const dot = (r, size) => `<circle cx="${x(r.time)}" cy="${y(r.value)}" r="${size}" fill="var(--${isOut(judge(r)) ? 'down' : 'ridge'})" stroke="var(--hero)" stroke-width="2"/>`;
  svg.innerHTML = band + scale + years
    + `<path d="M${series.map(r => `${x(r.time).toFixed(1)},${y(r.value).toFixed(1)}`).join(' L')}" fill="none" stroke="var(--ridge)" stroke-opacity="0.7" stroke-width="2" stroke-linejoin="round"/>`
    + series.map(r => dot(r, r === last ? 6 : 4.5)).join('') + '<g></g>';

  const note = svg.nextElementSibling, cursor = svg.lastElementChild;
  const hide = () => { note.classList.remove('reading'); cursor.innerHTML = ''; };
  const show = e => {
    const px = e.clientX - svg.getBoundingClientRect().left;
    const r  = series.reduce((a, b) => Math.abs(x(b.time) - px) <= Math.abs(x(a.time) - px) ? b : a), state = judge(r);
    cursor.innerHTML = `<line x1="${x(r.time)}" x2="${x(r.time)}" y1="${top}" y2="${base}" stroke="var(--ink-3)" stroke-dasharray="3 3"/>` + dot(r, 7);
    note.lastElementChild.textContent = `${r.date.replaceAll('-', '/')}：${r.raw}，${state === 'none' ? '沒有標準' : `${HEALTH_TAGS[state][0]}（${rangeText(r)}）`}`;
    note.classList.add('reading');
  };
  hide();
  svg.onpointermove  = svg.onpointerdown = show;
  svg.onpointerleave = svg.onpointercancel = hide;
  svg.onpointerup    = e => { if (e.pointerType !== 'mouse') hide(); };   // 手指放開就消失，和資產圖一樣
}
const healthResize = new ResizeObserver(entries => entries.forEach(({ target }) => {
  const chart = healthCharts.find(c => c.svg === target);
  if (chart) drawHealthChart(target, chart.item);
}));

// data：null 載入中、{ error } 讀不到、{ items, problems, demo } 正常
function renderHealth(data) {
  const el = id => document.getElementById(id), { items = [], problems = [], demo = false, error = '' } = data || {};
  healthResize.disconnect();
  healthCharts = [];
  el('healthDemo').hidden = !demo;
  ['healthWatchCards', 'healthGroups', 'healthFoot'].forEach(id => el(id).replaceChildren());
  el('healthWatch').hidden = el('healthAll').hidden = true;
  if (!items.length) {
    el('healthHeadline').textContent = !data ? '讀取資料中…' : error ? '目前讀不到健康資料' : '還沒有健康資料';
    el('healthSub').textContent = error || (data ? '檢查數字填進試算表的 health 分頁後，就會出現在這裡。' : '\u00a0');
  } else {
    const latest = items.map(i => i.last.date).sort().at(-1), names = list => list.map(i => i.name).join('、');
    const judged = items.filter(i => !['none', 'text'].includes(i.state)), out = judged.filter(i => isOut(i.state)), near = judged.filter(i => i.state.startsWith('near'));
    el('healthHeadline').textContent = !judged.length ? `有 ${items.length} 項紀錄，還沒有標準可以比較`
      : out.length ? `${judged.length} 項裡有 ${out.length} 項不在正常範圍` : `${judged.length} 項都在正常範圍`;
    // 和上次比：只看最近一次檢查有驗、而且前一次也判斷得出來的項目
    const fresh = judged.filter(i => i.last.date === latest && i.prev && ['high', 'low', 'ok'].includes(judge(i.prev)));
    const back  = fresh.filter(i => !isOut(i.state) && isOut(judge(i.prev))), gone = fresh.filter(i => isOut(i.state) && !isOut(judge(i.prev)));
    el('healthSub').textContent = `最近一次檢查是 ${healthDate(latest)}。`
      + (!fresh.length ? '' : back.length || gone.length ? '和上次比，' + [back.length && `${names(back)}回到正常`, gone.length && `${names(gone)}變成不在正常範圍`].filter(Boolean).join('；') + '。' : '和上次比，沒有項目變成超出或回到正常。');

    // 超出標準的在前（這次檢查有驗的先，再比超出比例），再來是快要超出的
    const over = i => { const limit = i.state === 'high' ? i.last.high : i.last.low; return Math.abs(i.last.value - limit) / (Math.abs(limit) || 1); };
    const watch = [...out.sort((a, b) => (b.last.date === latest) - (a.last.date === latest) || over(b) - over(a)), ...near];
    el('healthWatch').hidden = !watch.length;
    el('healthWatchCards').append(...watch.map(i => healthCard(i, latest)));

    el('healthAll').hidden = false;
    [...new Set(items.map(i => i.cat))].forEach(cat => {
      const list = items.filter(i => i.cat === cat), bad = list.filter(i => isOut(i.state)).length, soon = list.filter(i => i.state.startsWith('near')).length;
      const count = state => list.filter(i => i.state === state).length;
      const box  = document.createElement('div');
      box.className = 'acc-item';
      box.innerHTML = `<button type="button" class="acc-header" aria-expanded="false" onclick="toggleAcc(this)">
          <div class="acc-name-col"><div class="acc-name">${esc(cat)}</div></div>
          <div class="acc-right">${[[bad, '項不在範圍', 'out'], [soon, '項接近', 'near'], [count('ok'), '項正常', 'ok'], [count('none'), '項沒有標準', 'none'], [count('text'), '項文字結果', 'none']].filter(t => t[0]).map(([n, label, cls]) => `<span class="tag ${cls}">${n} ${label}</span>`).join('')}<span class="acc-arrow">▼</span></div>
        </button><div class="acc-body"><div class="health-cards"></div></div>`;
      box.querySelector('.health-cards').append(...list.map(i => healthCard(i, latest)));
      el('healthGroups').append(box);
    });
    const other = items.length - judged.length;
    el('healthFoot').innerHTML = `<p>綠色底是報告上的正常範圍。「接近」是還在範圍內，但照最近三次的速度，${NEAR_YEARS} 年內會超出。</p>`
      + (other ? `<p>另外 ${other} 項報告上沒有標準，或結果是文字，只列出來，不算在上面的項數裡。</p>` : '')
      + '<p>這裡只拿數字和報告上的標準比，不是診斷。</p>';
  }
  if (problems.length) {
    const warn = document.createElement('p');
    warn.className = 'warn';
    warn.textContent = `試算表有 ${problems.length} 處要檢查：${problems.join('；')}。`;
    el('healthFoot').append(warn);
  }
}

async function loadHealth() {
  try {
    let text = USE_BACKEND ? '' : (await sheetsReady).health, demo = false;
    if (text == null && IS_LOCAL) { text = await fetchCSV('health_demo.csv'); demo = true; }   // 分頁還沒建好前，本機先用假數據看版面
    renderHealth({ ...parseHealth(text || ''), demo });
  } catch (e) { renderHealth({ error: e.message }); }
}

// ── 讀取 CSV 檔案 ──
async function fetchCSV(path) {
  const res = await fetch(path + '?t=' + Date.now());
  if (!res.ok) throw new Error(`找不到 ${path}`);
  return res.text();
}
