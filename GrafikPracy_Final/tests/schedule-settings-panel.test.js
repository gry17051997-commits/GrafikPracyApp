import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const app = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
const scheduleStart = app.indexOf('const schedule = (');
const settingsStart = app.indexOf('const settings = (', scheduleStart);
const locatorSettingsStart = app.indexOf('const locatorSettings = (', settingsStart);

assert.ok(scheduleStart >= 0 && settingsStart > scheduleStart && locatorSettingsStart > settingsStart,
  'AppRuntime musi zawierać rozdzielone widoki Grafik i Ustawienia');

const scheduleView = app.slice(scheduleStart, settingsStart);
const settingsView = app.slice(settingsStart, locatorSettingsStart);

test('ustawienia generatora są dostępne w rozwijanym panelu zakładki Grafik', () => {
  for (const label of [
    'Domyślny magazyn',
    'Godziny zmian:',
    '⚡ Warunki generatora',
    'Generuj kolejne tygodnie automatycznie',
    'Zezwalaj na 24h / dwie zmiany tej samej osoby',
    'Propozycje zamian'
  ]) {
    assert.ok(scheduleView.includes(label), `Brak przeniesionej kontrolki: ${label}`);
  }
  assert.match(scheduleView, /showScheduleControls\s*\?/);
  assert.match(scheduleView, /setShowScheduleControls\(value=>!value\)/);
});

test('przeniesione kontrolki nie są zdublowane w zakładce Ustawienia', () => {
  for (const label of [
    'Domyślny magazyn',
    'Godziny zmian:',
    '⚡ Warunki generatora',
    'Generuj kolejne tygodnie automatycznie',
    'Zezwalaj na 24h / dwie zmiany tej samej osoby',
    'Propozycje zamian',
    'Moje propozycje zamian'
  ]) {
    assert.ok(!settingsView.includes(label), `Kontrolka nadal występuje w Ustawieniach: ${label}`);
  }
  assert.ok(settingsView.includes('Mój profil'), 'Ustawienia profilu pozostają w dotychczasowej zakładce');
  assert.ok(settingsView.includes('Pracownicy wpisywani do grafiku'), 'Zarządzanie pracownikami pozostaje poza zakresem GP 2');
});

test('przeniesienie nie usuwa istniejących handlerów, uprawnień ani zapisów ustawień', () => {
  for (const token of [
    'onPress={()=>changeRotation(k)}',
    'changeWeekWarehouse(w)',
    'onPress={regenerate}',
    'onPress={()=>setConditionModal(true)}',
    'setAutoGenerateWeeks(v=>!v)',
    'setAllow24h(v=>!v)',
    'onPress={()=>approveProposal(p)}',
    'onPress={()=>rejectProposal(p.id)}'
  ]) {
    assert.ok(scheduleView.includes(token), `Brak dotychczasowego handlera: ${token}`);
  }
  assert.match(scheduleView, /disabled={readOnly}[^\n]*setConditionModal\(true\)/);
  assert.match(scheduleView, /CENTRAL_API_ENABLED && cloudRole==='admin'/);
  assert.ok(app.includes('settingsHydratedRef.current = true'));
  assert.ok(app.includes('setCloudSettingsReady(true)'));
});

/* Exact AppRuntime settings handlers and hook dependency arrays, executed with
 * synthetic subscription snapshots, timers and CAS responses. No API/device
 * calls, and no data from the real account. */
