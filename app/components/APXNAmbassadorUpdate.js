'use client';
import {getAPXNAuth,canOpenStarsInvoice,openStarsInvoice,isPwaSession} from '../pwa-client';
import { apText, apFormat, useAPXNLanguage } from "../i18n/client";


import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { nextAmbassadorVerificationDelay } from '../../lib/ambassador-verification-window.mjs';

// Both rewards are server-controlled.
const LOGO_PATH = '/logo2.png';
const DOWNLOAD_PATH = '/api/apxn-logo-download';

export function useAPXNCombinedAmbassador(userId, isDataLoaded, onBalance) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [photoMessage, setPhotoMessage] = useState('');
  const [clock, setClock] = useState(Date.now());
  const inFlight = useRef(false);
  const lastStatusLoad = useRef(null);
  const callback = useRef(onBalance);
  callback.current = onBalance;
  const load = async (activate = false, activatePhoto = false) => {
    if (!userId || !isDataLoaded || inFlight.current) return;
    const initData = getAPXNAuth();
    if (!initData) return;
    inFlight.current = true;
    if (activate || activatePhoto) { setBusy(true); setMessage(''); setPhotoMessage(''); }
    try {
      const res = await fetch('/api/ambassador', { method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({initData, activate, activatePhoto}), cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error('Verification unavailable. Try again later.');
      lastStatusLoad.current = { userId, at: Date.now() };
      setStatus(data);
      if (data.changed || activate || activatePhoto) callback.current(Number(data.balance));
      if (activatePhoto || data.photo?.photoMessage) setPhotoMessage(data.photo?.photoMessage || 'Photo verification temporarily unavailable.');
      if (data.verificationError) setMessage('Telegram is temporarily unavailable. No rewards were removed. Try again.');
      else if (activate) setMessage(data.nameMatches ? 'APXN Ambassador boost activated!' : 'Add APXN to your Telegram profile name, then verify again.');
    } catch (err) { if (activate) setMessage(err.message); if (activatePhoto) setPhotoMessage(err.message); }
    finally { inFlight.current = false; setBusy(false); }
  };
  useEffect(() => {
    if (!userId || !isDataLoaded) return;
    void load();
    const focus = () => {
      const last = lastStatusLoad.current;
      if (document.visibilityState === 'visible' &&
          (last?.userId !== userId || Date.now() - last.at >= 30000)) void load();
    };
    document.addEventListener('visibilitychange', focus);
    return () => document.removeEventListener('visibilitychange', focus);
  }, [userId, isDataLoaded]);
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!userId || !isDataLoaded) return;
    const delay = nextAmbassadorVerificationDelay(status);
    if (delay === null) return;
    let timer = null;
    const recheck = () => {
      if (document.visibilityState === 'visible') void load();
      timer = setTimeout(recheck, 300000);
    };
    timer = setTimeout(recheck, delay);
    return () => clearTimeout(timer);
  }, [userId, isDataLoaded, status?.active, status?.verifiedUntil, status?.photo?.active, status?.photo?.verifiedUntil]);
  const active = Boolean(status?.active && Date.parse(status.verifiedUntil) > clock);
  const lastClaim = Date.parse(status?.lastClaim || '');
  const sessionEnd = Date.parse(status?.sessionEnd || '');
  const pending = status?.active && Number.isFinite(lastClaim) && Number.isFinite(sessionEnd)
    ? (status.periods || []).reduce((sum,p) => sum + Math.max(0, Math.min(clock,sessionEnd,Date.parse(p.end))-Math.max(lastClaim,Date.parse(p.start)))*0.000003,0) : 0;
  const photo = status?.photo;
  const photoActive = Boolean(photo?.active && Date.parse(photo.verifiedUntil) > clock);
  const photoLastClaim = Date.parse(photo?.lastClaim || '');
  const photoSessionEnd = Date.parse(photo?.sessionEnd || '');
  const photoPending = photo?.active && Number.isFinite(photoLastClaim) && Number.isFinite(photoSessionEnd)
    ? (photo.periods || []).reduce((sum,p) => sum + Math.max(0, Math.min(clock,photoSessionEnd,Date.parse(p.end))-Math.max(photoLastClaim,Date.parse(p.start)))*0.000002,0) : 0;
  return {status, busy, message, photoMessage, active, photoActive, pending: pending + photoPending, totalRate: (active ? 0.003 : 0) + (photoActive ? 0.002 : 0), load};
}

