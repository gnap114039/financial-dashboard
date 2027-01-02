// 啟動與重新整理。載入的內容寫在 money.js，這裡只管順序。

// sheets：登入時已經拿到的資料，直接用，不再抓一次
async function loadAll(sheets) {
  const btn = document.getElementById('refreshBtn');
  btn.classList.add('loading');
  resetMoney();

  if (!USE_BACKEND) {
    sheetsReady = sheets ? Promise.resolve(sheets) : fetchSheets(savedPassword());
    sheetsReady.catch(e => {   // 其他錯誤由下面各來源自己顯示
      if (e.reason !== 'password') return;
      forgetPassword();
      sessionStorage.setItem('gateExpired', '1');
      location.reload();   // 重新載入才會把已經畫出來的金額清乾淨，只蓋住不算鎖住
    });
  }

  await loadMoney();
  btn.classList.remove('loading');
}

localStorage.removeItem('laborPensionCache');   // 舊版留下的勞退金額
if (USE_BACKEND || savedPassword()) loadAll();
else askPassword(sessionStorage.getItem('gateExpired') ? '密碼已經換過，請重新輸入' : '');
sessionStorage.removeItem('gateExpired');
