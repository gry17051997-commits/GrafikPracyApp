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
function mounted(){
 let cursor=0,timerId=0;const cells=[],effects=[],timers=new Map(),requests=[];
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
 const fetch=url=>new Promise((resolve,reject)=>requests.push({week:new URL(url).searchParams.get('weekId'),resolve:body=>resolve({ok:true,json:async()=>body}),reject}));
 class FixedDate extends Date{constructor(...args){super(...(args.length?args:[2026,11,30,12]));}}
 const out={};
 new Function('exports','require','fetch','setInterval','clearInterval','Date',code)(out,id=>modules[id],fetch,fn=>{timers.set(++timerId,fn);return timerId;},id=>timers.delete(id),FixedDate);
 const render=()=>{cursor=0;const r=out.default({personKey:'P'});effects.splice(0).forEach(fn=>fn());return r;};
 const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x&&typeof x==='object'?[x,...flatten(x.children)]:[];
 const textOf=x=>Array.isArray(x)?x.map(textOf).join(' '):x&&typeof x==='object'?textOf(x.children):typeof x==='string'||typeof x==='number'?String(x):'';
 const press=(tree,label)=>{const b=flatten(tree).find(n=>n.type==='TouchableOpacity'&&(n.props.accessibilityLabel===label||textOf(n).includes(label)));assert.ok(b,label);b.props.onPress();};
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 return {render,textOf,press,requests,tick,auto:()=>[...timers.values()][0](),unmount:()=>{for(const x of cells)x?.cleanup?.();},timers};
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
test('late A and older same-week response cannot replace newer verified B; stale same-week retains labelled rows',async()=>{
 const h=mounted();let tree=h.render();const lateA=h.requests[0];
 h.press(tree,'Następny tydzień');tree=h.render();assert.equal(h.requests[1].week,B);
 h.requests[1].resolve(payload(B));await h.tick();tree=h.render();assert.match(h.textOf(tree),/FIXTURE 2027-01-04/);
 lateA.resolve(payload(A));await h.tick();tree=h.render();assert.match(h.textOf(tree),/FIXTURE 2027-01-04/);assert.doesNotMatch(h.textOf(tree),/FIXTURE 2026-12-28/);
 h.auto();const old=h.requests.at(-1);h.auto();const current=h.requests.at(-1);
 current.resolve(payload(B));await h.tick();old.resolve(payload(B,null));await h.tick();tree=h.render();assert.match(h.textOf(tree),/FIXTURE 2027-01-04/);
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
 h.press(tree,'Następny tydzień');tree=h.render();const oldB=h.requests[1];
 h.press(tree,'Poprzedni tydzień');tree=h.render();const latest=h.requests[2];
 assert.equal(latest.week,A);assert.match(h.textOf(tree),/Ładowanie grafiku/);
 oldA.resolve(payload(A));oldB.resolve(payload(B));await h.tick();tree=h.render();
 assert.match(h.textOf(tree),/Ładowanie grafiku/);assert.doesNotMatch(h.textOf(tree),/Wolne|FIXTURE/);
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
