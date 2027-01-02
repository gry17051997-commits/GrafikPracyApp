// NEVER MERGE, actual Expo web bundle with all external network intercepted.
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright');
const origin='http://127.0.0.1:8765',evidence=process.env.MOJE_WEB_EVIDENCE,asset=process.env.MOJE_ASSET;
const synthetic='https://moje-fixture.invalid',token='fixture-only-moje-visual',email='fixture@example.invalid',password='fixture-only';
fs.mkdirSync(evidence,{recursive:true});
const times={s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'},person='E_fixturea';
const customPeople={[person]:{name:'FIXTURE A',color:'#315b87'}};
const config={hours:12,times,rotation:'P',warehouse:'SP3',autoGenerateWeeks:false};
const now=new Date();now.setUTCHours(12,0,0,0);now.setUTCDate(now.getUTCDate()-(now.getUTCDay()+6)%7);
const weekKey=now.toISOString().slice(0,10);
function shiftMap(key){
 const out={};for(let i=0;i<7;i++){const date=new Date(key+'T12:00:00Z');date.setUTCDate(date.getUTCDate()+i);for(const shift of [1,2])out['shift_'+date.toISOString().slice(0,10)+'_'+shift]={shift,person:shift===1?person:null,warehouse:'SP3',manual:true,locked:false}}return out;
}
const rect=b=>[Math.floor(b.x),Math.floor(b.y),Math.ceil(b.x+b.width),Math.ceil(b.y+b.height)];
const button=(page,label)=>page.getByRole('button',{name:label,exact:true});
async function clickNav(page,label){
 const b=button(page,label);await b.waitFor({state:'visible',timeout:30000});await b.click();
 await page.waitForFunction(el=>el.getAttribute('aria-pressed')==='true'||el.getAttribute('aria-selected')==='true',await b.elementHandle());
}
async function capture(page,name){const filename=path.join(evidence,name+'.png');await page.screenshot({path:filename,animations:'disabled'});return filename}
function pixel(file,args){return execFileSync('python3',[path.join(__dirname,'qa-moje-pixels.py'),asset,file,...args],{encoding:'utf8'}).trim()}
async function setup(browser,width,role){
 const context=await browser.newContext({viewport:{width,height:800},deviceScaleFactor:1,timezoneId:'UTC',serviceWorkers:'block'});
 const actualRole=role==='unlinked'?'employee':role,uid='fixture-'+role,user={uid,id:uid,role:actualRole,email,disabled:false,personKey:['admin','employee'].includes(role)?person:null,displayName:'Fixture '+role};
 const hits=[],violations=[],errors=[];
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname,m=req.method();
  if(u.origin===origin)return route.continue();
  if(u.origin!==synthetic||!p.startsWith('/api/'))return route.abort();
  const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'authorization,content-type,cache-control','content-type':'application/json','cache-control':'no-store'};
  const reply=(status,json)=>route.fulfill({status,headers,json});
  if(m==='OPTIONS')return route.fulfill({status:204,headers});
  hits.push([m,p]);
  if(p==='/api/auth/login'&&m==='POST'){
   assert.deepEqual(req.postDataJSON(),{email,password});return reply(200,{token,user});
  }
  if(m!=='GET'){violations.push([m,p]);return reply(403,{error:'FIXTURE_READ_ONLY'});}
  if(p==='/api/me')return role==='guest'?reply(401,{error:'UNAUTHORIZED'}):reply(200,{user});
  if(req.headers().authorization!=='Bearer '+token&&role!=='guest')return reply(401,{error:'UNAUTHORIZED'});
  if(p==='/api/store/settings/main')return reply(200,{exists:true,id:'main',revision:1,data:{...config,customPeople}});
  if(p==='/api/store/warehouseZones/main')return reply(200,{exists:true,id:'main',revision:1,data:{warehouseGeo:{}}});
  if(p==='/api/store/schedules')return reply(200,{docs:[{id:weekKey,weekId:weekKey,_revision:1,config,shifts:shiftMap(weekKey)}]});
  if(p.startsWith('/api/store/schedules/')){const key=p.split('/').at(-1);return reply(200,{exists:true,id:key,revision:1,data:{weekId:key,config,shifts:shiftMap(key)}});}
  if(p==='/api/kamag')return actualRole==='admin'?reply(200,{personKey:person,rates:{shiftGrosz:0,overtimeHourGrosz:0},shifts:[],mainShifts:[]}):reply(403,{error:'FORBIDDEN'});
  if(p==='/api/availability')return role==='employee'?reply(200,{personKey:person,intervals:[]}):reply(403,{error:'FORBIDDEN'});
  if(p==='/api/kamag/unavailability')return reply(200,{unavailable:[]});
  if(p.startsWith('/api/owner-read/'))return reply(403,{error:'FORBIDDEN'});
  if(p.startsWith('/api/gps/'))return reply(200,{vehicles:[],vehicle:null,trips:[]});
  if(p==='/api/users'||p==='/api/admin/users')return reply(200,{users:[user]});
  if(p.startsWith('/api/store/'))return reply(200,p.split('/').length===5?{exists:false}:{docs:[]});
  return reply(404,{error:'FIXTURE_UNSUPPORTED'});
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 if(role!=='guest'){
  // Seed the synthetic authenticated token first, as the same API client stores
  // it; session proof still uses actual /me and actual panel API reads.
  await context.addInitScript(({token})=>localStorage.setItem('grafik-pracy-api-token-v1',token),{token});
 }
 await page.goto(origin);
 if(role==='guest'){await page.getByRole('button',{name:/KONTYNUUJ JAKO GOŚĆ/}).click();}
 await button(page,'Teraz').waitFor({state:'visible',timeout:30000});
 return {context,page,hits,violations,errors};
}
async function authorized(browser,width,role){
 const {context,page,hits,violations,errors}=await setup(browser,width,role);
 const tag='web-'+role+'-'+width,title=role==='admin'?'MOJE · KAMAG':'MOJA NIEDOSTĘPNOŚĆ';
 try{
  await clickNav(page,'Grafik');
  const before=await capture(page,tag+'-grafik-before');
  const nav=button(page,'MOJE'),icon=page.getByTestId('moje-truck-icon');
  await icon.waitFor({state:'visible'});const box=await icon.boundingBox(),nb=await nav.boundingBox();
  assert.ok(box.width>=30&&box.width<=40&&box.height===25&&box.x>=nb.x-1&&box.x+box.width<=nb.x+nb.width+1,JSON.stringify({box,nb}));
  console.log(pixel(before,['--icon',JSON.stringify(rect(nb))]));
  assert.equal(await icon.getAttribute('aria-hidden'),'true');
  await clickNav(page,'MOJE');
  const heading=page.getByText(title,{exact:true});await heading.waitFor({state:'visible'});
  const backdrop=page.getByTestId('moje-backdrop');await backdrop.waitFor({state:'visible'});
  assert.equal(await backdrop.getAttribute('aria-hidden'),'true');
  assert.equal(await backdrop.evaluate(el=>getComputedStyle(el).pointerEvents),'none');
  const iconSources=await icon.evaluate(el=>Array.from(el.querySelectorAll('img')).map(x=>x.currentSrc||x.src).filter(Boolean));
  const backdropSources=await backdrop.evaluate(el=>Array.from(el.querySelectorAll('img')).map(x=>x.currentSrc||x.src).filter(Boolean));
  assert.ok(iconSources.length&&iconSources.some(x=>backdropSources.includes(x)),'same actual photo source not observed');
  assert.equal(await backdrop.getByRole('img').count(),0,'decorative image exposed to accessibility');
  const top=await capture(page,tag+'-moje-top');
  console.log(pixel(top,['--title',JSON.stringify(rect(await heading.boundingBox()))]));
  let art=null,errorsArt=[];try{art=pixel(top,['--backdrop']);}catch(e){errorsArt.push(e.stderr?.toString()||String(e))}
  const add=page.getByText(role==='admin'?'Dodaj zmianę KAMAG':'Zgłoś niedostępność',{exact:true});
  await add.scrollIntoViewIfNeeded();const scrolled=await capture(page,tag+'-moje-scrolled');
  if(!art)try{art=pixel(scrolled,['--backdrop'])}catch(e){errorsArt.push(e.stderr?.toString()||String(e))}
  assert.ok(art,JSON.stringify(errorsArt));console.log(art);
  await add.click();
  const edit=page.getByText(role==='admin'?/Data rozpoczęcia:/:'Nowa niedostępność',{exact:role!=='admin'});await edit.waitFor({state:'visible'});
  await page.getByText('Anuluj edycję',{exact:true}).click();
  await clickNav(page,'Teraz');assert.equal(await backdrop.count(),0);await capture(page,tag+'-teraz-after');
  await clickNav(page,'MOJE');await heading.waitFor({state:'visible'});assert.equal(await backdrop.count(),1);
  await clickNav(page,'Grafik');assert.equal(await backdrop.count(),0);
  const after=await capture(page,tag+'-grafik-after');console.log(pixel(after,['--restore',before]));
  await clickNav(page,'MOJE');await heading.waitFor({state:'visible'});await clickNav(page,'Grafik');
  const repeat=await capture(page,tag+'-grafik-repeat');console.log(pixel(repeat,['--restore',before]));
  assert.ok(hits.some(x=>x[1]==='/api/me'));assert.ok(hits.some(x=>x[1]===(role==='admin'?'/api/kamag':'/api/availability')));
  assert.deepEqual(violations,[]);assert.deepEqual(errors,[]);
  console.log('MOJE actual web authorized PASS',role,width);
 }finally{fs.writeFileSync(path.join(evidence,tag+'-wire.json'),JSON.stringify({hits,violations,errors}));await context.close()}
}
async function negative(browser,role){
 const {context,page,hits,violations,errors}=await setup(browser,360,role);
 try{
  assert.equal(await button(page,'MOJE').count(),0);assert.equal(await page.getByTestId('moje-backdrop').count(),0);
  assert.equal(await page.getByTestId('moje-truck-icon').count(),0);
  await capture(page,'web-negative-'+role);
  assert.deepEqual(violations,[]);assert.deepEqual(errors,[]);
  console.log('MOJE web negative PASS',role);
 }finally{fs.writeFileSync(path.join(evidence,'web-negative-'+role+'-wire.json'),JSON.stringify({hits,violations,errors}));await context.close()}
}
(async()=>{const browser=await chromium.launch({headless:true});try{for(const width of [320,360])for(const role of ['admin','employee'])await authorized(browser,width,role);for(const role of ['guest','unlinked','locator'])await negative(browser,role);console.log('MOJE WWW VISUAL QA PASS');}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
