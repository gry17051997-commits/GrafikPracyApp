import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require=createRequire(import.meta.url),babel=require('@babel/core');
const source=readFileSync(new URL('../PublicScheduleView.js',import.meta.url),'utf8');
const code=babel.transformSync(source,{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
const A='2026-12-28',B='2027-01-04';
function payload(week,person='P'){
 const shifts=person?{['shift_'+week+'_1']:{id:'fixture-'+week,shift:1,person,warehouse:'FIXTURE '+week,startTime:'06:00',endTime:'16:00'}}:{};
 return {weekId:week,schedule:{weekId:week,shifts,config:{}},people:{P:{name:'Pracownik testowy'}},personColors:{}};
}
function mounted({initialHidden=false,withDocument=true,abortBehavior='ignored'}={}){
 let cursor=0,timerId=0;const cells=[],effects=[],timers=new Map(),deadlines=new Map(),requests=[],listeners=new Set();
 const document={visibilityState:initialHidden?'hidden':'visible',
  addEventListener(type,fn){assert.equal(type,'visibilitychange');listeners.add(fn);},
  removeEventListener(type,fn){assert.equal(type,'visibilitychange');listeners.delete(fn);}};
 const same=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
 const react={
  useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
  useRef(value){const i=cursor++;return cells[i]??={current:value};},
  useMemo(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps))cells[i]={deps,value:fn()};return cells[i].value;},
  useCallback(fn,deps){return react.useMemo(()=>fn,deps);},
  useEffect(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps)){const next={deps};cells[i]=next;effects.push(()=>{old?.cleanup?.();next.cleanup=fn();});}},
  createElement(type,props,...children){return {type,props:props||{},children};}
 };
 const native={StyleSheet:{create:x=>x}};
 for(const type of ['SafeAreaView','ScrollView','View','Text','TouchableOpacity','ActivityIndicator'])native[type]=type;
 const modules={react,'react-native':native,'./apiClient':{API_BASE_URL:'https://fixture.invalid/api'}};
 const fetch=(url,options)=>new Promise((resolve,reject)=>{
  const signal=options?.signal;
  const abort=()=>reject(Object.assign(new Error('synthetic transport abort'),{name:'AbortError'}));
  const release=()=>signal?.removeEventListener('abort',abort);
  const finish=body=>{release();resolve(body);};
  requests.push({url,week:new URL(url).searchParams.get('weekId'),signal,resolve:body=>finish({ok:true,json:async()=>body}),resolveResponse:finish,reject:error=>{release();reject(error);}});
  if(abortBehavior==='effective'){
   if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  }
 });
 class FixedDate extends Date{constructor(...args){super(...(args.length?args:[2026,11,30,12]));}}
 const out={};
 new Function('exports','require','fetch','setInterval','clearInterval','Date','document','setTimeout','clearTimeout','AbortController',code)(out,id=>modules[id],fetch,(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId;},id=>timers.delete(id),FixedDate,withDocument?document:undefined,(fn,ms)=>{deadlines.set(++timerId,{fn,ms});return timerId;},id=>deadlines.delete(id),abortBehavior==='absent'?undefined:AbortController);
 const render=()=>{cursor=0;const r=out.default({personKey:'P'});effects.splice(0).forEach(fn=>fn());return r;};
 const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x&&typeof x==='object'?[x,...flatten(x.children)]:[];
 const textOf=x=>Array.isArray(x)?x.map(textOf).join(' '):x&&typeof x==='object'?textOf(x.children):typeof x==='string'||typeof x==='number'?String(x):'';
 const button=(tree,label)=>{const b=flatten(tree).find(n=>n.type==='TouchableOpacity'&&(n.props.accessibilityLabel===label||textOf(n).includes(label)));assert.ok(b,label);return b;};
 const press=(tree,label)=>button(tree,label).props.onPress();
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 return {render,textOf,press,button,requests,tick,auto:()=>{for(const {fn} of [...timers.values()])fn();},
  visibility:state=>{document.visibilityState=state;for(const fn of [...listeners])fn();},
  expire:()=>{assert.equal(deadlines.size,1);const [id,{fn,ms}]=[...deadlines.entries()][0];assert.ok(ms>0&&ms<=30000);deadlines.delete(id);fn();},
  unmount:()=>{for(const x of cells)x?.cleanup?.();},timers,deadlines,listeners};
}
test('public week change: failed or malformed target never claims days free or displays previous week',async()=>{
 const h=mounted();let tree=h.render();assert.equal(h.requests[0].week,A);h.requests[0].resolve(payload(A));await h.tick();tree=h.render();
 assert.match(h.textOf(tree),/FIXTURE 2026-12-28/);
 h.press(tree,'Następny tydzień');tree=h.render();assert.equal(h.requests[1].week,B);
 assert.doesNotMatch(h.textOf(tree),/FIXTURE 2026-12-28|Wolne/);
 h.requests[1].reject(new Error('timeout'));await h.tick();tree=h.render();
 assert.match(h.textOf(tree),/SPRÓBUJ PONOWNIE/);assert.doesNotMatch(h.textOf(tree),/Wolne|FIXTURE/);
 for(const malformed of [payload(A),{...payload(B),schedule:{...payload(B).schedule,weekId:A}},{weekId:B,schedule:{weekId:B}},{...payload(B),schedule:{...payload(B).schedule,shifts:{'shift_2026-12-28_1':payload(A).schedule.shifts['shift_2026-12-28_1']}}}]){
  h.press(tree,'SPRÓBUJ PONOWNIE');h.requests.at(-1).resolve(malformed);await h.tick();tree=h.render();
  assert.match(h.textOf(tree),/SPRÓBUJ PONOWNIE/);assert.doesNotMatch(h.textOf(tree),/Wolne|FIXTURE/);
 }
 h.press(tree,'SPRÓBUJ PONOWNIE');h.requests.at(-1).resolve(payload(B,null));await h.tick();tree=h.render();
 assert.match(h.textOf(tree),/Wolne/);assert.doesNotMatch(h.textOf(tree),/SPRÓBUJ PONOWNIE|nieaktualne/);
});
test('late A cannot replace verified B; same-week polling coalesces and stale rows remain labelled',async()=>{
 const h=mounted();let tree=h.render();const lateA=h.requests[0];
 h.press(tree,'Następny tydzień');tree=h.render();assert.equal(h.requests.length,1);
 assert.doesNotMatch(h.textOf(tree),/FIXTURE|Wolne/);
 lateA.resolve(payload(A));await h.tick();tree=h.render();assert.equal(h.requests.length,2);assert.equal(h.requests[1].week,B);assert.doesNotMatch(h.textOf(tree),/FIXTURE|Wolne/);
 h.requests[1].resolve(payload(B));await h.tick();tree=h.render();assert.match(h.textOf(tree),/FIXTURE 2027-01-04/);assert.doesNotMatch(h.textOf(tree),/FIXTURE 2026-12-28/);
 h.auto();const current=h.requests.at(-1),count=h.requests.length;h.auto();assert.equal(h.requests.length,count);
 current.resolve(payload(B));await h.tick();tree=h.render();assert.match(h.textOf(tree),/FIXTURE 2027-01-04/);
 h.auto();tree=h.render();assert.match(h.textOf(tree),/nieaktualne/i);assert.match(h.textOf(tree),/FIXTURE 2027-01-04/);
 h.requests.at(-1).reject(new Error('timeout'));await h.tick();tree=h.render();assert.match(h.textOf(tree),/nieaktualne/i);assert.match(h.textOf(tree),/FIXTURE 2027-01-04/);
 h.unmount();assert.equal(h.timers.size,0);
});
test('public week label crossing New Year states both years',()=>{
 const h=mounted(),tree=h.render();
 assert.match(h.textOf(tree),/28\.12\.2026\s*[–-]\s*03\.01\.2027/);
});

