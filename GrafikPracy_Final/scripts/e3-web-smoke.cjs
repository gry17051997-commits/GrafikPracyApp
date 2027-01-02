// E3 smoke test against the actual Expo web export. Network is isolated.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');

const origin = 'http://127.0.0.1:8765';
const evidence = process.env.E3_EVIDENCE;
const longName = 'Testowy Pracownik Bardzo Długie Nazwisko';
const config = { hours: 10, rotation: 'P', warehouse: 'SP3' };
const monday = new Date();
monday.setHours(12, 0, 0, 0);
monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
const weekKey = monday.toISOString().slice(0, 10);
const week = Array.from({length: 7}, (_, dayIndex) => ({
  dayIndex, warehouse: 'SP3', shifts: [1, 2].map(shift => ({
    id: dayIndex + '-' + shift, shift, warehouse: 'SP3',
    person: dayIndex === 0 && shift === 1 ? 'E3' : null,
    manual: true, locked: false
  }))
}));
fs.mkdirSync(evidence, { recursive: true });

async function within(page, locator, label) {
  await locator.waitFor({ state: 'visible', timeout: 20000 });
  await locator.scrollIntoViewIfNeeded();
  const b = await locator.boundingBox();
  const viewport = page.viewportSize();
  assert.ok(b && b.width > 0 && b.height > 0 &&
    b.x >= -1 && b.x + b.width <= viewport.width + 1 &&
    b.y >= -1 && b.y + b.height <= viewport.height + 1,
    label + ': outside the viewport: ' + JSON.stringify(b));
}

// Exercise the exact stylesheet injected by Deploy Web; ordinary Expo exports
// used in this isolated E3 fixture may not yet contain that production step.
async function viewportShell(page, nav, cards, width, height) {
  await page.setViewportSize({width,height});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const measured=await page.evaluate(()=>{
    const root=document.getElementById('root'),shell=root?.firstElementChild,doc=document.scrollingElement;
    const rect=node=>{
      const r=node.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};
    };
    return {
      visualWidth:window.visualViewport?.width??window.innerWidth,visualHeight:window.visualViewport?.height??window.innerHeight,
      root:root&&rect(root),shell:shell&&rect(shell),
      scroll:{width:doc.scrollWidth,height:doc.scrollHeight,clientWidth:doc.clientWidth,clientHeight:doc.clientHeight,top:doc.scrollTop,left:doc.scrollLeft},
      body:{width:document.body.scrollWidth,height:document.body.scrollHeight,clientWidth:document.body.clientWidth,clientHeight:document.body.clientHeight,top:document.body.scrollTop}
    };
  });
  const label=width+'x'+height+' '+JSON.stringify(measured);
  const near=(a,b,tolerance=2)=>Math.abs(a-b)<=tolerance;
  assert.ok(measured.root&&measured.shell,'root shell missing '+label);
  assert.ok(near(measured.root.top,0)&&near(measured.root.bottom,measured.visualHeight),'root not filling the visible viewport '+label);
  assert.ok(near(measured.root.width,measured.visualWidth),'root width overflow/gutter '+label);
  assert.ok(measured.scroll.width<=measured.scroll.clientWidth+2&&measured.scroll.height<=measured.scroll.clientHeight+2&&
    measured.scroll.top===0&&measured.scroll.left===0,'document scrolls instead of the app '+label);
  assert.ok(measured.body.width<=measured.body.clientWidth+2&&measured.body.height<=measured.body.clientHeight+2&&measured.body.top===0,'body has an extra scrollbar '+label);
  const intendedWidth=width>=701?Math.min(measured.root.width,960):measured.root.width;
  assert.ok(near(measured.shell.width,intendedWidth)&&near(measured.shell.left,(measured.root.width-intendedWidth)/2),'shell width/desktop centering '+label);
  const navBox=await nav.boundingBox();
  assert.ok(navBox&&navBox.y>=0&&navBox.x>=0&&navBox.x+navBox.width<=measured.visualWidth+2&&
    navBox.y+navBox.height<=measured.visualHeight+2&&navBox.y+navBox.height>=measured.visualHeight-36,'bottom navigation detached from visible bottom '+label);
  // A short viewport must still permit scrolling the content, not the page.
  if(height===540){
    const inner=await cards.first().evaluate(el=>{
      for(let node=el.parentElement;node&&node.id!=='root';node=node.parentElement){
        if(!/^(auto|scroll)$/.test(getComputedStyle(node).overflowY)||node.scrollHeight<=node.clientHeight+4)continue;
        const old=node.scrollTop;node.scrollTop=node.scrollHeight;const reached=node.scrollTop;node.scrollTop=old;
        return {height:node.clientHeight,content:node.scrollHeight,reached};
      }
      return null;
    });
    assert.ok(inner&&inner.reached>0,'summary lost its inner scroll region '+label);
  }
  assert.equal(await nav.getAttribute('aria-pressed'),'true','resize changed selected summary tab');
  console.log('E3 web viewport '+width+'x'+height+' root/footer/single-scroll PASS');
}

