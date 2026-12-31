import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {planScheduleRange} from '../scheduleRange.mjs';
import * as presentation from '../scheduleExportPresentation.mjs';
import {captureVerifiedScheduleRange} from '../scheduleRangeCapture.mjs';
const require=createRequire(import.meta.url),babel=require('@babel/core');
const source=readFileSync(new URL('../ScheduleRangePanel.js',import.meta.url),'utf8');
const code=babel.transformSync(source,{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
const P={name:'Pracownik A',color:'#123456'},R={name:'Pracownik B',color:'#654321'};
function fixture(plan,layers,revision=1){
 return {plan,settingsRevision:1,people:{P,R},layerSelection:layers,ready:true,weeks:plan.weeks.map(w=>({
  week:w.week,status:'confirmed',layerReady:true,rosterReady:true,revision,hours:10,dates:w.dates,
  days:w.dates.map(date=>({date,shifts:[{shift:1,person:'P',name:P.name,color:P.color,warehouse:'MAG A',startTime:'06:00',endTime:'16:00'},
    {shift:2,person:'R',name:R.name,color:R.color,warehouse:'MAG B',startTime:'16:00',endTime:'02:00'}],
   layers:layers.availability?[{kind:'availability',ownerKey:'P',label:'N · Pracownik A',time:'07:00–08:00',continued:false},{kind:'availability',ownerKey:'R',label:'N · Pracownik B',time:'09:00–10:00',continued:false}]:[]}))
 }))};
}
function mounted(role='admin'){
 let cursor=0,mode='two',session={},active=true,revision=1,missing=false;const cells=[],effects=[],reads=[],captures=[],saved=[];
 let holdCapture=null;
 const scope={uid:'fixture',role,personKey:'P'};
 const same=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
 const react={
  useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
  useRef(value){const i=cursor++;return cells[i]??={current:value};},
  useMemo(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps))cells[i]={deps,value:fn()};return cells[i].value;},
  useEffect(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps)){let next={deps};cells[i]=next;effects.push(()=>{old?.cleanup?.();next.cleanup=fn();});}},
  createElement(type,props,...children){return {type,props:props||{},children};}
 };
 const native={Platform:{OS:'android'},StyleSheet:{create:x=>x},AppState:{currentState:'active',addEventListener:()=>({remove(){}})}};
 for(const n of ['ScrollView','Text','TouchableOpacity','View'])native[n]=n;
 const storage={getItem:async key=>key.startsWith('availability')?'1':null,setItem:async()=>{}};
 const mod={react,'react-native':native,'react-native-view-shot':{captureRef:async(ref,opts)=>{captures.push(opts);if(holdCapture)await holdCapture;return 'fixture://jpg';}},
  '@react-native-async-storage/async-storage':storage,'./apiClient':{api:()=>{},API_TOKEN_KEY:'fixture-token-key'},
  './kamagViewModel.mjs':{plusDays:(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)}},
  './scheduleRange.mjs':{planScheduleRange,readScheduleRange:async input=>{assert.equal(input.isCurrent(),true);reads.push({scope:input.scope,plan:input.plan});const f=fixture(input.plan,input.layers,revision);if(missing){f.ready=false;f.weeks[1]={week:f.weeks[1].week,status:'unavailable',days:[],dates:f.weeks[1].dates};}return f;}},
  './scheduleExportPresentation.mjs':presentation,'./scheduleRangeCapture.mjs':{captureVerifiedScheduleRange}};
 const out={};new Function('exports','require',code)(out,id=>mod[id]);
 const saveFile=async(uri,mime,name,guard)=>{if(!guard.authorize()||!await guard.authorizeFresh()||!guard.authorize())return false;saved.push(name);return true;};
 const render=()=>{cursor=0;const r=out.default({mode,onMode:v=>{mode=v},initialAnchor:'2027-01-04',scope,session,authorizeParent:()=>active,defaultPeople:{P,R},saveFile});effects.splice(0).forEach(fn=>fn());return r;};
 function flatten(x){
  if(Array.isArray(x))return x.flatMap(flatten);if(!x||typeof x!=='object')return [];
  if(typeof x.type==='function')return flatten(x.type({...x.props,children:x.children}));
  return [x,...flatten(x.children)];
 }
 function textOf(x){if(Array.isArray(x))return x.map(textOf).join(' ');if(!x)return '';if(typeof x==='object')return typeof x.type==='function'?textOf(x.type({...x.props,children:x.children})):textOf(x.children);return String(x);}
 const button=(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n).includes(label));
 const tick=()=>new Promise(r=>setImmediate(r));
 const ready=async()=>{let tree=render();await tick();tree=render();await tick();return render();};
 const measure=(tree,wholeHeight=500)=>{const layouts=flatten(tree).filter(x=>x.type==='View'&&typeof x.props.onLayout==='function');assert.ok(layouts.length);layouts.forEach((v,i)=>{const ref=v.props.ref;if(typeof ref==='function')ref({id:i});else if(ref)ref.current={id:i};v.props.onLayout({nativeEvent:{layout:{width:320,height:i===0?wholeHeight:350}}});});return render();};
 return {render,ready,button,textOf,measure,tick,reads,captures,saved,rev:()=>revision++,missing:()=>{missing=true;},session:()=>{session={};},hold:p=>holdCapture=p,mode:v=>mode=v,stop:()=>active=false};
}
test('actual mounted two-week view filter changes presentation but not authenticated identity',async()=>{
 const h=mounted(),tree=await h.ready();assert.match(h.textOf(tree),/2027-01-04\s+–\s+2027-01-17/);assert.match(h.textOf(tree),/MAG B/);
 h.button(tree,'Pracownik A').props.onPress();const selected=h.render();
 assert.match(h.textOf(selected),/MAG A/);assert.doesNotMatch(h.textOf(selected),/MAG B|N · Pracownik B/);
 assert.equal(h.reads.every(x=>x.scope.personKey==='P'&&x.scope.role==='admin'),true);
 const ready=h.measure(selected);assert.equal(h.button(ready,'Zapisz JPG zakresu').props.disabled,false);
 await h.button(ready,'Zapisz JPG zakresu').props.onPress();assert.equal(h.saved.length,1);assert.equal(h.captures.length,1);
});
test('employee uses own filter and same-layer privacy; month missing week never enables JPG',async()=>{
 const h=mounted('employee');let tree=await h.ready();assert.doesNotMatch(h.textOf(tree),/MAG B|N · Pracownik B|Pokaż pracownika/);
 h.missing();h.mode('month');tree=h.render();assert.doesNotMatch(h.textOf(tree),/MAG A/);await h.tick();tree=h.render();assert.match(h.textOf(tree),/Niepotwierdzone dane/);assert.equal(h.button(tree,'Zapisz JPG zakresu').props.disabled,true);
});
test('midcapture revision or session changes produce no saved JPG',async()=>{
 const h=mounted();let tree=h.measure(await h.ready());let release;h.hold(new Promise(r=>release=r));
 const pending=h.button(tree,'Zapisz JPG zakresu').props.onPress();await h.tick();assert.equal(h.captures.length,1);
 h.rev();release();await pending;assert.equal(h.saved.length,0);
 const b=mounted();tree=b.measure(await b.ready());let done;b.hold(new Promise(r=>done=r));
 const next=b.button(tree,'Zapisz JPG zakresu').props.onPress();await b.tick();b.session();b.render();done();await next;assert.equal(b.saved.length,0);
});
test('range capture requires every page before saving and reports partial explicitly',async()=>{
 const snapshot={ready:true,revision:1};const calls=[];
 let result=await captureVerifiedScheduleRange({snapshot,pages:[1,2],viewCurrent:()=>true,fresh:async()=>snapshot,capture:async n=>{calls.push('capture'+n);return 'fixture://'+n;},save:async(uri,name)=>{calls.push('save'+name);return name.includes('01-z-02');},name:'Grafik_2027-01'});
 assert.equal(result.status,'partial');assert.equal(result.saved,1);assert.equal(result.total,2);assert.deepEqual(calls.slice(0,2),['capture1','capture2']);
 result=await captureVerifiedScheduleRange({snapshot,pages:[1,2],viewCurrent:()=>true,fresh:async()=>snapshot,capture:async n=>{if(n===2)throw new Error('test');return 'fixture://'+n;},save:async()=>{throw new Error('must not save');},name:'Grafik_2027-01'});
 assert.equal(result.status,'capture-error');assert.equal(result.saved,0);
});

test('measured large range uses complete numbered week files, no cropped single image',async()=>{
 const h=mounted();let tree=h.measure(await h.ready(),1800);const button=h.button(tree,'Zapisz 2 ponumerowanych plików JPG');assert.ok(button);assert.equal(button.props.disabled,false);
 await button.props.onPress();assert.equal(h.saved.length,2);assert.ok(h.saved[0].includes('01-z-02'));assert.ok(h.saved[1].includes('02-z-02'));assert.equal(h.captures.length,2);
});