test('returning A→B→A requires new confirmation; late work after cleanup is ignored',async()=>{
 const h=mounted();let tree=h.render(),oldA=h.requests[0];
 h.press(tree,'Następny tydzień');tree=h.render();
 h.press(tree,'Poprzedni tydzień');tree=h.render();assert.equal(h.requests.length,1);assert.doesNotMatch(h.textOf(tree),/Wolne|FIXTURE/);
 oldA.resolve(payload(A));await h.tick();tree=h.render();assert.equal(h.requests.length,2);const latest=h.requests[1];
 assert.equal(latest.week,A);assert.match(h.textOf(tree),/Ładowanie grafiku/);assert.doesNotMatch(h.textOf(tree),/Wolne|FIXTURE/);
 latest.resolve(payload(A));await h.tick();tree=h.render();assert.match(h.textOf(tree),/FIXTURE 2026-12-28/);
 h.auto();const late=h.requests.at(-1);h.unmount();late.resolve(payload(A,null));await h.tick();
 assert.equal(h.timers.size,0);
});

test('all-workers public view keeps assigned unresolved and archived historical workers visible',async()=>{
 const h=mounted();let tree=h.render(),data=payload(A,'E_missing');
 data.schedule.shifts['shift_'+A+'_1'].warehouse='FIXTURE UNKNOWN';
 data.schedule.shifts['shift_'+A+'_2']={...data.schedule.shifts['shift_'+A+'_1'],id:'fixture-archived',shift:2,person:'E_old',warehouse:'FIXTURE ARCHIVED'};
 data.people.E_old={name:'Były pracownik testowy',archived:true};
 h.requests[0].resolve(data);await h.tick();tree=h.render();
 h.press(tree,'Pokaż grafik wszystkich pracowników');tree=h.render();
 assert.match(h.textOf(tree),/FIXTURE UNKNOWN/);assert.match(h.textOf(tree),/Pracownik spoza bieżącej listy/);
 assert.match(h.textOf(tree),/FIXTURE ARCHIVED/);assert.match(h.textOf(tree),/Były pracownik testowy/);
});
test('malformed public config scalar cannot crash rendering or pretend a verified empty week',async()=>{
 const h=mounted();let tree=h.render(),data=payload(A,null);
 data.schedule.config.hours={toString:0,valueOf:0};
 h.requests[0].resolve(data);await h.tick();tree=h.render();
 assert.match(h.textOf(tree),/SPRÓBUJ PONOWNIE/);assert.doesNotMatch(h.textOf(tree),/Wolne/);
});