function settingsHarness(){
 const from=app.indexOf('  const recordExportSettings');
 const next=app.indexOf('  useEffect(() => {',from);
 const through=app.indexOf('  // Wspólne strefy GPS',next);
 const dirty=app.indexOf('  useEffect(() => {\n    if (!ready || !cloudSettingsReady || !settingsHydratedRef.current)',through);
 const actualDirty=dirty>=0?dirty:app.indexOf('  useEffect(() => {\n    if (!ready || !settingsHydratedRef.current)',through);
 const save=app.indexOf("  useEffect(() => {\n    if (!CENTRAL_API_ENABLED || !db || !cloudUser || cloudRole !== 'admin' || !ready",actualDirty);
 const end=app.indexOf('  useEffect(() => {',save+10);
 assert.ok(from>=0&&next>from&&through>next&&actualDirty>through&&save>actualDirty&&end>save);
 const make=new Function(`
 const console={error:()=>{}};
 const ref=current=>({current});
 const rangeAuthRef=ref({fixture:true}),exportSettingsRef=ref(null),exportSessionRef=ref(null),currentCloudUidRef=ref('fixture'),remoteSettingsRevisionRef=ref(null),
  cloudSettingsDirtyRef=ref(false),settingsHydratedRef=ref(false),cloudSettingsApplyingRef=ref(false),cloudSettingsDirtyTrackingStartedRef=ref(false),
  cloudSettingsRevisionRef=ref(0),cloudSettingsSaveTimerRef=ref(null),cloudSettingsRetryAttemptRef=ref(0),cloudSettingsLocalKeyRef=ref(null),cloudSettingsReadRefreshRef=ref(null),cloudSettingsConflictRef=ref(false);
 let ready=true,cloudSettingsReady=false,cloudSettingsSnapshotTick=0,cloudSettingsRetryTick=0,
  cloudUser={uid:'fixture'},cloudRole='admin',guestMode=false,hours=10,rotation='P',warehouse='FIXTURE',
  autoGenerateWeeks=false,allow24h=false,times={s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},
  personColors={},customPeople={},conditions=[],recoveryBalances={},recoveryLedger=[],settingsConfirmation='',cloudError='',viewPrefs='table';
 const CENTRAL_API_ENABLED=true,db={},DEFAULT_PEOPLE={},DEFAULT_TIMES={10:times,12:{}};
 const normalizeRecoveryBalances=x=>({...x}),normalizeRecoveryLedger=x=>[...x],serverTimestamp=()=>0,doc=()=>({}),mainCollisionMessage=()=>null;
 let effectIndex=0,cells=[],jobs=[],subscriptions=[],puts=[],saveBehavior=()=>{throw Error('fixture save unavailable')},
  freshBehavior=()=>{throw Error('fixture read unavailable')};
 const setHours=v=>hours=v,setRotation=v=>rotation=v,setWarehouse=v=>warehouse=v,
  setAutoGenerateWeeks=v=>autoGenerateWeeks=v,setAllow24h=v=>allow24h=v,setPersonColors=v=>personColors=v,
  setCustomPeople=v=>customPeople=v,setConditions=v=>conditions=v,setRecoveryBalances=v=>recoveryBalances=v,
  setRecoveryLedger=v=>recoveryLedger=v,setTimes=v=>times=v,setCloudSettingsReady=v=>cloudSettingsReady=v,
  setCloudSettingsSnapshotTick=v=>cloudSettingsSnapshotTick=v(cloudSettingsSnapshotTick),
  setCloudSettingsRetryTick=v=>cloudSettingsRetryTick=v(cloudSettingsRetryTick),
  setSettingsConfirmation=v=>settingsConfirmation=typeof v==='function'?v(settingsConfirmation):v,setCloudError=v=>cloudError=v;
 const setTimeout=(fn,delay)=>{const j={fn,delay,done:false};jobs.push(j);return j},clearTimeout=j=>{if(j)j.done=true};
 const setDoc=async(_doc,data,opts)=>{puts.push({data,opts});return await saveBehavior(data,opts)},getDoc=async()=>await freshBehavior();
 const globalReadCurrent=()=>true,globalReadGeneration=()=>0,globalReadEpoch=0;
 const onSnapshot=(_target,options,next,error)=>{if(typeof options==='function'){error=next;next=options;options={};}const sub={next,error,options,stopped:false};subscriptions.push(sub);return()=>sub.stopped=true;};
 const useEffect=(fn,deps)=>{const i=effectIndex++,old=cells[i];if(!old||old.deps.some((x,j)=>!Object.is(x,deps[j]))){old?.cleanup?.();cells[i]={deps,cleanup:fn()}}};
 ${app.slice(from,next)}
 const render=()=>{effectIndex=0;${app.slice(next,through)}${app.slice(actualDirty,end)}};
 const snap=(exists,data,revision,pending=false)=>({id:'main',exists:()=>exists,data:()=>data,revision,metadata:{hasPendingWrites:pending}});
 const good=(warehouse='FIXTURE')=>({hours:10,rotation:'P',warehouse,autoGenerateWeeks:false,allow24h:false,
  times:{10:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}},personColors:{},customPeople:{},conditions:[],recoveryBalances:{},recoveryLedger:[]});
 const poll=(exists,data,revision,pending=false,sub=subscriptions.at(-1))=>{sub.next(snap(exists,data,revision,pending));render()};
 const fail=()=>{subscriptions.at(-1).error(Error('429'));render()};
 const status=()=>({ready:cloudSettingsReady,dirty:cloudSettingsDirtyRef.current,revision:cloudSettingsRevisionRef.current,
  remote:remoteSettingsRevisionRef.current,floor:exportSessionRef.current?.floor,settingsConfirmation,exportProof:!!exportSettingsRef.current,
  timers:jobs.filter(j=>!j.done).map(j=>j.delay),puts:puts.length,warehouse,viewPrefs,rangeCurrent:rangeAuthRef.current!==null,conflict:cloudSettingsConflictRef.current});
 const runTimer=async(delay)=>{const job=jobs.find(j=>!j.done&&(delay==null||j.delay===delay));if(job){job.done=true;await job.fn();render()}};
 const switchUser=(uid,role='admin')=>{cloudUser=uid?{uid}:null;cloudRole=role;currentCloudUidRef.current=uid;render()};
 render();
 return {poll,good,status,render,runTimer,fail,puts,subscriptions,switchUser,armRange:()=>{rangeAuthRef.current={fixture:true};},
  edit:v=>{warehouse=v;render()},pref:v=>{viewPrefs=v;render()},clone:()=>{conditions=[...conditions];render()},
  saveBehavior:v=>saveBehavior=v,freshBehavior:v=>freshBehavior=v,snap};
 `);
 return make();
}
test('confirmed settings → absent snapshot → same revision recovery is not a local edit or write',()=>{
 const h=settingsHarness();h.poll(true,h.good(),1);assert.equal(h.status().ready,true);
 h.armRange();h.poll(false,null,undefined);let state=h.status();
 assert.equal(state.ready,false);assert.equal(state.dirty,false);assert.equal(state.floor,1);assert.equal(state.exportProof,false);assert.equal(state.rangeCurrent,false);
 assert.doesNotMatch(state.settingsConfirmation,/Ustawienia lokalne/);assert.equal(state.puts,0);assert.deepEqual(state.timers,[]);
 h.poll(true,h.good(),1);state=h.status();
 assert.equal(state.ready,true);assert.equal(state.dirty,false);assert.equal(state.exportProof,true);assert.equal(state.settingsConfirmation,'');
 assert.equal(state.remote,1);assert.equal(state.puts,0);assert.deepEqual(state.timers,[]);
});
test('partial, malformed and stale settings snapshots never confirm a range or lower the revision floor',()=>{
 const h=settingsHarness();h.poll(true,h.good(),3);
 h.poll(true,{hours:10},4);let state=h.status();
 assert.equal(state.ready,false);assert.equal(state.dirty,false);assert.equal(state.floor,3);assert.equal(state.puts,0);
 h.poll(true,h.good(),2);assert.equal(h.status().ready,false);assert.equal(h.status().floor,3);
 h.poll(true,h.good(),3,true);assert.equal(h.status().ready,false);
 h.poll(true,h.good(),undefined);assert.equal(h.status().ready,false);assert.equal(h.status().floor,3);
 h.poll(true,h.good(),3);assert.equal(h.status().ready,true);assert.equal(h.status().remote,3);
 h.poll(true,h.good(),3);h.pref('cards');h.clone();
 assert.equal(h.status().dirty,false);assert.equal(h.status().puts,0);assert.deepEqual(h.status().timers,[]);
});
test('real local edit stays pending across missing and recovered settings; CAS keeps original confirmed base',async()=>{
 const h=settingsHarness();h.poll(true,h.good(),2);h.edit('LOCAL');
 assert.equal(h.status().dirty,true);assert.deepEqual(h.status().timers,[250]);
 h.poll(false,null,undefined);assert.equal(h.status().dirty,true);assert.equal(h.status().ready,false);assert.equal(h.status().puts,0);
 h.poll(true,h.good('REMOTE'),3);assert.equal(h.status().dirty,true);assert.equal(h.status().warehouse,'LOCAL');
 assert.equal(h.status().remote,2);assert.deepEqual(h.status().timers,[250]);
 h.saveBehavior(()=>{throw Object.assign(Error('REVISION_CONFLICT'),{code:'REVISION_CONFLICT'})});
 await h.runTimer(250);assert.equal(h.puts.length,1);assert.equal(h.puts[0].opts.expectedRevision,2);
 assert.equal(h.status().ready,false);assert.equal(h.status().exportProof,false);assert.deepEqual(h.status().timers,[4000]);
 await h.runTimer(4000);h.poll(true,h.good('REMOTE'),3);assert.equal(h.status().ready,true);assert.equal(h.status().warehouse,'REMOTE');
 assert.doesNotMatch(h.status().settingsConfirmation,/Ustawienia lokalne/);assert.equal(h.puts.length,1);
});
test('429 retry stays pending until valid CAS response and irrelevant preference does not create writes',async()=>{
 const h=settingsHarness();h.poll(true,h.good(),1);h.pref('list');assert.equal(h.status().dirty,false);
 h.edit('LOCAL');h.saveBehavior(()=>{throw Error('429')});await h.runTimer(250);
 assert.equal(h.status().dirty,true);assert.equal(h.puts.length,1);assert.deepEqual(h.status().timers,[1000]);
 h.saveBehavior(()=>({id:'main',revision:2,data:h.good('LOCAL')}));await h.runTimer(1000);await h.runTimer(250);
 assert.equal(h.status().dirty,false);assert.equal(h.status().ready,true);assert.equal(h.status().remote,2);
 assert.equal(h.status().settingsConfirmation,'');assert.equal(h.puts.length,2);
});
test('subscription error and account switch cancel stale recovery, no cross-session settings write',async()=>{
 const h=settingsHarness();h.poll(true,h.good(),4);const prior=h.subscriptions.at(-1);
 h.fail();assert.equal(h.status().ready,false);assert.equal(h.status().exportProof,false);assert.equal(h.status().dirty,false);
 await h.runTimer(4000);h.poll(true,h.good(),4);assert.equal(h.status().ready,true);
 h.edit('LOCAL');let release;h.saveBehavior(()=>new Promise(r=>release=r));
 const pending=h.runTimer(250);h.switchUser('other');assert.equal(h.status().ready,false);assert.equal(h.status().dirty,false);
 h.poll(true,h.good('STALE'),8,false,prior);assert.equal(h.status().ready,false);
 h.poll(true,h.good('OTHER'),1);assert.equal(h.status().ready,true);assert.equal(h.status().warehouse,'OTHER');
 release({id:'main',revision:5,data:h.good('LOCAL')});await pending;
 assert.equal(h.status().warehouse,'OTHER');assert.equal(h.status().remote,1);assert.equal(h.status().floor,1);assert.equal(h.puts.length,1);
});

