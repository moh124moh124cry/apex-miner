'use client';

import { useState, useEffect, useRef } from 'react';

const logo = '/logo2.png';
const money = value => value.toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:2});

export default function CompactProfile({
  apText:t, firstName, kycMiningBalance, kycVP, kycLevel, badge, close, kycTest,
  potential, reserved, savedBscWallet:address, walletVerified, bscWalletInput,
  setBscWalletInput, bscWalletLoading:busy, bscWalletLoaded:loaded, bscWalletCanEdit,
  bscWalletNextEditDate, bscWalletMessage, saveBscWallet, loadBscWallet,
}) {
  const info = useRef(null);
  const reservedOnly = !badge && reserved;
  // The existing first-drop reservation is 100 APXN. It never stacks with the badge potential.
  const amount = reservedOnly ? 100 : badge && Number.isFinite(potential) && potential > 0 ? potential : 0;
  const [editing,setEditing] = useState(false);
  const [copyStatus,setCopyStatus] = useState('');
  useEffect(()=>{setEditing(false);setCopyStatus('')},[address,bscWalletCanEdit]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopyStatus(t('Copied!'));
    } catch {
      setCopyStatus(t('Copy failed'));
    }
  }
  return <div id="apxn-compact" role="dialog" aria-modal="true" aria-label={t('APXN Wallet').toUpperCase()}
    onKeyDown={e=>{if(e.key==='Escape' && !info.current?.open)close()}}>
    <style>{css}</style>
    <div className="cp-body">
      <header className="cp-row">
        <button autoFocus onClick={close} aria-label={t('Close')}>←</button>
        <img src={logo} alt="" width="32"/><strong>{t('APXN Wallet').toUpperCase()}</strong>
        <svg width="27" height="27" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M20 7H5a2 2 0 0 1 0-4h13v4M3 5v14q0 2 2 2h15V7"/><path d="M21 12h-5v4h5z"/></svg>
      </header>
      <section className="cp-row cp-member">
        <img src={logo} alt="APXN" style={{width:'21%'}}/>
        <div style={{flex:1,borderInlineStart:'1px solid #758abc',paddingInlineStart:10}}>
          <div className="cp-row"><strong style={{flex:1,fontSize:20}}>{firstName && firstName!=='Unknown'?firstName:'APXN'}</strong>
            {kycTest && <b className="cp-tag">TEST MODE</b>}</div>
          <b style={{color:'#c5cff4'}}>APXN MEMBER</b>
          {badge && <div className="cp-row" style={{color:'#83ff6a',fontWeight:800}}>
            <img src="https://apxn.network/apxn-early-access-badge.png" width="30" alt=""/>EARLY ACCESS</div>}
          <div className="cp-row" style={{marginTop:5}}>
            <b className="cp-tag cp-gold">{badge?'PREMIUM PARTNER':'PARTNER'}</b>
            <b className="cp-tag cp-green">✓ MEMBERSHIP COMPLETED</b>
          </div>
        </div>
      </section>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}}>
        {[[kycMiningBalance,kycTest?'TEST MINING BALANCE':'MINING BALANCE','⛏'],[kycVP,'VERIFIED POINTS','✅']].map(([value,label,icon],i)=>
          <section key={label} style={{borderColor:i?'#bc7aff':'#22c2ff',background:i?'linear-gradient(135deg,#301955,#0a1333)':'linear-gradient(135deg,#072958,#07132c)'}}>
            <div className="cp-row" style={{fontWeight:800,color:'#d3ddff',letterSpacing:0.6}}><span aria-hidden="true" style={{fontSize:22}}>{icon}</span>{t(label)}</div>
            <strong dir="ltr" className="cp-num" style={money(value).length>10?{fontSize:17}:undefined}>{money(value)}</strong>
            <b style={{color:'#c8beff'}}>APXN Points</b>
          </section>)}
      </div>
      <section aria-label={t('Levels based on verified APXN Points')} dir="ltr" className="cp-levels">
        {[1,2,3,4,5,6,7].map(n=><b key={n} aria-current={n===kycLevel?'step':undefined}>L{n}</b>)}
      </section>
      {amount > 0 && <>
        <section style={{borderColor:'#ffcf49'}}>
          <div className="cp-row">
            <span style={{fontSize:32}} aria-hidden="true">🪂</span>
            <div style={{flex:1}}><b>{t(reservedOnly?'AIRDROP 1 · RESERVED':'Potential Airdrop')}</b>
              <strong className="cp-num" style={{color:'#ffda46'}}>{amount.toLocaleString('en-US')} APXN</strong>
              <span className="cp-info">{t('Eligibility required · Claims closed')}</span>
            </div>
            <button type="button" aria-haspopup="dialog" onClick={()=>info.current?.showModal()}>{t('CLAIM')}</button>
          </div>
          <dialog ref={info} aria-labelledby="apxn-claim-title">
            <strong id="apxn-claim-title">APXN Airdrop</strong>
            <p>APXN Airdrop claims are planned for Q2 2027, in accordance with the official Roadmap and Whitepaper. Exact dates and eligibility requirements will be announced. Claims are not open yet.</p>
            <div className="cp-row">
              <a href="https://apxn.network/#roadmap" target="_blank" rel="noopener noreferrer">Roadmap</a>
              <a href="https://apxn.network/#token" target="_blank" rel="noopener noreferrer">Whitepaper</a>
              <button type="button" onClick={()=>info.current?.close()}>{t('Close')}</button>
            </div>
          </dialog>
        </section>
        <section style={{fontSize:11,padding:8,textAlign:'center'}}>
          {t('Listing target')} <b style={{color:'#ffdd59'}}>$0.30 / APXN</b> · {t('Illustrative value')} <b style={{color:'#ffdd59'}}>${(amount*0.30).toLocaleString('en-US',{maximumFractionDigits:2})} USD</b>
          <p>{t('Not guaranteed · No tokens credited')}</p>
        </section>
      </>}
      <section id="preview-wallet" aria-label={t('BSC Wallet Address')}>
        <strong style={{fontSize:15}}>🔗 {t('BSC Wallet Address')}</strong>
        {loaded && address && <div className="cp-row" style={{marginTop:4,flexWrap:'wrap'}}>
          <div style={{flex:'1 1 125px'}}>
            <b style={{color:'#78fabc'}}>{walletVerified?t('✓ Address registered'):t('Saved BSC Wallet:')}</b>
            <div className="cp-row"><code dir="ltr">{address.slice(0,6)}…{address.slice(-4)}</code>
              <button className="cp-copy" onClick={copy} aria-label={t('Copy wallet address')}>⧉</button></div>
            <span role="status">{copyStatus}</span>
          </div>
          {!editing && <button disabled={busy||!bscWalletCanEdit} onClick={()=>setEditing(true)}>{t('✏️ EDIT WALLET')}</button>}
        </div>}
        {loaded && (!address || editing) && <form onSubmit={e=>{e.preventDefault();void saveBscWallet(address?'edit':'save')}}>
          <label htmlFor="apxn-bsc-address">{t('Your BSC Wallet Address')}</label>
          <input autoFocus id="apxn-bsc-address" dir="ltr" disabled={busy} autoComplete="off" spellCheck={false}
            placeholder={t('Paste your personal BSC address (0x...)')} value={bscWalletInput} onChange={e=>setBscWalletInput(e.target.value)}/>
          <button disabled={busy}>{t('SAVE WALLET')}</button>
          {editing && <button type="button" disabled={busy} onClick={()=>{setEditing(false);setBscWalletInput('')}}>{t('Cancel')}</button>}
        </form>}
        {busy && <p role="status">{t('Please wait...')}</p>}
        {!loaded && !busy && <button onClick={loadBscWallet}>{t('Retry wallet check')}</button>}
        {address && !bscWalletCanEdit && bscWalletNextEditDate ?
          <p>{t('Next available wallet edit:')} {bscWalletNextEditDate}</p> :
          (editing || !address) && <p>{t('You can change your saved wallet address once per calendar month.')}</p>}
        {bscWalletMessage && <p role="status" style={{color:'#ffda64'}}>{t(bscWalletMessage)}</p>}
      </section>
      <details><summary>{t('⚠️ Important Wallet Notice')}</summary>
        <p>{t('You can change your saved wallet address once per calendar month.')}</p>
        <p>{t("Save your personal BNB Smart Chain (BEP-20) address for future APXN airdrop claims.")}</p>
        <p>{t("✅ Use only a personal BSC (BEP-20) address from a self-custody wallet that you own and control.")}</p>
        <p>{t("❌ Do not use deposit addresses from centralized exchanges or trading platforms.")}</p>
        <p>{t("🔐 Never share your recovery phrase or private key.")}</p>
        <p>{t("APXN Wallet Verified confirms that your BSC address is registered to your Telegram account. It does not prove blockchain wallet ownership or guarantee airdrop eligibility.")}</p>
      </details>
    </div>
  </div>
}

