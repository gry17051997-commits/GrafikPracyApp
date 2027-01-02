import test from 'node:test';
import assert from 'node:assert/strict';
import {monthDays,availabilityPayload,markDays} from '../kamagCalendar.mjs';

test('calendar December/January and leap month; overnight markers cross midnight',()=>{
 assert.equal(monthDays('2026-12-30').filter(Boolean).length,31);
 assert.equal(monthDays('2027-01-01').filter(Boolean).length,31);
 assert.equal(monthDays('2028-02-01').filter(Boolean).length,29);
 const marks=markDays([{startsAt:'2026-12-31T21:00:00Z',endsAt:'2027-01-01T05:00:00Z'}]);
 assert.equal(marks['2026-12-31'].length,1);assert.equal(marks['2027-01-01'].length,1);
});
test('MOJE KAMAG marker belongs only to Warsaw start day, including cancelled, year and DST boundaries',()=>{
 const night={source:'kamag',startsAt:'2027-01-14T17:00:00Z',endsAt:'2027-01-15T05:00:00Z'};
 const day={source:'kamag',startsAt:'2027-01-16T05:00:00Z',endsAt:'2027-01-16T17:00:00Z'};
 const newYear={source:'kamag',startsAt:'2026-12-31T17:00:00Z',endsAt:'2027-01-01T05:00:00Z',cancelledAt:'2026-12-30T12:00:00Z'};
 const spring={source:'kamag',startsAt:'2027-03-27T17:00:00Z',endsAt:'2027-03-28T04:00:00Z'};
 const autumn={source:'kamag',startsAt:'2027-10-30T16:00:00Z',endsAt:'2027-10-31T05:00:00Z'};
 const localNextDay={source:'kamag',startsAt:'2027-01-18T23:30:00Z',endsAt:'2027-01-19T05:00:00Z'};
 const main={source:'main',startsAt:night.startsAt,endsAt:night.endsAt};
 const availability={startsAt:night.startsAt,endsAt:night.endsAt};
 const marks=markDays([night,day,newYear,spring,autumn,localNextDay,main,availability]);
 assert.deepEqual(marks['2027-01-14'],[night,main,availability]);
 assert.deepEqual(marks['2027-01-15'],[main,availability]);
 assert.deepEqual(marks['2027-01-16'],[day]);
 assert.deepEqual(marks['2026-12-31'],[newYear]);
 assert.deepEqual(marks['2027-03-27'],[spring]);
 assert.deepEqual(marks['2027-10-30'],[autumn]);
 assert.deepEqual(marks['2027-01-19'],[localNextDay]);
 for(const date of ['2027-01-01','2027-03-28','2027-10-31','2027-01-18'])assert.equal(marks[date],undefined);
 assert.equal(markDays([{...night,endsAt:night.startsAt}])['2027-01-14'],undefined);
});
test('availability Warsaw explicit overnight and validation',()=>{
 const x=availabilityPayload({date:'2026-12-31',start:'22:00',end:'06:00',overnight:true,revision:0});
 assert.deepEqual(x,{startsAt:'2026-12-31T21:00:00.000Z',endsAt:'2027-01-01T05:00:00.000Z',expectedRevision:0});
 assert.throws(()=>availabilityPayload({date:'2026-12-31',start:'22:00',end:'06:00',overnight:false,revision:0}),/INVALID_INTERVAL/);
 assert.throws(()=>availabilityPayload({date:'2026-03-29',start:'02:30',end:'04:00',overnight:false,revision:0}),/NONEXISTENT_LOCAL_TIME/);
});

