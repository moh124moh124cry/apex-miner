'use client';

import { useEffect, useState } from 'react';

// Display only. Midnight UTC, independent of the device time zone.
export const KYC_LAUNCH = Date.parse('2027-01-01T00:00:00Z');
const units = ['DAYS', 'HRS', 'MIN', 'SEC'];

export default function LaunchCountdown() {
  const [seconds, setSeconds] = useState(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let timer;
    function update() {
      clearTimeout(timer);
      if (document.hidden) {
        setLive(false);
        return;
      }
      // Device time can drive the fallback counter, never the opening signal.
      const gate = window.__apxnGate;
      const age = gate ? performance.now() - gate.received : Infinity;
      const now = gate ? gate.serverNow + age : Date.now();
      const remaining = KYC_LAUNCH - now;
      setLive(gate?.live === true && navigator.onLine && age < 75000);
      setSeconds(Math.max(0, Math.ceil(remaining / 1000)));
      if (remaining > 0) timer = setTimeout(update, remaining % 1000 || 1000);
      else if (age < 75000) timer = setTimeout(update, 75001 - age);
    }
    document.addEventListener('visibilitychange', update);
    window.addEventListener('apxn-gate', update);
    window.addEventListener('pageshow', update);
    update();
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('apxn-gate', update);
      window.removeEventListener('pageshow', update);
    };
  }, []);

  if (seconds === null) return null;
  const parts = [
    Math.floor(seconds / 86400),
    Math.floor(seconds / 3600) % 24,
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ];

  return (
    <div className="apxn-countdown" data-live={live || undefined} dir="ltr" lang="en">
      <span>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
          <path d="M12 2 3 6v5q0 7 9 11 9-4 9-11V6Z"/>
          <path d="m8 12 3 3 5-6"/>
        </svg>
        KYC Membership<br />&amp; Loyalty
      </span>
      {live ? <div role="status" className="apxn-live-now">● LIVE NOW</div> :
      <div role="timer" aria-live="off">
        {parts.map((value, i) => (
          <span key={units[i]}>
            <b key={value}>{String(value).padStart(2, '0')}</b>
            {units[i]}
          </span>
        ))}
      </div>}
      <span>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="#42ed83">
          <path d="M6 14 3 23l5-2 2 3 2-8 2 8 2-3 5 2-3-9Z"/>
          <circle cx="12" cy="10" r="9" stroke="#093d29"/>
          <path fill="#052319" d="m12 4 1.8 3.8 4.2.6-3 3 .7 4.2-3.7-2-3.7 2 .7-4.2-3-3 4.2-.6Z"/>
        </svg>
        Green Badge<br />Benefits Upgrade
      </span>
    </div>
  );
}
