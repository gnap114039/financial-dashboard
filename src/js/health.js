// 健康資產：規則見 SPEC 4.7

// ── 健康資產：health 分頁，每次檢查的每個項目一列（日期、分類、項目、數值、單位、下限、上限、正常範圍原文）──
// 標準用報告上印的那一組，逐列記錄，因為不同年份或醫院可能不同；剛好等於上下限算正常。
const NEAR_YEARS  = 1;      // 還在標準內，但照最近三次的速度幾年內（約下次檢查前）會超出，就先列出來
const YEAR_MS     = 365.25 * 864e5;
const ROUND_MS    = 300 * 864e5;   // 離最近一次檢查超過這麼久的，算「這次沒驗」，不算進目前的狀況
const HEALTH_TAGS = { high: ['高於標準', 'out'], low: ['低於標準', 'out'], nearHigh: ['接近上限', 'near'], nearLow: ['接近下限', 'near'], off: ['和標準不同', 'out'], ok: ['正常', 'ok'], none: ['沒有標準', 'none'], text: ['文字結果', 'none'] };
const esc        = str => String(str).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const healthNum  = str => /^-?(\d[\d,]*(\.\d+)?|\.\d+)$/.test(str) ? parseFloat(str.replace(/,/g, '')) : NaN;
const healthDate = date => `${+date.slice(0, 4)} 年 ${+date.slice(5, 7)} 月`;
const isOut      = state => ['high', 'low', 'off'].includes(state);
// 差額的小數位數跟著報告，避免 5.6 − 5.4 變成 0.1999…
const healthDiff = (a, b) => String(+Math.abs(a - b).toFixed(Math.max(...[a, b].map(n => (String(n).split('.')[1] || '').length))));
const rangeText  = r => Number.isNaN(r.value) ? `標準 ${r.range}` : r.low != null && r.high != null ? `標準 ${r.low}～${r.high}` : r.high != null ? `標準 ${r.high} 以下` : r.low != null ? `標準 ${r.low} 以上` : '報告上沒有標準';
// 「<7」只知道比 7 小：整段都在標準內才算正常，整段都在標準外才算超出，其他看不出來；下限 0 等於沒有下限
function judge({ raw, value, edge, low, high, range }) {
  if (Number.isNaN(value)) return judgeWord(raw, range);
  if (low == null && high == null) return 'none';
  if (edge === '<') return low > 0 ? (value <= low ? 'low' : 'text') : high != null && value <= high ? 'ok' : 'text';
  if (edge === '>') return high != null ? (value >= high ? 'high' : 'text') : value >= low ? 'ok' : 'text';
  return high != null && value > high ? 'high' : low != null && value < low ? 'low' : 'ok';
}
// (-)、(+) 這類結果和報告印的正常結果比；報告把陰性、陽性都列出來的，等於沒有標準
function judgeWord(raw, range) {
  const bare = str => str.trim().replace(/^[(（]|[)）]$/g, ''), isSign = str => /^([-±N]|\d*\+|陰性|弱?陽性)$/.test(str);
  const list = range.split('/').map(bare), word = bare(raw);
  if (list.some(w => /^(-|陰性)$/.test(w)) && list.some(w => /^(\+|陽性)$/.test(w))) return 'text';
  return !range ? 'text' : list.includes(word) ? 'ok' : isSign(word) && list.every(isSign) ? 'off' : 'text';
}

// 回傳 { items, problems }：讀不懂的列不會默默消失，會列在頁尾
function parseHealth(text) {
  const today = localDate(), items = new Map(), problems = [], rows = parseCSV(text);
  if (rows.length && !['日期', '項目', '數值'].every(key => key in rows[0])) throw new Error('health 分頁的第一列對不上，應該有「日期、分類、項目、數值、單位、下限、上限」。');
  rows.forEach(row => {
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
    const [, sign, rest] = raw.match(/^([<＜>＞])\s*(.+)$/) || [], range = row['正常範圍原文'] || '';
    const rec = { date, time, raw, value: healthNum(rest || raw), edge: !sign ? '' : /[<＜]/.test(sign) ? '<' : '>', unit, low, high, range };
    if ((low != null || high != null) && judge(rec) === 'text') { skip(`「${raw}」沒辦法和標準比`); rec.value = NaN; rec.range = ''; }
    const key = `${cat}|${name}`, recs = items.get(key)?.recs || [];
    const again = recs.findIndex(r => r.date === date);
    if (again >= 0) { skip('同一天填了兩次，用後面那一列'); recs.splice(again, 1); }
    recs.push(rec);
    items.set(key, { cat, name, recs });
  });
  const latest = Math.max(...[...items.values()].flatMap(i => i.recs.map(r => r.time)));
  return { items: [...items.values()].map(i => summarizeHealth(i, latest)), problems };
}