test('actual native JSX children stay text-wrapped for empty, planned, actual, cancelled and December→January',async()=>{
 const fs=await import('node:fs');const {createRequire}=await import('node:module');
 const require=createRequire(import.meta.url),babel=require('@babel/core');
 const model=await import('../kamagViewModel.mjs'),calendar=await import('../kamagCalendar.mjs');
 const cells=[];let cursor=0;
 const Fragment=Symbol('Fragment');
 const react={Fragment,useState(value){const i=cursor++;if(!(i in cells))cells[i]=typeof value==='function'?value():value;return [cells[i],v=>cells[i]=typeof v==='function'?v(cells[i]):v]},useRef(value){const i=cursor++;return cells[i]??={current:value}},useEffect(){},createElement(type,props,...children){return {type,props:props||{},children}}};
 const native={StyleSheet:{create:x=>x},AppState:{addEventListener:()=>({remove(){}})}};
 for(const n of ['View','ScrollView','Text','TextInput','TouchableOpacity'])native[n]=n;
 const modules={react,'react-native':native,'./apiClient':{},'./kamagViewModel.mjs':model,'./kamagCalendar.mjs':calendar,'./KamagCalendar':{MonthCalendar:'Calendar',TimeFields:'TimeFields'}};
 const source=fs.readFileSync(process.env.KAMAG_PANEL_SOURCE||new URL('../KamagPanel.js',import.meta.url),'utf8');
 const code=babel.transformSync(source,{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
 const out={};new Function('exports','require',code)(out,id=>modules[id]);
 const row=(i,date,props={})=>({id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),startsAt:date+'T05:00:00Z',endsAt:date+'T13:00:00Z',revision:1,shiftGrosz:38000,overtimeHourGrosz:3000,actualStartsAt:null,actualEndsAt:null,overtimeMinutes:0,corrections:[],cancelledAt:null,...props});
 const snapshot=shifts=>({personKey:'P',rates:{shiftGrosz:38000,overtimeHourGrosz:3000},shifts,mainShifts:[]});
 const render=()=>{cursor=0;return out.default({ownerUid:'fixture',role:'admin',people:{P:{name:'Fixture'}},activeKeys:['P']});};
 function check(node,parent=null){
  if(node==null||typeof node==='boolean')return;
  if(Array.isArray(node)){for(const child of node)check(child,parent);return;}
  if(typeof node==='string'||typeof node==='number'){assert.equal(parent,'Text','Raw native child '+JSON.stringify(node));return;}
  if(node.type===Fragment){check(node.children,parent);return;}
  if(typeof node.type==='function'){check(node.type({...node.props,children:node.children}),parent);return;}
  check(node.children,node.type);
 }
 for(const rows of [[],[row(1,'2026-12-30')],[row(2,'2026-12-30',{actualStartsAt:'2026-12-30T05:00:00Z',actualEndsAt:'2026-12-30T13:00:00Z'})],[row(3,'2026-12-30',{cancelledAt:'2026-12-29T05:00:00Z'})],[row(4,'2027-01-02')]]){
  cells.length=0;cells[0]=snapshot(rows);cells[1]=false;cells[4]='month';cells[5]='2026-12-30';
  check(render());cells[5]='2027-01-02';check(render());
 }
 const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x&&typeof x==='object'?[x,...flatten(x.children)]:[];
 const findButton=(tree,title)=>flatten(tree).find(x=>typeof x.type==='function'&&x.props.title===title);
 // The selected day details must agree with the monthly marker, while the
 // full period list retains the overnight shift and its real end timestamp.
 const overnight=row(9,'2027-01-14',{startsAt:'2027-01-14T17:00:00Z',endsAt:'2027-01-15T05:00:00Z'});
 cells.length=0;cells[0]=snapshot([overnight]);cells[1]=false;cells[4]='month';cells[5]='2027-01-14';
 const details=tree=>flatten(tree).filter(x=>x.type==='Text').map(x=>x.children.flat(Infinity).filter(v=>typeof v==='string'||typeof v==='number').join('')).filter(x=>x.startsWith('KAMAG:'));
 assert.deepEqual(details(render()),['KAMAG: 2027-01-14 18:00 → 2027-01-15 06:00']);
 cells[5]='2027-01-15';assert.deepEqual(details(render()),[]);

 cells.length=0;cells[0]=model.validateKamag({...snapshot([]),mainShifts:null,mainUnavailable:true});cells[1]=false;cells[4]='month';cells[5]='2027-01-02';
 let tree=render();check(tree);
 const add=findButton(tree,'Dodaj zmianę KAMAG');
 assert.equal(add.props.disabled,false);add.props.onPress();tree=render();check(tree);
 assert.equal(findButton(tree,'Sprawdź i zapisz zmianę KAMAG').props.disabled,true);
 const night=findButton(tree,'Nocna · 18:00–06:00');assert.ok(night);night.props.onPress();tree=render();check(tree);
 assert.equal(findButton(tree,'Nocna · 18:00–06:00').props.selected,true);
 assert.equal(findButton(tree,'Sprawdź i zapisz zmianę KAMAG').props.disabled,false);
 assert.equal(cells[6].endDate,'2027-01-03');assert.equal(cells[6].startTime,'18:00');
 findButton(tree,'Dzień ›').props.onPress();tree=render();check(tree);
 assert.equal(cells[6].startDate,'2027-01-03');assert.equal(cells[6].endDate,'2027-01-04');
 findButton(tree,'Dzienna · 06:00–18:00').props.onPress();tree=render();check(tree);
 assert.equal(cells[6].endDate,'2027-01-03');assert.equal(cells[6].endTime,'18:00');
 assert.ok(JSON.stringify(tree).includes('Kalendarz pokazuje tylko potwierdzone wpisy KAMAG'));
 assert.ok(JSON.stringify(tree).includes('Brak zapisanych wpisów KAMAG tego dnia.'));
 cells.length=0;cells[0]=model.validateKamag({...snapshot([]),mainShifts:[{hours:12}],mainUnavailable:true});cells[1]=false;cells[4]='month';cells[5]='2027-01-02';
 assert.equal(findButton(render(),'Dodaj zmianę KAMAG').props.disabled,true);
 // Historical nonstandard plan remains immutable, with separate actual fields.
 cells.length=0;cells[0]=model.validateKamag(snapshot([row(8,'2027-01-02')]));cells[1]=false;cells[4]='month';cells[5]='2027-01-02';
 tree=render();findButton(tree,'Rozlicz dawną zmianę').props.onPress();tree=render();check(tree);
 assert.equal(cells[6].planKind,'legacy');assert.ok(!findButton(tree,'Dzienna · 06:00–18:00'));assert.ok(!findButton(tree,'Nocna · 18:00–06:00'));
 assert.ok(JSON.stringify(tree).includes('Dawny nietypowy plan (bez edycji)'));
 assert.ok(JSON.stringify(tree).includes('Faktyczna godzina rozpoczęcia'));
 findButton(tree,'Anuluj edycję').props.onPress();tree=render();findButton(tree,'Kopiuj').props.onPress();tree=render();check(tree);
 assert.equal(cells[6].planKind,null);assert.equal(cells[6].revision,0);assert.equal(findButton(tree,'Zapisz zmianę KAMAG').props.disabled,true);
});

test('actual AvailabilityPanel actions use own session, revisioned save/cancel and fail closed',async()=>{
 const fs=await import('node:fs');const {createRequire}=await import('node:module');
 const require=createRequire(import.meta.url),babel=require('@babel/core'),model=await import('../kamagViewModel.mjs'),calendar=await import('../kamagCalendar.mjs');
 let cursor=0;const cells=[],effects=[],calls=[],Fragment=Symbol('Fragment');let items=[];let rejectWrite=false;
 const react={Fragment,useState(value){const i=cursor++;if(!(i in cells))cells[i]=typeof value==='function'?value():value;return [cells[i],v=>cells[i]=typeof v==='function'?v(cells[i]):v]},useRef(value){const i=cursor++;return cells[i]??={current:value}},useEffect(fn,deps){const i=cursor++,old=cells[i];if(JSON.stringify(old?.deps)!==JSON.stringify(deps)){cells[i]={deps};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn()})}},createElement(type,props,...children){return {type,props:props||{},children}}};
 const native={StyleSheet:{create:x=>x},AppState:{addEventListener:()=>({remove(){}})}};
 for(const n of ['View','ScrollView','Text'])native[n]=n;
 const modules={react,'react-native':native,'./kamagViewModel.mjs':model,'./kamagCalendar.mjs':calendar,'./KamagCalendar':{MonthCalendar:'Calendar',TimeFields:'TimeFields',CalendarButton:'Button'},'./apiClient':{openAvailabilitySession:async(uid,key)=>{
  assert.equal(uid,'fixture');assert.equal(key,'P');return {
    read:async range=>{calls.push(['read',range]);return {personKey:'P',intervals:items.slice()}},
    interval:async(id,p)=>{calls.push(['put',id,p]);if(rejectWrite)throw {status:409,code:'REVISION_CONFLICT'};const row={id,startsAt:p.startsAt,endsAt:p.endsAt,revision:p.expectedRevision+1,cancelledAt:null};items=items.filter(x=>x.id!==id).concat(row);return {interval:row};},
    cancel:async(id,revision)=>{calls.push(['delete',id,revision]);const row={...items.find(x=>x.id===id),revision:revision+1,cancelledAt:new Date().toISOString()};items=[row];return {interval:row};}
  };
 }}};
 const code=babel.transformSync(fs.readFileSync(new URL('../AvailabilityPanel.js',import.meta.url),'utf8'),{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
 const out={};new Function('exports','require',code)(out,id=>modules[id]);const root=out.default({ownerUid:'fixture',personKey:'P'});
 function render(){cursor=0;const tree=root.type(root.props);effects.splice(0).forEach(f=>f());return tree;}
 const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x&&typeof x==='object'?[x,...flatten(x.children)]:[];
 const find=(tree,title)=>flatten(tree).find(x=>x.type==='Button'&&x.props.title===title);
 const tick=()=>new Promise(r=>setImmediate(r));
 render();await tick();let tree=render();assert.ok(find(tree,'Zgłoś niedostępność'));
 find(tree,'Zgłoś niedostępność').props.onPress();tree=render();
 await find(tree,'Zapisz niedostępność').props.onPress();tree=render();
 const put=calls.find(x=>x[0]==='put');assert.equal(put[2].expectedRevision,0);assert.equal(items.length,1);
 find(tree,'Edytuj niedostępność').props.onPress();tree=render();
 const fields=flatten(tree).find(x=>x.type==='TimeFields');fields.props.onEnd('15:00');tree=render();
 await find(tree,'Zapisz niedostępność').props.onPress();tree=render();
 assert.equal(calls.filter(x=>x[0]==='put').at(-1)[2].expectedRevision,1);assert.equal(items[0].revision,2);
 find(tree,'Anuluj niedostępność').props.onPress();tree=render();await find(tree,'Potwierdź anulowanie').props.onPress();tree=render();
 assert.equal(calls.find(x=>x[0]==='delete')[2],2);assert.ok(items[0].cancelledAt);
 find(tree,'Zgłoś niedostępność').props.onPress();tree=render();rejectWrite=true;await find(tree,'Zapisz niedostępność').props.onPress();tree=render();
 assert.equal(find(tree,'Zapisz niedostępność').props.disabled,true);
 assert.ok(JSON.stringify(tree).includes('Wpis zmienił się na serwerze'));
});

test('MOJE monthly days distinguish main/blue and KAMAG/orange, preserving selected and cancelled state; availability stays generic',async()=>{
 const fs=await import('node:fs');const {createRequire}=await import('node:module');
 const require=createRequire(import.meta.url),babel=require('@babel/core');
 const model=await import('../kamagViewModel.mjs'),calendar=await import('../kamagCalendar.mjs');
 const react={createElement(type,props,...children){return {type,props:props||{},children}}};
 const native={Platform:{OS:'android'},StyleSheet:{create:x=>x}};
 for(const n of ['View','Text','TextInput','TouchableOpacity'])native[n]=n;
 const modules={react,'react-native':native,'./kamagViewModel.mjs':model,'./kamagCalendar.mjs':calendar};
 const source=fs.readFileSync(new URL('../KamagCalendar.js',import.meta.url),'utf8');
 const code=babel.transformSync(source,{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
 const out={};new Function('exports','require',code)(out,id=>modules[id]);
 const row=(source,startsAt,endsAt,cancelledAt=null)=>({source,startsAt,endsAt,cancelledAt});
 const rows=[
  row('main','2027-01-05T07:00:00Z','2027-01-05T19:00:00Z'),
  row('kamag','2027-01-05T17:00:00Z','2027-01-06T05:00:00Z'),
  row('kamag','2027-01-06T05:00:00Z','2027-01-06T17:00:00Z','2027-01-04T07:00:00Z'),
  row('kamag','2027-01-07T05:00:00Z','2027-01-07T17:00:00Z','2027-01-04T07:00:00Z'),
  row('main','2027-01-08T07:00:00Z','2027-01-08T19:00:00Z'),
  row('kamag','2027-01-09T17:00:00Z','2027-01-10T05:00:00Z'),
  row('kamag','2027-01-09T05:00:00Z','2027-01-09T17:00:00Z','2027-01-04T07:00:00Z')
 ];
 const expand=x=>Array.isArray(x)?x.flatMap(expand):x&&typeof x==='object'?(typeof x.type==='function'?expand(x.type({...x.props,children:x.children})):[x,...expand(x.children)]):[];
 const texts=x=>Array.isArray(x)?x.flatMap(texts):x&&typeof x==='object'?(typeof x.type==='function'?texts(x.type({...x.props,children:x.children})):texts(x.children)):typeof x==='string'||typeof x==='number'?[String(x)]:[];
 const style=x=>Object.assign({},...(Array.isArray(x)?x.filter(Boolean):[x]));
 let chosen=null;
 const render=(os,distinguishSources=true,items=rows,disabled=false)=>{
  native.Platform.OS=os;
  return out.MonthCalendar({date:'2027-01-05',onDate:v=>{chosen=v;},rows:items,distinguishSources,disabled});
 };
 const findDay=(tree,day)=>expand(tree).find(x=>x.type==='TouchableOpacity'&&x.props.accessibilityLabel.startsWith(day));
 const marks=day=>expand(day.children).filter(x=>x.props.testID?.startsWith('calendar-mark-')).map(x=>({kind:x.props.testID,...style(x.props.style)}));
 const checkRaw=(node,parent=null)=>{
  if(node==null||typeof node==='boolean')return;
  if(Array.isArray(node)){for(const child of node)checkRaw(child,parent);return;}
  if(typeof node==='string'||typeof node==='number'){assert.equal(parent,'Text');return;}
  if(typeof node.type==='function'){checkRaw(node.type({...node.props,children:node.children}),parent);return;}
  checkRaw(node.children,node.type);
 };
 for(const os of ['android','web']){
  const tree=render(os);checkRaw(tree);
  const both=findDay(tree,'2027-01-05');
  assert.equal(both.props.accessibilityState.selected,true);
  assert.equal(both.props['aria-pressed'],os==='web'?true:undefined);
  assert.equal(style(both.props.style).backgroundColor,'#274d8c');
  assert.match(both.props.accessibilityLabel,/Grafik główny: aktywne 1, anulowane 0/);
  assert.match(both.props.accessibilityLabel,/KAMAG: aktywne 1, anulowane 0/);
  assert.deepEqual(marks(both).map(x=>[x.kind,x.borderColor,x.backgroundColor]),[
   ['calendar-mark-main','#83b8ff','#83b8ff'],['calendar-mark-kamag','#ffad4d','#ffad4d']
  ]);
  assert.equal(marks(both).reduce((sum,m)=>sum+m.width,0)+4,20,'two dots fit compact day cell');
  const next=findDay(tree,'2027-01-06');assert.match(next.props.accessibilityLabel,/KAMAG: aktywne 0, anulowane 1/);
  assert.equal(marks(next)[0].backgroundColor,'transparent','previous night must not mask a cancelled day shift');
  const mixed=findDay(tree,'2027-01-09');assert.match(mixed.props.accessibilityLabel,/KAMAG: aktywne 1, anulowane 1/);
  assert.equal(marks(mixed)[0].backgroundColor,'#ffad4d','active and cancelled shifts starting same day remain active marker');
  const endOnly=findDay(tree,'2027-01-10');assert.equal(endOnly.props.accessibilityLabel,'2027-01-10');
  assert.deepEqual(marks(endOnly),[]);
  const cancelled=findDay(tree,'2027-01-07');assert.equal(marks(cancelled)[0].borderColor,'#ffad4d');
  assert.equal(marks(cancelled)[0].backgroundColor,'transparent');
  assert.match(cancelled.props.accessibilityLabel,/KAMAG: aktywne 0, anulowane 1/);
  assert.deepEqual(marks(findDay(tree,'2027-01-08')).map(x=>x.kind),['calendar-mark-main']);
  next.props.onPress();assert.equal(chosen,'2027-01-06');
  const legend=texts(tree).join(' ');assert.match(legend,/Grafik główny/);assert.match(legend,/KAMAG/);assert.match(legend,/○ tylko anulowane/);
  assert.match(texts(render(os,true,[])).join(' '),/Grafik główny.*KAMAG/);
  assert.equal(findDay(render(os,true,rows,true),'2027-01-05').props.disabled,true);
  const generic=render(os,false,rows);
  assert.equal(marks(findDay(generic,'2027-01-05')).length,0);
  assert.equal(findDay(generic,'2027-01-05').props.accessibilityLabel,'2027-01-05 · wpisy: 2');
  assert.match(texts(findDay(generic,'2027-01-05')).join(' '),/●/);
  assert.match(texts(generic).join(' '),/○ anulowany/);
  assert.doesNotMatch(texts(generic).join(' '),/Grafik główny|KAMAG/);
 }
 assert.match(fs.readFileSync(new URL('../KamagPanel.js',import.meta.url),'utf8'),/<MonthCalendar[^>]+rows=\{calendarRows\} distinguishSources /);
 assert.doesNotMatch(fs.readFileSync(new URL('../AvailabilityPanel.js',import.meta.url),'utf8'),/distinguishSources/);
});


async function pendingAvailabilityFixture(mode){
 const fs=await import('node:fs');const {createRequire}=await import('node:module');
 const require=createRequire(import.meta.url),babel=require('@babel/core'),model=await import('../kamagViewModel.mjs'),calendar=await import('../kamagCalendar.mjs');
 let cursor=0,cells=[],effects=[],calls=[],timers=new Map(),seq=0,resolveWrite,rejectWrite,writeRow,readGate=null;
 const month=model.warsawFields(new Date()).date;
 const base={id:'00000000-0000-4000-8000-000000000001',startsAt:model.localIso(month,'06:00'),endsAt:model.localIso(month,'14:00'),revision:1,cancelledAt:null};
 let items=mode==='delete'||mode==='noop'?[base]:[];
 const react={Fragment:Symbol('Fragment'),useState(value){const i=cursor++;const target=cells;if(!(i in target))target[i]=typeof value==='function'?value():value;return [target[i],v=>target[i]=typeof v==='function'?v(target[i]):v]},useRef(value){const i=cursor++;return cells[i]??={current:value}},useEffect(fn,deps){const i=cursor++,old=cells[i],target=cells;if(JSON.stringify(old?.deps)!==JSON.stringify(deps)){target[i]={deps};effects.push(()=>{old?.cleanup?.();target[i].cleanup=fn()})}},createElement(type,props,...children){return {type,props:props||{},children}}};
 const native={StyleSheet:{create:x=>x},AppState:{addEventListener:()=>({remove(){}})}};
 for(const n of ['View','ScrollView','Text'])native[n]=n;
 const modules={react,'react-native':native,'./kamagViewModel.mjs':model,'./kamagCalendar.mjs':calendar,'./KamagCalendar':{MonthCalendar:'Calendar',TimeFields:'TimeFields',CalendarButton:'Button'},'./apiClient':{openAvailabilitySession:async(uid,key)=>({
   read:async range=>{calls.push(['read',uid,key,range]);if(readGate){const wait=readGate;readGate=null;await wait;}return {personKey:key,intervals:uid==='fixture'?items.slice():[]}},
   interval:async(id,p)=>{calls.push(['put',uid,id,p]);writeRow=mode==='noop'?{...base}:{id,startsAt:p.startsAt,endsAt:p.endsAt,revision:p.expectedRevision+1,cancelledAt:null};return new Promise((r,j)=>{resolveWrite=r;rejectWrite=j})},
   cancel:async(id,revision)=>{calls.push(['delete',uid,id,revision]);writeRow={...base,revision:revision+1,cancelledAt:new Date().toISOString()};return new Promise((r,j)=>{resolveWrite=r;rejectWrite=j})}
 })}};
 const code=babel.transformSync(fs.readFileSync(new URL('../AvailabilityPanel.js',import.meta.url),'utf8'),{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
 const out={};new Function('exports','require','setTimeout','clearTimeout',code)(out,id=>modules[id],(fn,ms)=>{const id=++seq;timers.set(id,{fn,ms});return id},id=>timers.delete(id));
 let root=out.default({ownerUid:'fixture',personKey:'P'});
 function render(){cursor=0;const tree=root.type(root.props);effects.splice(0).forEach(f=>f());return tree;}
 const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x&&typeof x==='object'?[x,...flatten(x.children)]:[];
 const find=(tree,title)=>flatten(tree).find(x=>x.type==='Button'&&x.props.title===title);
 const tick=()=>new Promise(r=>setImmediate(r));
 function remount(uid='fixture',key='P'){for(const cell of cells)cell?.cleanup?.();cells=[];effects=[];root=out.default({ownerUid:uid,personKey:key});return render();}
 return {calls,render,find,tick,remount,holdRead(){let release;readGate=new Promise(r=>release=r);return release;},expire(){const timer=[...timers.values()].find(x=>x.ms===15000);assert.ok(timer,'bounded UI uncertainty timer');timer.fn();},settle(overrides={}){const row={...writeRow,...overrides};if(overrides.endsAt===null)row.endsAt=new Date(Date.parse(writeRow.endsAt)+3600000).toISOString();items=items.filter(x=>x.id!==row.id).concat(row);resolveWrite({interval:row})},reject(e){rejectWrite(e)}};
}
for(const mode of ['put','delete'])test('actual availability '+mode+' timeout allows read but not a second mutation; reconciliation survives remount',async()=>{
 const h=await pendingAvailabilityFixture(mode);h.render();await h.tick();let tree=h.render(),save;
 if(mode==='put'){h.find(tree,'Zgłoś niedostępność').props.onPress();tree=h.render();save=h.find(tree,'Zapisz niedostępność');}
 else{h.find(tree,'Anuluj niedostępność').props.onPress();tree=h.render();save=h.find(tree,'Potwierdź anulowanie');}
 const pending=save.props.onPress();await h.tick();assert.equal(h.calls.filter(c=>c[0]===mode).length,1);
 h.expire();tree=h.render();assert.equal(h.find(tree,'Odśwież niedostępność').props.disabled,false);
 assert.ok(JSON.stringify(tree).includes('niepotwierdzony'));
 await h.find(tree,'Odśwież niedostępność').props.onPress();tree=h.render();assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,true);
 save.props.onPress();await h.tick();assert.equal(h.calls.filter(c=>c[0]===mode).length,1);
 tree=h.remount('other','Q');await h.tick();tree=h.render();assert.ok(!JSON.stringify(tree).includes('niepotwierdzony'));assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,false);
 tree=h.remount();await h.tick();tree=h.render();assert.ok(JSON.stringify(tree).includes('niepotwierdzony'));assert.equal(h.find(tree,'Odśwież niedostępność').props.disabled,false);
 await h.find(tree,'Odśwież niedostępność').props.onPress();tree=h.render();assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,true);
 h.settle();await pending;await h.tick();tree=h.render();assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,true);
 await h.find(tree,'Odśwież niedostępność').props.onPress();tree=h.render();assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,false);assert.ok(JSON.stringify(tree).includes('potwierdzony przez odczyt'));
 assert.equal(h.calls.filter(c=>c[0]===mode).length,1);
});