export default function APXNAmbassadorUpdate({ ambassador, isDataLoaded }) {
  useAPXNLanguage();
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
        <span className="block text-xs font-black">{apText("💚 APXN Ambassador")}</span>
        <span className="block text-[9px] font-bold text-emerald-100">{ambassador.active ? apText('Name: +0.003/sec ACTIVE') : apText('Name: +5,000 Points | +0.003/sec')}</span>
        <span className="block text-[9px] font-bold text-yellow-300">{ambassador.photoActive ? apText('Photo: +0.002/sec ACTIVE') : apText('Photo: +5,000 | +0.002/sec')}</span>
      </button>

      {open && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/85 p-4" role="dialog" aria-modal="true" aria-label={apText("APXN Ambassador")}>
          <div className="w-full max-w-sm max-h-[85vh] overflow-y-auto overscroll-contain rounded-3xl border border-emerald-700 bg-slate-950 p-5 text-white shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-black">{apText("💚 APXN Ambassador")}</h2>
              <button type="button" onClick={() => setOpen(false)} className="p-2 text-slate-300" aria-label={apText("Close")}>✕</button>
            </div>

            <section className="mt-3 rounded-2xl border border-emerald-700/60 bg-emerald-950/30 p-3">
              <h3 className="text-sm font-black">{apText("1. Add APXN to your Telegram name")}</h3>
              <div className="my-3 grid grid-cols-2 gap-2 rounded-xl bg-emerald-950/50 p-3 text-center">
                <div><b className="text-xl text-emerald-400">+5,000</b><p className="text-xs">{apText("One-time points")}</p></div>
                <div><b className="text-xl text-emerald-400">+0.003</b><p className="text-xs">{apText("Points / second")}</p></div>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-slate-800 p-3">
                <strong>{apText("💚 APXN")}</strong>
                <button type="button" onClick={copyName} className="rounded-lg bg-slate-700 px-3 py-2 text-sm">{copied ? apText('Copied!') : apText('Copy')}</button>
              </div>
              <p className="mt-3 text-xs text-slate-300">{apText("Edit your Telegram display name, then verify. Keep APXN in your name. Removal revokes the 5,000-point reward, the extra speed and all points earned from the name task. The initial reward is not granted a second time.")}</p>
              {ambassador.status?.rewardEverGranted && <p className="mt-2 text-xs text-emerald-300">{apText("Conditional credited points:") + " "}{Number(ambassador.status.credited || 0).toFixed(4)}</p>}
              <button type="button" disabled={ambassador.busy || !isDataLoaded} onClick={() => void ambassador.load(true)} className="mt-4 w-full rounded-xl bg-emerald-700 p-3 font-black disabled:opacity-50">{ambassador.busy ? apText('Verifying…') : ambassador.active ? apText('Verify APXN Name') : apText('Verify & Activate Boost')}</button>
              {ambassador.message && <p className="mt-2 text-sm text-slate-200" role="status">{apText(ambassador.message)}</p>}
            </section>

            <section className="mt-3 rounded-2xl border border-violet-500/40 bg-violet-950/30 p-3 text-center">
              <h3 className="text-sm font-black">{apText("2. Set APXN as your Telegram profile picture")}</h3>
              <img src={LOGO_PATH} alt={apText("Official APXN logo")} width={96} height={96} className="mx-auto my-3 h-24 w-24 rounded-full object-contain" />
              <p className="text-sm font-bold text-yellow-300">{apText("+5,000 APXN Points (one-time)")}</p>
              <p className="text-sm font-bold text-emerald-400">{apText("+0.002 APXN Points/sec")}</p>
              <a href={DOWNLOAD_PATH} onClick={downloadLogo} download="APXN-logo.png" className="mt-3 block w-full rounded-xl bg-violet-700 px-3 py-3 text-sm font-black text-white">{apText("⬇ Download APXN Logo")}</a>
              <a href={LOGO_PATH} target="_blank" rel="noopener noreferrer" onClick={openLogo} className="mt-2 block text-xs font-semibold text-violet-300 underline">{apText("Open logo in browser")}</a>
              {downloadMessage && <p className="mt-2 text-xs text-violet-200" role="status">{apText(downloadMessage)}</p>}
              <p className="mt-2 text-xs leading-relaxed text-slate-300">{apText("Download the logo and set it as your Telegram profile picture. If the download is unavailable, open the logo in your browser and save it there.")}</p>
              <p className="mt-2 text-xs text-slate-300">{apText("Keep the logo as your current visible Telegram photo. The boost requires verification every 24 hours. A confirmed different photo revokes conditional photo rewards only; unavailable or unclear photos pause the boost after expiry.")}</p>
              <button type="button" disabled={ambassador.busy || !isDataLoaded || ambassador.status?.photoUnavailable || !ambassador.status?.photo} onClick={() => void ambassador.load(false, true)} className="mt-3 w-full rounded-xl bg-emerald-700 p-3 text-sm font-black disabled:opacity-50">{ambassador.busy ? apText('Verifying…') : ambassador.photoActive ? apText('Verify APXN Photo') : apText('Verify & Activate Photo Boost')}</button>
              {ambassador.photoActive && <p className="mt-2 text-xs font-bold text-emerald-400">{apText("PHOTO BOOST ACTIVE")}</p>}
              {ambassador.status?.photo?.rewardEverGranted && <p className="mt-2 text-xs text-emerald-300">{apText("Photo conditional points:") + " "}{Number(ambassador.status.photo.credited || 0).toFixed(4)}</p>}
              {ambassador.photoMessage && <p className="mt-2 text-xs text-slate-200" role="status">{ambassador.photoMessage}</p>}
              {(!ambassador.status?.photo || ambassador.status?.photoUnavailable) && <p className="mt-2 text-xs text-amber-300">{apText("Photo service unavailable. Reopen this window to refresh.")}</p>}
            </section>
          </div>
        </div>, document.body
      )}
    </>
  );
}
// APXN AMBASSADOR UPDATE - END OF FILE