// 每個項目以自己最近一次的紀錄為準；單位和最近一次不同的舊紀錄不能放在一起比
function summarizeHealth(item, latest) {
  const recs   = item.recs.sort((a, b) => a.time - b.time), last = recs.at(-1), current = latest - last.time <= ROUND_MS;
  const series = recs.filter(r => !Number.isNaN(r.value) && r.unit === last.unit);
  const prev   = Number.isNaN(last.value) ? recs.at(-2) : series.at(-2);
  let run = 0;   // 連續幾次往同一個方向：正數上升、負數下降
  for (let k = series.length - 1; k > 0 && !Number.isNaN(last.value); k--) {
    const step = Math.sign(series[k].value - series[k - 1].value);
    if (!step || series[k].edge || series[k - 1].edge || (run && step !== Math.sign(run))) break;
    run += step;
  }
  let state = judge(last);
  if (current && state === 'ok' && Math.abs(run) >= 2) {
    const limit = run > 0 ? last.high : last.low, from = series.at(-3);
    const perYear = Math.abs(last.value - from.value) / ((last.time - from.time) / YEAR_MS);
    if (limit != null && (run > 0 || limit !== 0) && Math.abs(limit - last.value) / perYear <= NEAR_YEARS) state = run > 0 ? 'nearHigh' : 'nearLow';
  }
  return { ...item, recs, series, last, prev, run, state, current, otherUnit: recs.filter(r => !Number.isNaN(r.value)).length - series.length };
}

function healthNote({ last, prev, run, state, otherUnit }) {
  const gap  = last.edge ? '' : state === 'high' ? `高出上限 ${healthDiff(last.value, last.high)}` : state === 'low' ? `低於下限 ${healthDiff(last.value, last.low)}`
    : state === 'nearHigh' ? (last.value === last.high ? '剛好在上限' : `離上限還差 ${healthDiff(last.value, last.high)}`)
    : state === 'nearLow' ? (last.value === last.low ? '剛好在下限' : `離下限還差 ${healthDiff(last.value, last.low)}`) : '';
  const move = Math.abs(run) >= 2 ? `連 ${Math.abs(run)} 次${run > 0 ? '上升' : '下降'}`
    : !prev ? '只有一次紀錄，還看不出趨勢' : last.raw !== prev.raw && (last.edge || prev.edge) ? `上次是 ${prev.raw}` : last.value === prev.value ? '和上次一樣' : `比上次${run > 0 ? '多' : '少'} ${healthDiff(last.value, prev.value)}`;
  // 兩次的標準不同，而且照上次的標準結果會相反：變化有一部分是標準改了，不全是身體變了
  const before = prev && judge({ ...last, low: prev.low, high: prev.high });
  const moved  = !prev || ['none', 'text'].includes(before) || isOut(before) === isOut(state) ? '' : `這次的標準改過，照上次的標準${isOut(before) ? '還是超出' : '算正常'}`;
  return [gap, move, moved, otherUnit ? `另有 ${otherUnit} 次單位不同，沒有畫進來` : ''].filter(Boolean).join('，');
}

let healthCharts = [];   // { svg, item }，寬度改變（含展開分類）時重畫