test('availability read started while mutation still pending cannot reconcile when it finishes later',async()=>{
 const h=await pendingAvailabilityFixture('put');h.render();await h.tick();let tree=h.render();
 h.find(tree,'Zgłoś niedostępność').props.onPress();tree=h.render();const pending=h.find(tree,'Zapisz niedostępność').props.onPress();await h.tick();h.expire();tree=h.render();
 const releaseRead=h.holdRead(),early=h.find(tree,'Odśwież niedostępność').props.onPress();await h.tick();
 h.settle();await pending;releaseRead();await early;tree=h.render();
 assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,true);
 await h.find(tree,'Odśwież niedostępność').props.onPress();tree=h.render();assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,false);
 assert.equal(h.calls.filter(c=>c[0]==='put').length,1);
});

for(const [label,error,unlocked] of [
 ['contract rejection',{status:409,code:'REVISION_CONFLICT'},true],
 ['unknown transport',new Error('lost response'),false],
 ['generic HTTP 409',{status:409,code:'UNKNOWN'},false],
 ['server failure',{status:503,code:'SERVER_UNAVAILABLE'},false]
])test('availability timeout followed by '+label+' requires fresh read; only explicit rejection unlocks',async()=>{
 const h=await pendingAvailabilityFixture('put');h.render();await h.tick();let tree=h.render();
 h.find(tree,'Zgłoś niedostępność').props.onPress();tree=h.render();const pending=h.find(tree,'Zapisz niedostępność').props.onPress();await h.tick();h.expire();tree=h.render();
 h.reject(error);await pending;await h.tick();tree=h.render();
 assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,true);
 await h.find(tree,'Odśwież niedostępność').props.onPress();tree=h.render();
 assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,!unlocked);
 assert.equal(JSON.stringify(tree).includes('Serwer odrzucił zapis'),unlocked);
 assert.equal(h.calls.filter(c=>c[0]==='put').length,1);
});

