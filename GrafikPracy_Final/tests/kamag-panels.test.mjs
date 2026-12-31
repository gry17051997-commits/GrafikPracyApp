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