test('visible automatic polls are one read per scope in flight, then resume at 15s cadence without a shared queue',async()=>{
 const h=mounted();let tree=h.render(),initial=h.requests[0];assert.equal(h.requests.length,1);
 assert.equal([...h.timers.values()][0].ms,15000);
 assert.equal(initial.url,'https://fixture.invalid/api/public/schedule?weekId='+A);
 h.auto();h.auto();assert.equal(h.requests.length,1);
 initial.resolve(payload(A));await h.tick();tree=h.render();assert.match(h.textOf(tree),/FIXTURE 2026-12-28/);
 h.auto();assert.equal(h.requests.length,2);h.auto();assert.equal(h.requests.length,2);
 h.requests[1].resolve(payload(A,null));await h.tick();tree=h.render();assert.match(h.textOf(tree),/Wolne/);
 h.unmount();assert.equal(h.timers.size,0);assert.equal(h.deadlines.size,0);
});
test('a document mounting hidden does no reads until one fresh visible resume',async()=>{
 const h=mounted({initialHidden:true});let tree=h.render();assert.equal(h.requests.length,0);
 h.auto();assert.equal(h.requests.length,0);
 h.visibility('visible');assert.equal(h.requests.length,1);
 h.visibility('visible');h.auto();assert.equal(h.requests.length,1);
 assert.equal([...h.timers.values()][0].ms,15000);
 h.requests[0].resolve(payload(A));await h.tick();tree=h.render();assert.match(h.textOf(tree),/FIXTURE 2026-12-28/);
 h.unmount();assert.equal(h.listeners.size,0);assert.equal(h.timers.size,0);assert.equal(h.deadlines.size,0);
});
test('hide invalidates in-flight work, labels only same-week rows stale and resumes fresh once',async()=>{
 const h=mounted();let tree=h.render();h.requests[0].resolve(payload(A));await h.tick();tree=h.render();
 h.auto();const former=h.requests[1];assert.equal(h.requests.length,2);
 h.visibility('hidden');tree=h.render();assert.equal(former.signal?.aborted,true);
 assert.match(h.textOf(tree),/nieaktualne/i);assert.match(h.textOf(tree),/FIXTURE 2026-12-28/);assert.doesNotMatch(h.textOf(tree),/\bWolne\b/);
 h.auto();h.auto();assert.equal(h.requests.length,2);
 former.resolve(payload(A,null));await h.tick();tree=h.render();assert.match(h.textOf(tree),/FIXTURE 2026-12-28/);
 h.visibility('visible');assert.equal(h.requests.length,3);h.visibility('visible');h.auto();assert.equal(h.requests.length,3);
 h.requests[2].resolve(payload(A,null));await h.tick();tree=h.render();assert.match(h.textOf(tree),/\bWolne\b/);assert.doesNotMatch(h.textOf(tree),/nieaktualne|FIXTURE/);
 h.unmount();assert.equal(h.listeners.size,0);assert.equal(h.deadlines.size,0);
});
test('deadline covers response body, preserves stale same-week rows, allows one explicit retry after timeout',async()=>{
 const h=mounted();let tree=h.render();h.requests[0].resolve(payload(A));await h.tick();tree=h.render();h.auto();
 const obsolete=h.requests[1];let finishJson;
 obsolete.resolveResponse({ok:true,json:()=>new Promise(resolve=>{finishJson=resolve;})});await h.tick();assert.equal(typeof finishJson,'function');
 h.expire();await h.tick();tree=h.render();assert.equal(obsolete.signal?.aborted,true);assert.match(h.textOf(tree),/SPRÓBUJ PONOWNIE|nieaktualne/);assert.match(h.textOf(tree),/FIXTURE 2026-12-28/);
 const retryTree=tree;assert.equal(h.button(retryTree,'SPRÓBUJ PONOWNIE').props.disabled,true);h.press(retryTree,'SPRÓBUJ PONOWNIE');h.press(retryTree,'SPRÓBUJ PONOWNIE');h.auto();assert.equal(h.requests.length,2);
 finishJson(payload(A,null));await h.tick();tree=h.render();assert.equal(h.requests.length,3);assert.match(h.textOf(tree),/FIXTURE 2026-12-28/);assert.match(h.textOf(tree),/nieaktualne/);
 h.requests[2].resolve(payload(A));await h.tick();tree=h.render();assert.doesNotMatch(h.textOf(tree),/nieaktualne|SPRÓBUJ PONOWNIE/);
 h.unmount();assert.equal(h.deadlines.size,0);
});
test('rapid hidden, navigate A→B→A, resume and unmount retire every previous scope',async()=>{
 const h=mounted();let tree=h.render();const abandoned=h.requests[0];
 h.visibility('hidden');tree=h.render();h.press(tree,'Następny tydzień');tree=h.render();h.press(tree,'Poprzedni tydzień');tree=h.render();
 assert.equal(h.requests.length,1);assert.doesNotMatch(h.textOf(tree),/FIXTURE|\bWolne\b/);
 h.visibility('visible');assert.equal(h.requests.length,1);assert.equal(abandoned.signal?.aborted,true);
 h.visibility('hidden');h.visibility('visible');assert.equal(h.requests.length,1);
 abandoned.resolve(payload(A,null));await h.tick();tree=h.render();assert.equal(h.requests.length,2);assert.equal(h.requests[1].week,A);assert.doesNotMatch(h.textOf(tree),/FIXTURE|\bWolne\b/);
 const late=h.requests[1];h.unmount();assert.equal(late.signal?.aborted,true);late.resolve(payload(A));await h.tick();assert.equal(h.requests.length,2);assert.equal(h.timers.size,0);assert.equal(h.deadlines.size,0);assert.equal(h.listeners.size,0);
});
test('document-free host keeps ordinary viewer polling and cleanup',async()=>{
 const h=mounted({withDocument:false});let tree=h.render();assert.equal(h.requests.length,1);h.requests[0].resolve(payload(A));await h.tick();tree=h.render();
 assert.match(h.textOf(tree),/FIXTURE 2026-12-28/);h.auto();assert.equal(h.requests.length,2);h.unmount();
 assert.equal(h.requests[1].signal?.aborted,true);assert.equal(h.timers.size,0);assert.equal(h.deadlines.size,0);
});

