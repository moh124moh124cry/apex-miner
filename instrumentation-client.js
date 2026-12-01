// FILE: instrumentation-client.js
// APXN: display the existing Green Badge reward in TOTAL MINING SPEED.
// This is a browser-only display fix. No mining, points, wallet or database writes.

if (typeof window !== 'undefined' && !window.__apxnBadgeSpeedDisplayFix) {
  window.__apxnBadgeSpeedDisplayFix = true;

  let badgeRate = 0;
  let checking = false;
  let checkedOnce = false;
  let updateQueued = false;

  function getSpeedElement() {
    const label = Array.from(document.querySelectorAll('span'))
      .find((el) => el.textContent?.trim() === 'TOTAL MINING SPEED');
    const row = label?.parentElement?.parentElement;
    if (!row) return null;
    return Array.from(row.querySelectorAll('span')).find(
      (el) => /^\+\d+(?:\.\d+)?\s+APXN\/sec\s*$/.test(el.textContent?.trim() || '')
    ) || null;
  }

  function updateSpeedDisplay() {
    const element = getSpeedElement();
    if (!element) return;
    if (badgeRate !== 0.005) {
      if (element.classList.contains('apxn-badge-total-speed')) {
        element.classList.remove('apxn-badge-total-speed');
        element.removeAttribute('data-apxn-total-speed');
      }
      return;
    }

    // Read React's original number (which already includes name, photo and x3).
    // Never change the original text or add the badge reward twice.
    const matched = element.textContent.trim().match(/^\+(\d+(?:\.\d+)?)\s+APXN\/sec$/);
    if (!matched) return;
    const originalRate = Number(matched[1]);
    if (!Number.isFinite(originalRate)) return;
    const corrected = `+${(originalRate + badgeRate).toFixed(5)} APXN/sec`;
    if (element.getAttribute('data-apxn-total-speed') !== corrected) {
      element.setAttribute('data-apxn-total-speed', corrected);
    }
    if (!element.classList.contains('apxn-badge-total-speed')) {
      element.classList.add('apxn-badge-total-speed');
    }
  }

  async function checkBadge() {
    if (checking) return;
    const initData = window.Telegram?.WebApp?.initData;
    if (!initData) return;
    checking = true;
    try {
      const response = await fetch('/api/apxn-december-badge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData }),
        cache: 'no-store',
      });
      if (!response.ok) return;
      const result = await response.json();
      if (result?.success === true) {
        badgeRate = result.personalBadgeBonus === 0.005 ? 0.005 : 0;
        checkedOnce = true;
        updateSpeedDisplay();
      }
    } catch {
      // Connection failure: leave all existing mining features untouched.
    } finally {
      checking = false;
    }
  }

  function start() {
    if (!document.getElementById('apxn-badge-total-speed-css')) {
      const css = document.createElement('style');
      css.id = 'apxn-badge-total-speed-css';
      css.textContent = `
        span.apxn-badge-total-speed { position: relative; color: transparent !important; }
        span.apxn-badge-total-speed::after {
          content: attr(data-apxn-total-speed);
          position: absolute;
          right: 0;
          top: 0;
          white-space: nowrap;
          color: #facc15;
        }
      `;
      document.head.appendChild(css);
    }

    const observer = new MutationObserver(() => {
      if (updateQueued) return;
      updateQueued = true;
      requestAnimationFrame(() => {
        updateQueued = false;
        updateSpeedDisplay();
      });
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });

    void checkBadge();
    // Telegram initData may be available slightly after the first page render.
    let earlyChecks = 0;
    const earlyTimer = setInterval(() => {
      if (checkedOnce || ++earlyChecks >= 12) {
        clearInterval(earlyTimer);
        return;
      }
      void checkBadge();
    }, 2000);

    setInterval(() => {
      updateSpeedDisplay();
      void checkBadge();
    }, 90000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void checkBadge();
    });
    updateSpeedDisplay();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}