async function setup(browser, width, admin) {
  const context = await browser.newContext({ viewport: { width, height: admin ? 800 : 340 }, timezoneId: 'UTC', serviceWorkers: 'block' });
  // Do not allow service workers or any requests to reach the real API.
  // Route the entire external network, including update checks and map requests.
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (!url.pathname.startsWith('/api/')) return route.abort();
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'access-control-allow-headers': 'authorization,content-type',
      'content-type': 'application/json',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (url.pathname === '/api/me') {
      return route.fulfill({ status: admin ? 200 : 401, headers, json: admin
        ? { user: { uid: 'e3-admin', id: 'e3-admin', role: 'admin', email: 'e3@example.invalid' } }
        : { error: 'UNAUTHORIZED' } });
    }
    // #210: a confirmed server fixture is now required; stored local drafts
    // must not masquerade as an authoritative schedule.
    if (admin && route.request().method() === 'GET') {
      const shiftMap = Object.fromEntries(week.flatMap((day, di) => day.shifts.map((shift, si) => {
        const date = new Date(monday); date.setDate(monday.getDate() + di);
        return ['shift_' + date.toISOString().slice(0, 10) + '_' + (si + 1), shift];
      })));
      if (url.pathname === '/api/store/schedules') return route.fulfill({ status: 200, headers, json: { docs: [{id: weekKey, weekId: weekKey, shifts: shiftMap, config, _revision: 1}] } });
      if (url.pathname === '/api/store/schedules/' + weekKey) return route.fulfill({ status: 200, headers, json: { exists: true, id: weekKey, revision: 1, data: { weekId: weekKey, shifts: shiftMap, config } } });
      if (url.pathname === '/api/store/settings/main') return route.fulfill({ status: 200, headers, json: { exists: true, id: 'main', revision: 1, data: {...config, customPeople:{E3:{name:longName,color:'#4f8cff'}}, autoGenerateWeeks:false} } });
      if (url.pathname === '/api/kamag/unavailability') return route.fulfill({ status: 200, headers, json: { unavailable: [] } });
    }
    const isDoc = /\/api\/store\/[^/]+\/[^/]+$/.test(url.pathname);
    return route.fulfill({ status: 200, headers, json: isDoc ? { exists: false } : { docs: [], vehicles: [], trips: [] } });
  });
  if (admin) await context.addInitScript(({ weekKey, week, config, longName }) => {
    localStorage.setItem('grafik-pracy-v5', JSON.stringify({
      ...config, weeks: { [weekKey]: week }, weekConfigs: { [weekKey]: config },
      customPeople: { E3: { name: longName, color: '#4f8cff' } }, autoGenerateWeeks: false
    }));
  }, { weekKey, week, config, longName });
  const page = await context.newPage();
  const runtimeErrors = [];
  page.on('pageerror', err => runtimeErrors.push(err.message));
  return { context, page, runtimeErrors };
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [320, 375]) {
      const guest = await setup(browser, width, false);
      try {
        const {page} = guest;
        await page.goto(origin);
        await within(page, page.getByLabel('E-mail'), 'email');
        await page.getByLabel('Hasło').fill('fixture-only');
        await within(page, page.getByText('ZALOGUJ SIĘ', {exact: true}), 'login');
        await within(page, page.getByText('UTWÓRZ KONTO PRACOWNIKA', {exact: true}), 'register');
        const action = page.getByRole('button', {name: /KONTYNUUJ JAKO GOŚĆ/});
        await within(page, action, 'guest action at short viewport');
        const card = await page.getByTestId('login-card').evaluate(el => ({
          height: el.clientHeight, content: el.scrollHeight
        }));
        assert.ok(card.height > 0 && card.content <= card.height + 1,
          'Login controls overflow the card at ' + width + 'px: ' + JSON.stringify(card));
        await page.screenshot({path: evidence + '/web-login-' + width + '.png'});
        await action.click();
        await page.setViewportSize({width, height: 800});
        await within(page, page.getByRole('button', {name: 'Mój tydzień', exact: true}), 'guest nav');
        await page.getByRole('button', {name: 'Mój tydzień', exact: true}).click();
        await page.getByText('Podsumowanie tygodnia', {exact: true}).waitFor();
        assert.equal(await page.getByRole('button', {name: 'Wszyscy', exact: true}).count(), 0, 'guest must not see admin filters');
        assert.deepEqual(guest.runtimeErrors, []);
      } finally { await guest.context.close(); }

      const admin = await setup(browser, width, true);
      try {
        const {page} = admin;
        await page.goto(origin);
        const summary = page.getByRole('button', {name: 'Mój tydzień', exact: true});
        await within(page, summary, 'admin nav');
        await summary.click();
        const all = page.getByRole('button', {name: 'Wszyscy', exact: true});
        const person = page.getByRole('button', {name: longName, exact: true});
        await within(page, all, 'all filter');
        await within(page, person, 'long name filter');
        const cards = page.getByText('ZMIAN', {exact: true});
        await cards.nth(3).waitFor({state: 'attached'});
        assert.equal(await cards.count(), 4, 'four summary cards expected');
        const before = await cards.locator('xpath=..').allInnerTexts();
        await person.click();
        await cards.nth(1).waitFor({state: 'detached'});
        await page.screenshot({path: evidence + '/web-selected-' + width + '.png'});
        assert.equal(await person.getAttribute('aria-pressed'), 'true', 'web selected filter attribute');
        assert.equal(await all.getAttribute('aria-pressed'), 'false');
        assert.equal(await cards.count(), 1);
        assert.match((await cards.locator('xpath=..').allInnerTexts())[0], /1\s*ZMIAN/);
        await page.screenshot({path: evidence + '/web-summary-' + width + '.png'});
        await all.click();
        await cards.nth(3).waitFor({state: 'attached'});
        assert.equal(await all.getAttribute('aria-pressed'), 'true');
        assert.equal(await person.getAttribute('aria-pressed'), 'false');
        assert.deepEqual(await cards.locator('xpath=..').allInnerTexts(), before, 'all -> person -> all changes totals');
        const stored = await page.evaluate(key => JSON.parse(localStorage.getItem('grafik-pracy-v5')).weeks[key], weekKey);
        assert.deepEqual(stored, week, 'filter must not mutate the fixture schedule');
        if(width===320){
          const css=fs.readFileSync(require('node:path').resolve(__dirname,'../web-mobile.css'),'utf8');
          // Use the ordinary spelling of the marker injected by Deploy Web.
          const deployedCss=page.locator('style#grafik-pracy-mobile');
          if(await deployedCss.count()){
            assert.equal((await deployedCss.textContent()).trim(),css.trim(),'fixture loaded a different injected stylesheet');
          }else{
            await page.addStyleTag({content:css});
          }
          // Resize simulates the usable viewport changing; not actual browser toolbar/device hardware.
          for(const viewportWidth of [320,360,393,1024]){
            for(const viewportHeight of [540,800])await viewportShell(page,summary,cards,viewportWidth,viewportHeight);
            if(viewportWidth===393||viewportWidth===1024)await page.screenshot({path:evidence+'/web-viewport-'+viewportWidth+'.png'});
          }
          await page.setViewportSize({width,height:800});
          assert.deepEqual(await cards.locator('xpath=..').allInnerTexts(),before,'viewport resize mutated summary totals');
        }
        assert.deepEqual(admin.runtimeErrors, []);
      } finally { await admin.context.close(); }
      console.log('E3 web ' + width + 'px: login, nav, filters and schedule fixture PASS');
    }
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