const css = `
#apxn-compact{position:fixed;inset:0;z-index:240;overflow:auto;overscroll-behavior:contain;background:linear-gradient(115deg,#020d24,#131234);color:white;font-size:12px;line-height:1.32;overflow-wrap:anywhere}
#apxn-compact *{min-width:0}
#apxn-compact .cp-body{display:grid;gap:8px;max-width:480px;margin:auto;padding:6px 10px max(24px,env(safe-area-inset-bottom))}
#apxn-compact .cp-row{display:flex;align-items:center;gap:8px}
#apxn-compact header{justify-content:center;font-size:clamp(15px,5vw,20px)}
#apxn-compact section,#apxn-compact details{background:linear-gradient(120deg,#081c41,#101339);border:1px solid #5175c1;border-radius:15px;padding:10px}
#apxn-compact header img,#apxn-compact .cp-member>img{border-radius:50%}
#apxn-compact .cp-member{background:linear-gradient(120deg,#051937,#18103c) padding-box,linear-gradient(115deg,#00caff,#d45cff) border-box;border:1.5px solid transparent}
#apxn-compact .cp-tag{font-size:10px;border:1px solid #c089ff;background:#291552;text-align:center;padding:4px 7px;border-radius:10px}
#apxn-compact .cp-gold{color:#ffe365;border-color:#ffcc33;background:#392604}
#apxn-compact .cp-green{color:#a6ffcb;border-color:#56dc92;background:#063827}
#apxn-compact .cp-num{display:block;font-size:clamp(19px,6vw,26px);font-variant-numeric:tabular-nums;margin:3px 0}
#apxn-compact .cp-levels{display:grid;grid-template-columns:repeat(7,1fr);gap:5px;padding:8px}
#apxn-compact .cp-levels b{border:1px solid #4d6799;padding:8px 0;border-radius:9px;background:#060d24;text-align:center}
#apxn-compact .cp-levels [aria-current]{background:#116633;border-color:#80ff94;box-shadow:0 0 10px #33ff6655}
#apxn-compact button{cursor:pointer;min-height:44px;min-width:44px}
#apxn-compact section>div>button,#apxn-compact form button{padding:7px 11px;background:#512394;border:1px solid #9764ef;border-radius:11px;font-weight:bold}
#apxn-compact button:disabled{background:#363853;color:#d6d9ed;border-color:#676886;cursor:default}
#apxn-compact .cp-copy,#apxn-compact header button{font-size:22px}
#apxn-compact .cp-info{color:#a6daff;display:block;font-size:11px;text-align:start}
#apxn-compact p{margin-top:4px;color:#ccdaf7}
#apxn-compact dialog{margin:auto;width:min(90vw,360px);padding:18px;border:1px solid #7797ec;border-radius:16px;color:white;background:#0c173a;font-size:14px;line-height:1.55}
#apxn-compact dialog::backdrop{background:#020617cc}
#apxn-compact dialog .cp-row{justify-content:space-between;flex-wrap:wrap;margin-top:12px}
#apxn-compact dialog a{color:#89dfff;text-decoration:underline;padding-block:12px}
#apxn-compact dialog button{padding:0 14px;border-radius:10px;background:#5730b1}
#apxn-compact summary{cursor:pointer;font-weight:bold;font-size:14px;padding:13px}
#apxn-compact details{padding:0 9px 5px}
#apxn-compact input{display:block;width:100%;font-size:16px;border:1px solid #7797ec;background:#060e25;color:white;border-radius:9px;padding:10px;margin:6px 0}
#apxn-compact :focus-visible{outline:2px solid #ffe478;outline-offset:1px}
`;