test('real edit made after a confirmed settings outage remains local and waits for current CAS baseline',()=>{
 const h=settingsHarness();h.poll(true,h.good(),7);h.poll(false,null,undefined);h.edit('LOCAL');
 assert.equal(h.status().dirty,true);assert.equal(h.status().ready,false);assert.equal(h.puts.length,0);
 h.poll(true,h.good(),7);assert.equal(h.status().dirty,true);assert.equal(h.status().warehouse,'LOCAL');
 assert.equal(h.status().remote,7);assert.deepEqual(h.status().timers,[250]);
});

test('initial missing settings and malformed write response never synthesize confirmation or auto-create defaults',async()=>{
 const h=settingsHarness();h.poll(false,null,undefined);h.edit('UNCONFIRMED');
 assert.equal(h.status().ready,false);assert.equal(h.status().dirty,false);assert.equal(h.puts.length,0);assert.deepEqual(h.status().timers,[]);
 h.poll(true,h.good(),1);assert.equal(h.status().warehouse,'FIXTURE');
 h.edit('LOCAL');h.saveBehavior(()=>({id:'main',revision:2,data:{hours:10}}));await h.runTimer(250);
 assert.equal(h.status().ready,false);assert.equal(h.status().exportProof,false);assert.equal(h.puts.length,1);
 assert.match(h.status().settingsConfirmation,/Nie potwierdzono zapisu/);assert.deepEqual(h.status().timers,[4000]);
 await h.runTimer(4000);h.poll(true,h.good('REMOTE'),2);
 assert.equal(h.status().ready,true);assert.equal(h.status().warehouse,'REMOTE');assert.equal(h.puts.length,1);
});

