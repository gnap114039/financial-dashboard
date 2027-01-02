// 啟動與重新整理。兩頁各自的載入寫在 money.js 與 health.js，這裡只管順序。

// sheets：登入時已經拿到的資料，直接用，不再抓一次
async function loadAll(sheets) {
  const btn = document.getElementById('refreshBtn');
  btn.classList.add('loading');
  resetMoney();
  renderHealth(null);

  if (!USE_BACKEND) {
    sheetsReady = sheets ? Promise.resolve(sheets) : fetchSheets(savedPassword());
    sheetsReady.catch(e => {   // 其他錯誤由下面各來源自己顯示
      if (e.reason !== 'password') return;
      forgetPassword();
      sessionStorage.setItem('gateExpired', '1');
      location.reload();   // 重新載入才會把已經畫出來的金額清乾淨，只蓋住不算鎖住
    });
  }

  await Promise.all([loadMoney(), loadHealth()]);   // 兩頁互不影響，其中一頁抓不到，另一頁照常顯示
  btn.classList.remove('loading');
}

localStorage.removeItem('laborPensionCache');   // 舊版留下的勞退金額
showPage(location.hash === '#health' ? 'health' : 'money');
if (USE_BACKEND || savedPassword()) loadAll();
else askPassword(sessionStorage.getItem('gateExpired') ? '密碼已經換過，請重新輸入' : '');
sessionStorage.removeItem('gateExpired');
