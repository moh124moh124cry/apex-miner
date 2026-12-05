'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { APXN_LANGUAGES, APXN_RTL } from './locales';

const preferenceKey = 'apxn.ui-language.v1';
const supported = new Set(APXN_LANGUAGES.map(([code]) => code));
const subscribers = new Set();
const dictionaries = new Map([['en', Object.freeze({})]]);
let current = 'en';
let intent = 0;
let loadedPreference = false;
const subscribe = callback => {
  subscribers.add(callback);
  return () => subscribers.delete(callback);
};
const getLanguage = () => current;
const english = () => 'en';
const normalized = text => text.replace(/\s+/g, ' ').trim();

export function apText(text) {
  if (current === 'en' || typeof text !== 'string' || !text || text.length > 2048) return text;
  const dictionary = dictionaries.get(current);
  if (!dictionary) return text;
  const key = normalized(text);
  return Object.hasOwn(dictionary, key) ? dictionary[key] : text;
}

export function apFormat(key, args, englishText) {
  const candidate = apText(key);
  const template = candidate === key ? englishText : candidate;
  return template.replace(/\{v(\d+)\}/g, (match, index) =>
    Number(index) < args.length ? String(args[index]) : match);
}

export async function setAPXNLanguage(code) {
  if (!supported.has(code)) throw new Error('Unsupported language');
  const selected = ++intent;
  if (!dictionaries.has(code)) {
    const response = await fetch('/i18n/' + code + '.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error('Language unavailable');
    const dictionary = await response.json();
    if (!dictionary || Array.isArray(dictionary) ||
        typeof dictionary !== 'object' || typeof dictionary['Choose language'] !== 'string') {
      throw new Error('Language unavailable');
    }
    dictionaries.set(code, Object.freeze(dictionary));
  }
  if (selected !== intent) return;
  if (typeof window === 'undefined') return;
  const changed = current !== code;
  current = code;
  document.documentElement.lang = code;
  document.documentElement.dir = APXN_RTL.has(code) ? 'rtl' : 'ltr';
  window.apxnUiText = apText;
  window.apxnUiFormat = apFormat;
  try { window.localStorage.setItem(preferenceKey, code); } catch {}
  if (!changed) return;
  subscribers.forEach(callback => callback());
  window.dispatchEvent(new Event('apxn-language-changed'));
}

export function useAPXNLanguage() {
  const language = useSyncExternalStore(subscribe, getLanguage, english);
  useEffect(() => {
    if (loadedPreference) return;
    loadedPreference = true;
    let saved = 'en';
    try { saved = window.localStorage.getItem(preferenceKey) || 'en'; } catch {}
    void setAPXNLanguage(supported.has(saved) ? saved : 'en').catch(() => {});
  }, []);
  return language;
}

export function useLanguageSelect() {
  const language = useAPXNLanguage();
  const [pending, setPending] = useState('');
  const [failed, setFailed] = useState(false);
  async function select(code) {
    setPending(code);
    setFailed(false);
    try { await setAPXNLanguage(code); }
    catch { setFailed(true); }
    finally { setPending(''); }
  }
  return { language, pending, failed, select };
}
