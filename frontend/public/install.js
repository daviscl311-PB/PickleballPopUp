(() => {
  'use strict';
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (standalone()) {
    // A browser may save this page rather than the manifest start URL. Either way, launch the app.
    location.replace('/');
    return;
  }
  const install = document.getElementById('install');
  const iphone = document.getElementById('iphone');
  const android = document.getElementById('android');
  const installed = document.getElementById('installed');
  const share = document.getElementById('share');
  const status = document.getElementById('share-status');
  const ua = navigator.userAgent || '';
  const isApple = /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  iphone.hidden = isAndroid;
  android.hidden = isApple;
  let prompt = null;
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    prompt = event;
    install.hidden = false;
  });
  install.addEventListener('click', async () => {
    if (!prompt) return;
    const pending = prompt;
    prompt = null;
    install.hidden = true;
    try {
      const result = await pending.prompt();
      const choice = result?.outcome ? result : await pending.userChoice;
      if (choice?.outcome === 'accepted') installed.hidden = false;
    } catch {
      // Keep the device-specific manual steps visible.
    }
  });
  window.addEventListener('appinstalled', () => {
    prompt = null;
    install.hidden = true;
    installed.hidden = false;
  });
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  if (navigator.share || navigator.clipboard?.writeText) {
    share.hidden = false;
    share.addEventListener('click', async () => {
      const url = new URL('/install.html', location.origin).href;
      try {
        if (navigator.share) await navigator.share({ title: 'Install BARn Boys', url });
        else {
          await navigator.clipboard.writeText(url);
          status.textContent = 'Setup link copied.';
        }
      } catch (err) {
        if (err?.name !== 'AbortError') status.textContent = 'Copy the link from your address bar.';
      }
    });
  }
})();