for(const abortBehavior of ['absent','ignored'])test('unsettled transport holds across deadline, polls, manual retry and repeated visibility when abort '+abortBehavior,async()=>{
 const h=mounted({abortBehavior});let tree=h.render(),original=h.requests[0];assert.equal(h.requests.length,1);
 h.expire();await h.tick();tree=h.render();assert.match(h.textOf(tree),/Przekroczono czas|oczekiwanie/i);assert.doesNotMatch(h.textOf(tree),/FIXTURE|\bWolne\b/);
 const retryTree=tree;assert.equal(h.button(retryTree,'SPRÓBUJ PONOWNIE').props.disabled,true);
 if(abortBehavior==='ignored')assert.equal(original.signal?.aborted,true);else assert.equal(original.signal,undefined);
 for(let i=0;i<5;i++){
  h.auto();h.press(retryTree,'SPRÓBUJ PONOWNIE');h.visibility('hidden');h.auto();h.visibility('visible');h.auto();await h.tick();tree=h.render();
  assert.equal(h.requests.length,1);assert.equal(h.deadlines.size,0);assert.doesNotMatch(h.textOf(tree),/FIXTURE|\bWolne\b/);
 }
 original.resolve(payload(A,null));await h.tick();tree=h.render();assert.equal(h.requests.length,2);
 assert.equal(h.requests[1].week,A);assert.doesNotMatch(h.textOf(tree),/FIXTURE|\bWolne\b/);
 h.auto();h.press(retryTree,'SPRÓBUJ PONOWNIE');assert.equal(h.requests.length,2);
 h.requests[1].resolve(payload(A));await h.tick();tree=h.render();assert.match(h.textOf(tree),/FIXTURE 2026-12-28/);assert.doesNotMatch(h.textOf(tree),/nieaktualne|SPRÓBUJ PONOWNIE/);
 h.unmount();assert.equal(h.deadlines.size,0);
});
test('effective abort settles before one fresh load on visible resume and after deadline',async()=>{
 const h=mounted({abortBehavior:'effective'});let tree=h.render();const first=h.requests[0];
 h.visibility('hidden');h.visibility('visible');h.auto();assert.equal(h.requests.length,1);assert.equal(first.signal?.aborted,true);
 await h.tick();tree=h.render();assert.equal(h.requests.length,2);const second=h.requests[1];h.auto();h.auto();assert.equal(h.requests.length,2);
 h.expire();h.auto();assert.equal(h.requests.length,2);assert.equal(second.signal?.aborted,true);
 await h.tick();tree=h.render();assert.equal(h.requests.length,3);h.auto();assert.equal(h.requests.length,3);assert.doesNotMatch(h.textOf(tree),/FIXTURE|\bWolne\b/);
 h.requests[2].resolve(payload(A));await h.tick();tree=h.render();assert.match(h.textOf(tree),/FIXTURE 2026-12-28/);h.unmount();assert.equal(h.deadlines.size,0);
});
test('retired request settling with response headers still holds latch until body completes',async()=>{
 const h=mounted({abortBehavior:'ignored'});let tree=h.render(),old=h.requests[0];
 h.visibility('hidden');h.visibility('visible');h.auto();assert.equal(h.requests.length,1);
 let finishBody;
 old.resolveResponse({ok:true,json:()=>new Promise(resolve=>{finishBody=resolve;})});await h.tick();assert.equal(typeof finishBody,'function');h.auto();assert.equal(h.requests.length,1);
 finishBody(payload(A,null));await h.tick();tree=h.render();assert.equal(h.requests.length,2);assert.doesNotMatch(h.textOf(tree),/Wolne|FIXTURE/);
 h.requests[1].resolve(payload(A));await h.tick();tree=h.render();assert.match(h.textOf(tree),/FIXTURE 2026-12-28/);h.unmount();
});
