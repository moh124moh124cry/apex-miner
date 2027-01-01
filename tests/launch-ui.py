"""Run only against a local build with dummy env, using Chromium and Playwright."""
from playwright.sync_api import sync_playwright
from datetime import datetime, timezone, timedelta
from urllib.parse import urlparse
import shutil

base='http://127.0.0.1:8884/'
now=datetime.now(timezone.utc)
iso=lambda days:(now+timedelta(days=days)).isoformat()
state={'eligible':False,'test':False,'outcome':'closed','serverNow':iso(0)}
orders=[]
errors=[]
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=shutil.which('chromium'),args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':390,'height':760},service_workers='block')
    page.set_default_timeout(12000)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script("""window.Telegram={WebApp:{initData:'fixture',ready(){},expand(){},
        openInvoice(link,callback){window.mockInvoice=callback;window.invoiceCount=(window.invoiceCount||0)+1}}}""")
    def route(r):
        url=r.request.url
        if not url.startswith(base):return r.abort()
        path=urlparse(url).path
        if r.request.method=='GET' and (not path.startswith('/api/') or path=='/api/apxn-december-badge'):
            return r.continue_()
        if path=='/api/bootstrap':
            return r.fulfill(json={'success':True,'telegram':{'id':123,'firstName':'Local'},'exists':True,
                'user':{'balance':80000,'miningRate':0.00025,'lastClaim':iso(-1),'miningSessionEndsAt':iso(-1)}})
        if path=='/api/kyc-preview':return r.fulfill(json={'eligible':False})
        if path=='/api/kyc-membership':
            assert r.request.post_data_json['action']=='status'
            return r.fulfill(json=state)
        if path=='/api/stars/kyc/invoice':
            orders.append(r.request.post_data_json)
            return r.fulfill(json={'success':True,'stage':12,'stars':80,'invoiceLink':'mock:kyc'})
        if path=='/api/apxn-december-badge':
            assert r.request.post_data_json.get('action')!='invoice'
            return r.fulfill(json={'success':True,'hasBadge':False,'market':{'opened':False,'checkoutReady':False,'available':1}})
        return r.fulfill(json={'success':False})
    page.route('**/*',route)
    page.goto(base,wait_until='domcontentloaded')
    tab=lambda name:page.locator('[data-apxn-tab='+name+']').click()
    def visible(text):page.get_by_text(text,exact=True).first.wait_for()
    page.locator('[data-apxn-coin]').wait_for()
    page.wait_for_timeout(1500)
    page.locator('#apxn-december-market-host button').click()
    buy=page.locator('button').filter(has_text='BUY BADGE')
    buy.wait_for()
    assert buy.is_disabled()
    page.reload(wait_until='domcontentloaded')
    page.locator('[data-apxn-coin]').wait_for()
    page.wait_for_timeout(1200)
    tab('boosts')
    genesis=page.locator('div.relative').filter(has=page.get_by_text('Genesis Rig',exact=True)).last.locator('button').last
    genesis.wait_for()
    assert genesis.is_disabled()
    state.update(outcome='not_invited')
    def refresh():
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        page.wait_for_timeout(500)
    refresh()
    visible('Locked')
    assert genesis.is_disabled()
    state.update(eligible=True,outcome='ok',stages=[1,2,5,6,9],acceptedAt=iso(-1),expiresAt=iso(-0.1),quotes={'12':80},miningBalance=80000)
    refresh()
    visible('Invitation expired.')
    assert genesis.is_disabled()
    state.update(expiresAt=iso(6))
    refresh()
    assert genesis.is_enabled()
    genesis.click()
    page.wait_for_function('window.invoiceCount===1')
    assert genesis.is_disabled() and orders==[{'stage':12,'initData':'fixture','quotedStars':80}]
    state.update(completedAt=iso(0),weekly={'days':7,'due':iso(7)},convertedPoints=32000,verifiedPoints=52000,miningBalance=48000,
                 speedStage=12,speedUntil=iso(30),firstSpeedEndsAt=iso(30),stages=[1,2,5,6,9,12],quotes={},conversionPercent=40)
    page.evaluate("window.mockInvoice('paid')")
    visible('Congratulations! You have successfully completed KYC Membership & Loyalty.')
    assert genesis.is_disabled()
    visible('40% converted: 32,000')
    visible('APXN Level: L2')
    visible('✓ 7/7')
    panel=page.locator('section').filter(has_text='Every 7 days, remaining mining points').last
    assert panel.locator('td').all_text_contents()==['','30%','15%','15%','5%']
    for width in (320,360,390,430):
        page.set_viewport_size({'width':width,'height':740})
        assert panel.evaluate('(e)=>e.scrollWidth<=e.clientWidth')
    state.update(weekly={'days':0,'due':iso(14)},miningBalance=40800,verifiedPoints=59200)
    refresh()
    visible('✓ 0/7')
    visible('40% converted: 32,000')
    visible('APXN Level: L2')
    tab('mine')
    page.wait_for_function("document.querySelector('[data-apxn-devnet]').parentNode.nextElementSibling.querySelector('h2').innerText.includes('40800.0000')")
    tab('boosts')
    for points,level in [(20000,1),(50000,2),(100000,3),(150000,4),(250000,5),(350000,6),(500000,6),(500001,7)]:
        state.update(verifiedPoints=points,conversionPercent=50,badgeActive=True,convertedPoints=40000)
        refresh()
        visible(f'APXN Level: L{level}')
        visible('50% converted: 40,000')
    assert not errors,errors
    print('Local Mine, disabled badge shop, closed/not invited, expired stage, pending modal, quoted price, refreshed conversion OK')
    browser.close()
