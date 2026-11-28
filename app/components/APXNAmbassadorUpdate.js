'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';

// Presentation only. All current name rewards remain server-controlled.
// Profile-picture verification and rewards are not enabled in this phase.
const LOGO_PATH = '/logo2.png';
const DOWNLOAD_PATH = '/api/apxn-logo-download';

export default function APXNAmbassadorUpdate({ ambassador, isDataLoaded }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [downloadMessage, setDownloadMessage] = useState('');

  const openLogo = (event) => {
    const tg = window.Telegram?.WebApp;
    if (typeof tg?.openLink === 'function') {
      try {
        tg.openLink(new URL(LOGO_PATH, window.location.origin).href);
        event.preventDefault();
      } catch { /* Regular browser link remains available. */ }
    }
  };

  const downloadLogo = (event) => {
    setDownloadMessage('');
    const tg = window.Telegram?.WebApp;
    try {
      if (typeof tg?.downloadFile === 'function' &&
          (typeof tg.isVersionAtLeast !== 'function' || tg.isVersionAtLeast('8.0'))) {
        event.preventDefault();
        tg.downloadFile({
          url: new URL(DOWNLOAD_PATH, window.location.origin).href,
          file_name: 'APXN-logo.png',
        }, (accepted) => {
          setDownloadMessage(accepted
            ? 'Download request accepted. Check your downloads in Telegram.'
            : 'Download not started. Use Open logo in browser to save the image.');
        });
        return;
      }
    } catch { /* Fall back to the browser if the native API fails. */ }
    if (typeof tg?.openLink === 'function') {
      event.preventDefault();
      try {
        tg.openLink(new URL(LOGO_PATH, window.location.origin).href);
      } catch {
        setDownloadMessage('Use Open logo in browser to save the image.');
      }
    } else if (event.defaultPrevented) {
      window.location.assign(new URL(DOWNLOAD_PATH, window.location.origin).href);
    }
  };

  const copyName = async () => {
    try {
      await navigator.clipboard.writeText('💚 APXN');
      setCopied(true);
    } catch { setCopied(false); }
  };

  return (
    <>
      <button type="button" onClick={() => { setCopied(false); setDownloadMessage(''); setOpen(true); void ambassador.load(); }}
        className="min-w-0 flex-1 rounded-xl border border-emerald-500/50 bg-gradient-to-r from-emerald-800 to-green-700 px-2 py-2 text-center text-white active:scale-95">
        <span className="block text-xs font-black">💚 APXN Ambassador</span>
        <span className="block text-[9px] font-bold text-emerald-100">{ambassador.active ? 'Name: +0.003/sec ACTIVE' : 'Name: +5,000 Points | +0.003/sec'}</span>
        <span className="block text-[9px] font-bold text-yellow-300">Photo: +5,000 | +0.002/sec soon</span>
      </button>

      {open && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/85 p-4" role="dialog" aria-modal="true" aria-label="APXN Ambassador">
          <div className="w-full max-w-sm max-h-[85vh] overflow-y-auto overscroll-contain rounded-3xl border border-emerald-700 bg-slate-950 p-5 text-white shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-black">💚 APXN Ambassador</h2>
              <button type="button" onClick={() => setOpen(false)} className="p-2 text-slate-300" aria-label="Close">✕</button>
            </div>

            <section className="mt-3 rounded-2xl border border-emerald-700/60 bg-emerald-950/30 p-3">
              <h3 className="text-sm font-black">1. Add APXN to your Telegram name</h3>
              <div className="my-3 grid grid-cols-2 gap-2 rounded-xl bg-emerald-950/50 p-3 text-center">
                <div><b className="text-xl text-emerald-400">+5,000</b><p className="text-xs">One-time points</p></div>
                <div><b className="text-xl text-emerald-400">+0.003</b><p className="text-xs">Points / second</p></div>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-slate-800 p-3">
                <strong>💚 APXN</strong>
                <button type="button" onClick={copyName} className="rounded-lg bg-slate-700 px-3 py-2 text-sm">{copied ? 'Copied!' : 'Copy'}</button>
              </div>
              <p className="mt-3 text-xs text-slate-300">Edit your Telegram display name, then verify. Keep APXN in your name. Removal revokes the 5,000-point reward, the extra speed and all points earned from the name task. The initial reward is not granted a second time.</p>
              {ambassador.status?.rewardEverGranted && <p className="mt-2 text-xs text-emerald-300">Conditional credited points: {Number(ambassador.status.credited || 0).toFixed(4)}</p>}
              <button type="button" disabled={ambassador.busy || !isDataLoaded} onClick={() => void ambassador.load(true)} className="mt-4 w-full rounded-xl bg-emerald-700 p-3 font-black disabled:opacity-50">{ambassador.busy ? 'Verifying…' : ambassador.active ? 'Verify APXN Name' : 'Verify & Activate Boost'}</button>
              {ambassador.message && <p className="mt-2 text-sm text-slate-200" role="status">{ambassador.message}</p>}
            </section>

            <section className="mt-3 rounded-2xl border border-violet-500/40 bg-violet-950/30 p-3 text-center">
              <h3 className="text-sm font-black">2. Set APXN as your Telegram profile picture</h3>
              <img src={LOGO_PATH} alt="Official APXN logo" width={96} height={96} className="mx-auto my-3 h-24 w-24 rounded-full object-contain" />
              <p className="text-sm font-bold text-yellow-300">Upcoming: +5,000 APXN Points</p>
              <p className="text-sm font-bold text-emerald-400">+0.002 APXN Points/sec</p>
              <a href={DOWNLOAD_PATH} onClick={downloadLogo} download="APXN-logo.png" className="mt-3 block w-full rounded-xl bg-violet-700 px-3 py-3 text-sm font-black text-white">⬇ Download APXN Logo</a>
              <a href={LOGO_PATH} target="_blank" rel="noopener noreferrer" onClick={openLogo} className="mt-2 block text-xs font-semibold text-violet-300 underline">Open logo in browser</a>
              {downloadMessage && <p className="mt-2 text-xs text-violet-200" role="status">{downloadMessage}</p>}
              <p className="mt-2 text-xs leading-relaxed text-slate-300">Download the logo and set it as your Telegram profile picture. If the download is unavailable, open the logo in your browser and save it there.</p>
              <p className="mt-2 text-xs font-bold text-amber-300">Photo verification and rewards coming soon.</p>
            </section>
          </div>
        </div>, document.body
      )}
    </>
  );
}
// APXN AMBASSADOR UPDATE - END OF FILE