test('generic store BIGINT canonical decimal revisions match the numeric CAS and malformed wire values fail closed',async()=>{
 const h=settingsHarness();h.poll(true,h.good(),'7');assert.equal(h.status().ready,true);
 assert.equal(h.status().remote,7);assert.equal(h.status().floor,7);
 for(const invalid of ['07','7.0','+7',' 7','7e0','9007199254740992',0,-1,true,null,[],{},7.5]){
  h.poll(true,h.good(),invalid);assert.equal(h.status().ready,false);assert.equal(h.status().exportProof,false);
  assert.equal(h.status().floor,7);assert.equal(h.status().dirty,false);assert.equal(h.puts.length,0);
 }
 h.poll(true,h.good(),'7');h.edit('LOCAL');h.saveBehavior(()=>({id:'main',revision:'8',data:h.good('LOCAL')}));
 await h.runTimer(250);assert.equal(h.status().dirty,false);assert.equal(h.status().remote,8);
 assert.equal(h.status().floor,8);assert.equal(h.puts[0].opts.expectedRevision,7);
});

test('deferred conflicting PUT never discards a newer genuine edit or automatically rebases it',async()=>{
 const h=settingsHarness();h.poll(true,h.good(),1);h.edit('FIRST');
 let reject;h.saveBehavior(()=>new Promise((_r,j)=>reject=j));
 const first=h.runTimer(250);h.edit('SECOND');assert.equal(h.status().dirty,true);
 reject(Object.assign(Error('REVISION_CONFLICT'),{code:'REVISION_CONFLICT'}));await first;
 assert.equal(h.status().warehouse,'SECOND');assert.equal(h.status().dirty,true);assert.equal(h.status().conflict,true);
 assert.match(h.status().settingsConfirmation,/Nowsze zmiany lokalne/);assert.equal(h.puts.length,1);
 assert.deepEqual(h.status().timers,[4000]);await h.runTimer(4000);h.poll(true,h.good('REMOTE'),2);
 assert.equal(h.status().warehouse,'SECOND');assert.equal(h.status().remote,1);assert.equal(h.status().dirty,true);
 assert.equal(h.status().conflict,true);assert.equal(h.puts.length,1);assert.deepEqual(h.status().timers,[]);
 h.pref('cards');await h.runTimer(250);assert.equal(h.puts.length,1);
 // Explicit fresh session and manual re-entry, never implicit rebase.
 h.switchUser('fixture');h.poll(true,h.good('REMOTE'),2);assert.equal(h.status().dirty,false);assert.equal(h.status().conflict,false);
 h.edit('SECOND');h.saveBehavior(()=>({id:'main',revision:'3',data:h.good('SECOND')}));await h.runTimer(250);
 assert.equal(h.puts[1].opts.expectedRevision,2);assert.equal(h.status().dirty,false);
});
test('new edit while conflict recovery read is in flight remains pending without automatic second PUT',async()=>{
 const h=settingsHarness();h.poll(true,h.good(),1);h.edit('FIRST');
 h.saveBehavior(()=>{throw Object.assign(Error('REVISION_CONFLICT'),{code:'REVISION_CONFLICT'})});
 let release;h.freshBehavior(()=>new Promise(r=>release=r));
 const pending=h.runTimer(250);await new Promise(r=>setImmediate(r));assert.equal(h.status().conflict,true);
 h.edit('SECOND');release(h.snap(true,h.good('REMOTE'),2));await pending;
 assert.equal(h.status().dirty,true);assert.equal(h.status().warehouse,'SECOND');assert.equal(h.puts.length,1);
 await h.runTimer(4000);h.poll(true,h.good('REMOTE'),2);
 assert.equal(h.status().dirty,true);assert.equal(h.status().warehouse,'SECOND');assert.equal(h.status().conflict,true);
 assert.deepEqual(h.status().timers,[]);assert.equal(h.puts.length,1);
});
