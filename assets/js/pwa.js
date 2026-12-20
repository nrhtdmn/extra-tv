/**
 * Extra TV — PWA: service worker kaydı, "Uygulamayı Yükle" düğmesi ve güncelleme bildirimi.
 */
(function () {
  'use strict';
  const XTV = window.XTV;
  const btn = document.getElementById('installBtn');
  let deferredPrompt = null;

  const isStandalone = () =>
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;

  function showButton(show) {
    btn.classList.toggle('hidden', !show);
    btn.classList.toggle('inline-flex', show);
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (!isStandalone()) showButton(true);
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    showButton(false);
    XTV.ui.toast('Uygulama cihazınıza yüklendi', 'success');
  });

  async function install() {
    if (isStandalone()) {
      XTV.ui.toast('Uygulama zaten yüklü ve uygulama modunda çalışıyor', 'info');
      return;
    }
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      deferredPrompt = null;
      showButton(false);
      if (outcome === 'accepted') XTV.ui.toast('Yükleniyor…', 'success');
      return;
    }
    if (isIos()) {
      XTV.ui.toast('iPhone/iPad: Safari\'de Paylaş ▸ "Ana Ekrana Ekle" seçeneğine dokunun', 'info', 7000);
    } else if (location.protocol === 'file:') {
      XTV.ui.toast('Uygulama olarak yüklemek için siteyi bir web sunucusundan (https veya localhost) açın', 'warn', 7000);
    } else {
      XTV.ui.toast('Tarayıcı menüsünden "Uygulamayı yükle" / "Ana ekrana ekle" seçeneğini kullanın', 'info', 7000);
    }
  }

  function statusText() {
    if (isStandalone()) return 'Durum: Uygulama modunda çalışıyor ✓';
    if (location.protocol === 'file:') return 'Durum: Dosyadan açıldı — yükleme ve çevrimdışı mod için siteyi bir sunucudan (https/localhost) açın.';
    if (!('serviceWorker' in navigator)) return 'Durum: Bu tarayıcı PWA desteklemiyor.';
    return deferredPrompt ? 'Durum: Yüklemeye hazır.' : 'Durum: Tarayıcıda çalışıyor.';
  }

  btn.addEventListener('click', install);

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('sw.js')
        .then((reg) => {
          reg.addEventListener('updatefound', () => {
            const nw = reg.installing;
            if (!nw) return;
            nw.addEventListener('statechange', () => {
              if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                XTV.ui.toast('Yeni sürüm hazır — sayfayı yenilediğinizde etkinleşir', 'info', 6000);
              }
            });
          });
        })
        .catch((err) => console.warn('Service worker kaydedilemedi:', err));
    });
  }

  XTV.pwa = { install, statusText, isStandalone };
})();