for(const delayed of [false,true])test('exact unchanged availability PUT '+(delayed?'after timeout':'without timeout')+' is an explicit no-op, not mutation success',async()=>{
 const h=await pendingAvailabilityFixture('noop');h.render();await h.tick();let tree=h.render();
 h.find(tree,'Edytuj niedostępność').props.onPress();tree=h.render();const pending=h.find(tree,'Zapisz niedostępność').props.onPress();await h.tick();
 if(delayed){h.expire();tree=h.render();assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,true);}
 h.settle();await pending;await h.tick();tree=h.render();
 if(delayed){assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,true);await h.find(tree,'Odśwież niedostępność').props.onPress();tree=h.render();}
 assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,false);
 assert.ok(JSON.stringify(tree).includes('Przedział nie zmienił się'));
 assert.ok(!JSON.stringify(tree).includes('Zapis potwierdzony przez serwer.'));
 assert.equal(h.calls.filter(c=>c[0]==='put').length,1);
});

for(const [label,overrides] of [
 ['skipped revision',{revision:3}],
 ['changed interval',{endsAt:null}]
])test('actual availability DELETE malformed ACK '+label+' after timeout does not reconcile a matching forged read',async()=>{
 const h=await pendingAvailabilityFixture('delete');h.render();await h.tick();let tree=h.render();
 h.find(tree,'Anuluj niedostępność').props.onPress();tree=h.render();const pending=h.find(tree,'Potwierdź anulowanie').props.onPress();await h.tick();
 const original=h.calls.find(c=>c[0]==='delete');assert.equal(original[3],1);
 h.expire();tree=h.render();assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,true);
 h.settle(overrides);await pending;await h.tick();tree=h.render();
 await h.find(tree,'Odśwież niedostępność').props.onPress();tree=h.render();
 assert.equal(h.find(tree,'Zgłoś niedostępność').props.disabled,true);
 assert.ok(JSON.stringify(tree).includes('niepotwierdzony'));
 assert.ok(!JSON.stringify(tree).includes('Stan zapisu potwierdzony'));
 assert.equal(h.calls.filter(c=>c[0]==='delete').length,1);
});