function healthCard(item, latest, showCat) {
  const { cat, name, recs, last, series, state, current } = item, [tag, cls] = HEALTH_TAGS[state], isText = Number.isNaN(last.value);
  const card = document.createElement('article');
  card.className = `health-card${isText ? ' text' : ''}`;
  const stale = last.date < latest ? `最近一次檢查沒有這項，這是 ${healthDate(last.date)}的${isText ? '結果' : '數字'}。` : '';
  const past  = recs.length === 1 ? '只有一次紀錄' : recs.every(r => r.raw === last.raw) ? `${recs.length} 次都一樣` : recs.map(r => `${r.date.slice(0, 4)} ${esc(r.raw)}`).reverse().join('、');
  card.innerHTML = `<div class="health-top"><h4>${esc(name)}</h4><span class="tag ${current ? cls : isOut(state) ? 'out' : 'none'}">${current ? '' : `${last.date.slice(0, 4)} 年`}${tag}</span></div>${showCat ? `<p class="health-cat">${esc(cat)}</p>` : ''}
    <p class="health-val"><b>${esc(last.raw)}</b> ${esc(last.unit)}${state === 'text' ? '' : ` <span>（${esc(rangeText(last))}）</span>`}</p>`
    + (isText ? `<p class="health-past">${stale}${past}</p>`
      : `<svg class="health-chart" role="img"></svg><p class="health-note"><span>${stale}${esc(healthNote(item))}</span><span></span></p>`);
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
    if (edge - tx < 32) return;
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

// 不在範圍的最前面，再來是接近、正常、這次沒驗；文字結果沒有圖，排在有圖的後面
function healthOrder({ state, current, last }) {
  const rank = !current ? 3 : isOut(state) ? 0 : state.startsWith('near') ? 1 : 2;
  return rank + (rank > 1 && Number.isNaN(last.value) ? 0.5 : 0);
}

// ── 搜尋：報告上的名稱=常見的其他說法（空格分開）。這裡沒有的項目，仍可用名稱和分類找到 ──
const HEALTH_WORDS = `
身體質量數BMI=肥胖 體重
腰圍Waist=肥胖
收縮壓=血壓 高血壓
舒張壓=血壓 高血壓
視力裸視右眼=眼睛
視力裸視左眼=眼睛
尿糖=血糖 糖尿病
尿蛋白=腎臟
酸鹼值=尿液酸鹼值 pH
尿潛血=血尿
膽紅素=尿膽紅素 黃疸 bilirubin
尿膽素原=urobilinogen
比重=尿比重
酮體=ketone
亞硝酸鹽=泌尿道感染 nitrite
白血球酯脢=泌尿道感染 酯酶 leukocyte
糞便潛血FOBT=大便潛血 腸道 大腸
白血球數=WBC
嗜中性球=白血球分類 neutrophil
淋巴球=白血球分類 lymphocyte
單核球=白血球分類 monocyte
嗜伊紅球=白血球分類 嗜酸性球 過敏 eosinophil
嗜鹼性球=白血球分類 basophil
紅血球數=RBC 貧血
血色素=血紅素 Hb Hgb 貧血 hemoglobin
血球比容積=血比容 Hct 貧血
平均血球體積=紅血球體積 MCV 貧血
平均紅血球血色素=MCH 貧血
平均血球色素濃度=MCHC 貧血
血小板數=PLT platelet
GOT=AST 肝指數 肝功能
GPT=ALT 肝指數 肝功能
鹼性磷酸脢=ALP ALK-P
總蛋白=TP
白蛋白=albumin
球蛋白=globulin
白/球蛋白比值=A/G
珈瑪麩胺酸酵素=GGT r-GT γ-GT 肝指數
總膽紅素=黃疸 T-BIL bilirubin
直接膽紅素=黃疸 D-BIL bilirubin
間接膽紅素=黃疸 I-BIL bilirubin
尿素氮=BUN 腎臟
肌酸酐=肌酐酸 creatinine CRE 腎臟
尿酸=痛風 uric acid UA
腎絲球過濾率=eGFR 腎臟
總膽固醇=血脂 cholesterol TC
三酸甘油酯=血脂 中性脂肪 TG triglyceride
高密度膽固醇=血脂 好膽固醇 HDL-C
低密度膽固醇=血脂 壞膽固醇 LDL-C
動脈硬化危險指數=血脂 心血管 膽固醇比值
乳酸脫氫脢=LDH
肌酸磷酸激脢=CPK CK 肌肉
心肌肌酸激脢=CK-MB 心臟
肌鈣蛋白=troponin 心臟 心肌
胰澱粉酵素=澱粉酶 amylase 胰臟
飯前血糖=空腹血糖 糖尿病 glucose AC
醣化血色素=血糖 糖尿病 HbA1c A1C
飯前胰島素=空腹胰島素 血糖 糖尿病 insulin
胰島素抗性指數=胰島素阻抗 血糖 糖尿病 HOMA-IR insulin
B肝表面抗原=B型肝炎 HBsAg
B肝表面抗體=B型肝炎 anti-HBs
C型肝炎HCV=C肝
三碘甲狀腺=甲狀腺素 T3
四碘甲狀腺=甲狀腺素 T4
游離四碘甲狀腺素=free T4 FT4
促甲狀腺激素=甲促素 TSH
胃幽門桿菌抗體=幽門螺旋桿菌 胃
高靈敏度CRP=發炎 C反應蛋白 hsCRP
睪酮素=睪固酮 男性荷爾蒙 testosterone
抗核抗體=自體免疫 ANA
SCC腫瘤標記=鱗狀細胞癌抗原 癌症指數
前列腺特異性抗原=攝護腺 PSA 腫瘤標記 癌症指數
癌症抗原724=CA72-4 腫瘤標記 癌症指數
癌症抗原199=CA19-9 腫瘤標記 癌症指數
阿爾發胎兒蛋白=甲型胎兒蛋白 AFP 腫瘤標記 癌症指數
癌症胚胎抗原=癌胚抗原 CEA 腫瘤標記 癌症指數
細胞角質抗原=CYFRA21-1 腫瘤標記 癌症指數
DR-70=腫瘤標記 癌症指數
骨質密度檢查(BMD)=骨鬆 骨質疏鬆
用力肺活量=FVC
一秒最大呼氣量=FEV1
血中鉛=重金屬 lead Pb
維生素D=vitamin D`;
// 比對前統一寫法：大小寫、空格與符號、報告和一般寫法不同的字
const plainWord = str => str.toLowerCase().replace(/維他命/g, '維生素').replace(/醣/g, '糖').replace(/酯/g, '脂').replace(/脢/g, '酶').replace(/[^\p{L}\p{N}]/gu, '');
const healthWords = new Map(HEALTH_WORDS.trim().split('\n').map(line => line.split('=')).map(([name, more]) => [plainWord(name), more.split(' ').map(plainWord)]));
let healthLoaded = { items: [], latest: '' };

// 兩段字最長的相同部分，用來找「最接近的」
function sameLength(a, b) {
  let most = 0;
  for (let i = 0; i < a.length; i++) while (i + most < a.length && b.includes(a.slice(i, i + most + 1))) most++;
  return most;
}

// 回傳 { list, close }：先找包含關鍵字的；都沒有時，找相同的字最多的（中文至少 2 個字；英文數字至少 3 個，而且要占一半）
function findHealth(items, query) {
  const keys = query.split(/[\s,，、]+/).map(plainWord).filter(Boolean);
  const words = new Map(items.map(i => [i, [i.name, i.cat].map(plainWord).concat(healthWords.get(plainWord(i.name)) || [])]));
  const byOrder = list => list.sort((a, b) => healthOrder(a) - healthOrder(b));
  const exact = items.filter(i => keys.every(k => words.get(i).some(w => w.includes(k))));
  if (exact.length) return { list: byOrder(exact), close: false };
  const all = keys.join(''), score = new Map(items.map(i => [i, Math.max(...words.get(i).map(w => sameLength(all, w)))]));
  const best = Math.max(...score.values());
  return { list: best >= (/^[a-z0-9]*$/.test(all) ? Math.max(3, all.length / 2) : 2) ? byOrder(items.filter(i => score.get(i) === best)) : [], close: true };
}

function searchHealth() {
  const el = id => document.getElementById(id), query = el('healthQuery').value.trim(), { items, latest } = healthLoaded;
  const on = !!items.length && !!plainWord(query);
  el('healthFound').hidden = !on;
  el('healthMain').hidden  = on;
  el('healthFoundCards').replaceChildren();
  healthCharts = healthCharts.filter(c => c.svg.isConnected);
  if (!on) return;
  const { list, close } = findHealth(items, query);
  el('healthFoundTitle').textContent = !list.length ? `找不到「${query}」。可以試試短一點的字；超音波、X 光和醫師的評語在試算表的「文字結果」分頁。`
    : close ? `沒有「${query}」，最接近的是這 ${list.length} 項` : `找到 ${list.length} 項`;
  el('healthFoundCards').append(...list.map(i => healthCard(i, latest, true)));
}

// data：null 載入中、{ error } 讀不到、{ items, problems } 正常
function renderHealth(data) {
  const el = id => document.getElementById(id), { items = [], problems = [], error = '' } = data || {};
  healthResize.disconnect();
  healthCharts = [];
  ['healthWatchCards', 'healthOldCards', 'healthGroups', 'healthFoot'].forEach(id => el(id).replaceChildren());
  el('healthWatch').hidden = el('healthOld').hidden = el('healthAll').hidden = true;
  el('healthSearch').hidden = !items.length;
  healthLoaded = { items, latest: items.map(i => i.last.date).sort().at(-1) };
  if (!items.length) {
    el('healthHeadline').textContent = !data ? '讀取資料中…' : error ? '目前讀不到健康資料' : '還沒有健康資料';
    el('healthSub').textContent = error || (data ? '檢查數字填進試算表的 health 分頁後，就會出現在這裡。' : '\u00a0');
  } else {
    const { latest } = healthLoaded, names = list => list.map(i => i.name).join('、');
    const judged = items.filter(i => i.current && !['none', 'text'].includes(i.state)), out = judged.filter(i => isOut(i.state)), near = judged.filter(i => i.state.startsWith('near'));
    el('healthHeadline').textContent = !judged.length ? `有 ${items.length} 項紀錄，還沒有標準可以比較`
      : out.length ? `${judged.length} 項裡有 ${out.length} 項不在正常範圍` : `${judged.length} 項都在正常範圍`;
    // 和上次比：只看這次有驗、而且前一次也判斷得出來的項目
    const fresh = judged.filter(i => i.prev && !['none', 'text'].includes(judge(i.prev)));
    const back  = fresh.filter(i => !isOut(i.state) && isOut(judge(i.prev))), gone = fresh.filter(i => isOut(i.state) && !isOut(judge(i.prev)));
    el('healthSub').textContent = `最近一次檢查是 ${healthDate(latest)}。`
      + (!fresh.length ? '' : back.length || gone.length ? '和上次比，' + [back.length && `${names(back)}回到正常`, gone.length && `${names(gone)}變成不在正常範圍`].filter(Boolean).join('；') + '。' : '和上次比，沒有項目變成超出或回到正常。');

    // 超出標準的在前（比超出的比例），再來是快要超出的；這次沒驗、但上次超出的另外列，近的先
    const over = i => { if (i.state === 'off') return 0; const limit = i.state === 'high' ? i.last.high : i.last.low; return Math.abs(i.last.value - limit) / (Math.abs(limit) || 1); };
    const watch = [...out.sort((a, b) => over(b) - over(a)), ...near];
    const old   = items.filter(i => !i.current && isOut(i.state)).sort((a, b) => b.last.time - a.last.time || over(b) - over(a));
    el('healthWatch').hidden = !watch.length;
    el('healthWatchCards').append(...watch.map(i => healthCard(i, latest)));
    el('healthOld').hidden = !old.length;
    el('healthOldCards').append(...old.map(i => healthCard(i, latest)));

    el('healthAll').hidden = false;
    [...new Set(items.map(i => i.cat))].forEach(cat => {
      const list = items.filter(i => i.cat === cat).sort((a, b) => healthOrder(a) - healthOrder(b)), now = list.filter(i => i.current);
      const count = (...states) => now.filter(i => states.includes(i.state)).length;
      const box  = document.createElement('div');
      box.className = 'acc-item';
      box.innerHTML = `<button type="button" class="acc-header" aria-expanded="false" onclick="toggleAcc(this)">
          <div class="acc-name-col"><div class="acc-name">${esc(cat)}</div></div>
          <div class="acc-right">${[[count('high', 'low', 'off'), '項不在範圍', 'out'], [count('nearHigh', 'nearLow'), '項接近', 'near'], [count('ok'), '項正常', 'ok'], [count('none'), '項沒有標準', 'none'], [count('text'), '項文字結果', 'none'], [list.length - now.length, '項這次沒驗', 'none']].filter(t => t[0]).map(([n, label, cls]) => `<span class="tag ${cls}">${n} ${label}</span>`).join('')}<span class="acc-arrow">▼</span></div>
        </button><div class="acc-body"><div class="health-cards"></div></div>`;
      box.querySelector('.health-cards').append(...list.map(i => healthCard(i, latest)));
      el('healthGroups').append(box);
    });
    const skipped = items.filter(i => !i.current).length, other = items.length - skipped - judged.length;
    el('healthFoot').innerHTML = `<p>綠色底是報告上的正常範圍。「接近」是還在範圍內，但最近三次一直往同一個方向，照這個速度 ${NEAR_YEARS} 年內會超出。</p>`
      + (other ? `<p>另外 ${other} 項報告上沒有標準，只列出來，不算在上面的項數裡。</p>` : '')
      + (skipped ? `<p>還有 ${skipped} 項以前驗過、這次沒驗，也不算在上面的項數裡。</p>` : '')
      + '<p>這裡只拿數字和報告上的標準比，不是診斷。</p>';
  }
  if (problems.length) {
    const warn = document.createElement('p');
    warn.className = 'warn';
    warn.textContent = `試算表有 ${problems.length} 處要檢查：${problems.join('；')}。`;
    el('healthFoot').append(warn);
  }
  searchHealth();   // 重新整理後，搜尋框裡有字就照樣搜尋
}

async function loadHealth() {
  try {
    const text = USE_BACKEND ? '' : (await sheetsReady).health;
    if (text == null) throw new Error('門房沒有給健康資料：可能是 gate.gs 還沒更新，或 health 分頁被刪掉了。');
    renderHealth(parseHealth(text));
  } catch (e) { renderHealth({ error: e.message }); }
}
