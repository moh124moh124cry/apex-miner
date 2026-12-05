'use client';

import { apText, useLanguageSelect } from './client';
import { APXN_LANGUAGES } from './locales';

export default function LanguagePicker() {
  const { language, pending, failed, select } = useLanguageSelect();
  return <div className="relative z-30 flex h-[38px] w-[35px] shrink-0 items-center justify-center rounded-[10px] border border-indigo-300 bg-gradient-to-br from-blue-600 to-violet-700 text-white focus-within:ring-2 focus-within:ring-cyan-300"
    title={apText('Choose language')} aria-busy={Boolean(pending)}>
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.65" aria-hidden="true">
      <circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>
    </svg>
    <select
      aria-label={apText('Choose language')} value={pending || language}
      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      onChange={event => { void select(event.target.value); }} disabled={Boolean(pending)}
    >
      {APXN_LANGUAGES.map(([code, name]) =>
        <option key={code} lang={code} dir="auto" value={code}>{name}</option>
      )}
    </select>
    {(pending || failed) && <span role="status" dir="auto" className={failed ? 'absolute top-full mt-1 w-44 rounded-lg bg-slate-950 p-2 text-xs text-amber-300 shadow-lg' : 'sr-only'}>
      {failed ? apText('Unable to load this language. Please try again.') : apText('Loading…')}
    </span>}
  </div>;
}
