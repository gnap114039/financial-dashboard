/**
 * 門房：帶對密碼或備份鑰匙來，才把試算表的內容交出去。試算表本身不公開。
 *
 * 兩把鑰匙都不寫在程式裡，放在 Project Settings → Script Properties：
 *   GATE_PASSWORD    你登入網頁用的密碼，至少 12 個字，只存在這裡
 *   GATE_BACKUP_KEY  每日自動備份用的隨機長字串，至少 32 個字，另外存在 GitHub Secrets
 * 這個檔案改過之後，要到 Deploy → Manage deployments → 編輯 → New version 才會生效，網址不變。
 */
const GATE_TABS = { stock: 756201628, bank: 983098033, pension: 889457991, history: 574569272, health: 333711425 };
const GATE_BACKUP_TABS = ['stock', 'bank', 'pension', 'history'];   // 備份鑰匙只拿得到這些；之後新增的分頁不會自動包含
const GATE_MIN_LENGTH = { GATE_PASSWORD: 12, GATE_BACKUP_KEY: 32 };

// 直接用瀏覽器打開網址時看到的，只用來確認有沒有裝好
function doGet() {
  return ContentService.createTextOutput(
    '門房運作中。\n密碼：' + gateState_('GATE_PASSWORD') + '\n備份鑰匙：' + gateState_('GATE_BACKUP_KEY'));
}

function doPost(e) {
  return ContentService.createTextOutput(JSON.stringify(gateAnswer_(e))).setMimeType(ContentService.MimeType.JSON);
}

function gateAnswer_(e) {
  if (!gateSecret_('GATE_PASSWORD')) return { ok: false, reason: 'setup', message: '門房的密碼' + gateState_('GATE_PASSWORD') };

  let ask;
  try { ask = JSON.parse(e.postData.contents) || {}; } catch (err) { ask = {}; }
  const names = gateMatches_(ask.password, 'GATE_PASSWORD')    ? Object.keys(GATE_TABS)
              : gateMatches_(ask.backupKey, 'GATE_BACKUP_KEY') ? GATE_BACKUP_TABS
              : null;
  if (!names) {
    Utilities.sleep(1000);   // 拖慢亂猜的人
    return { ok: false, reason: 'password', message: '密碼錯誤' };
  }

  // 某個分頁讀不到就給 null，其他分頁照常
  const tabs = SpreadsheetApp.getActive().getSheets();
  const sheets = {};
  names.forEach(name => {
    const tab = tabs.find(s => s.getSheetId() === GATE_TABS[name]);
    sheets[name] = tab ? gateCsv_(tab.getDataRange().getDisplayValues()) : null;
  });
  return { ok: true, sheets };
}

// 沒設定或太短都當作沒有，寧可打不開也不要形同沒鎖
function gateSecret_(name) {
  const secret = (PropertiesService.getScriptProperties().getProperty(name) || '').trim();
  return secret.length >= GATE_MIN_LENGTH[name] ? secret : '';
}

function gateMatches_(given, name) {
  const secret = gateSecret_(name);
  return secret !== '' && typeof given === 'string' && given.trim() === secret;
}

function gateState_(name) {
  return gateSecret_(name) ? '已設定' : '還沒設定，或少於 ' + GATE_MIN_LENGTH[name] + ' 個字';
}

// 和 Google「發布到網路」的 CSV 相同格式
function gateCsv_(rows) {
  return rows.map(row => row.map(v => /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v).join(',')).join('\r\n');
}
