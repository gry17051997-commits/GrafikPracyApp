import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveHistoryVehicles, fleetFailureState} from '../historyVehicleSelection.mjs';
const vehicle=(id,registration,latitude=null,longitude=null,observed_at=null)=>({id,registration,latitude,longitude,observed_at});
const a=vehicle('a','ABC'),b=vehicle('b','DEF',10,10,'2026-01-01T10:00:00Z');
test('history uses authorized requested vehicle even without current coordinates',()=>{
 const result=resolveHistoryVehicles([a,b],'ABC');
 assert.equal(result.historyVehicle.id,'a'); assert.equal(result.location.id,'b');
 assert.equal(resolveHistoryVehicles([a],'ABC').location,null); assert.deepEqual(result.fleet.map(x=>x.id),['b']);
});
test('history selection stays stable independent of last GPS and row order',()=>{
 assert.equal(resolveHistoryVehicles([a,b],'','b').historyVehicle.id,'b');
 assert.equal(resolveHistoryVehicles([b,a],'','a').historyVehicle.id,'a');
 assert.equal(resolveHistoryVehicles([b],'','a').historyVehicle.id,'b');
});
test('valid empty list is distinct from malformed response and retained stale access',()=>{
 assert.equal(resolveHistoryVehicles([],'','a').historyVehicle,null);
 assert.throws(()=>resolveHistoryVehicles({vehicles:[]},''),/FLEET_INVALID_RESPONSE/);
 assert.throws(()=>resolveHistoryVehicles([{}],''),/FLEET_INVALID_RESPONSE/);
 for(const status of [401,403])assert.equal(fleetFailureState({status}).clear,true);
 for(const status of [429,500])assert.equal(fleetFailureState({status}).clear,false);
});
test('null, blank, nonfinite and out-of-range positions do not become map markers',()=>{
 const result=resolveHistoryVehicles([a,vehicle('c','C','',10),vehicle('d','D',Infinity,10),vehicle('e','E',100,10),b],'ABC');
 assert.deepEqual(result.fleet.map(x=>x.id),['b']); assert.equal(result.historyVehicle.id,'a');
});

test('dashboard labels fallback vehicle explicitly and suppresses unrelated report suggestions',async()=>{
 const {readFileSync}=await import('node:fs');
 const dashboard=readFileSync(new URL('../LiveLocationDashboard.js',import.meta.url),'utf8');
 assert.match(dashboard,/const fallbackPosition=/);
 assert.match(dashboard,/if\(location&&!stale&&!fallbackPosition\)/);
 assert.match(dashboard,/Brak pozycji GPS wybranego pojazdu/);
 assert.match(dashboard,/POZYCJA POJAZDU:/);
});

test('fleet retry is visibly busy while the bounded read is running',async()=>{
 const {readFileSync}=await import('node:fs');
 const dashboard=readFileSync(new URL('../LiveLocationDashboard.js',import.meta.url),'utf8');
 const client=readFileSync(new URL('../apiClient.js',import.meta.url),'utf8');
 assert.match(dashboard,/inFlight=true;setFleetLoading\(true\)/);
 assert.match(dashboard,/finally\{inFlight=false;if\(active\)setFleetLoading\(false\)/);
 assert.match(dashboard,/disabled=\{fleetLoading\}/);
 assert.match(dashboard,/POBIERANIE POJAZDÓW…/);
 assert.match(client,/api\('\/gps\/vehicles',\{timeoutMs:20000\}\)/);
});

test('manual history choice stays separate from live automatic target and includes no-fix vehicles',async()=>{
 const {updateHistorySelection,chooseHistoryVehicle}=await import('../historyVehicleSelection.mjs');
 const c=vehicle('c','GHI',11,11,'2026-01-01T11:00:00Z');
 const result=resolveHistoryVehicles([a,b,c],'DEF');
 assert.deepEqual(result.authorized.map(x=>x.id),['a','b','c']);
 let state=updateHistorySelection({},result);
 assert.equal(state.historyVehicle.id,'b');
 state=chooseHistoryVehicle(state,'a');
 assert.equal(state.historyVehicle.id,'a');
 assert.equal(result.location.id,'b');
 const poll=resolveHistoryVehicles([c,b,a],'DEF','b');
 state=updateHistorySelection(state,poll);
 assert.equal(state.historyVehicle.id,'a');
 assert.equal(poll.location.id,'b');
 assert.equal(state.manualVehicleId,'a');
});

test('removed or denied vehicles drop manual choice; stale or foreign selection cannot revive it',async()=>{
 const {updateHistorySelection,chooseHistoryVehicle}=await import('../historyVehicleSelection.mjs');
 let state=updateHistorySelection({},resolveHistoryVehicles([a,b],'DEF'));
 state=chooseHistoryVehicle(state,'a');
 state=updateHistorySelection(state,resolveHistoryVehicles([b],'DEF'));
 assert.equal(state.historyVehicle.id,'b');assert.equal(state.manualVehicleId,'');
 assert.equal(chooseHistoryVehicle(state,'a'),state);
 state=updateHistorySelection(state,resolveHistoryVehicles([],'DEF'));
 assert.equal(state.historyVehicle,null);assert.deepEqual(state.authorized,[]);
 state=updateHistorySelection(state,resolveHistoryVehicles([a,b],'DEF'));
 assert.equal(state.historyVehicle.id,'b');
});

test('rapid A→B→A advances mount revision even when updates are batched',async()=>{
 const {updateHistorySelection,chooseHistoryVehicle}=await import('../historyVehicleSelection.mjs');
 let state=updateHistorySelection({},resolveHistoryVehicles([a,b],'ABC'));
 const first=state.revision;
 state=chooseHistoryVehicle(state,'b');
 state=chooseHistoryVehicle(state,'a');
 assert.equal(state.historyVehicle.id,'a');assert.equal(state.revision,first+2);
 assert.equal(chooseHistoryVehicle(state,'invalid'),state);
 assert.equal(chooseHistoryVehicle(state,'a').revision,state.revision);
});

test('malformed or ambiguous fleet cannot authorize selection and clears context',()=>{
 for(const rows of [
  [{vehicle_id:'A',id:'B',registration:'FIX-A'}],
  [{vehicle_id:'A',registration:'FIX-A'},{id:'A',registration:'FIX-B'}],
  [{id:' '}],[{id:{unexpected:true}}],[{vehicle_id:'',id:'A'}]
 ])assert.throws(()=>resolveHistoryVehicles(rows,''),/FLEET_INVALID_RESPONSE/);
 assert.equal(resolveHistoryVehicles([{vehicle_id:'A',id:'A'}],'').historyVehicle.id,'A');
 const invalid=fleetFailureState(new Error('FLEET_INVALID_RESPONSE'));
 assert.equal(invalid.clear,true);
 assert.match(invalid.message,/Nieprawidłowa/);
 assert.equal(fleetFailureState({status:503}).clear,false);
});

test('selector exposes pressed state on web and native selected state',async()=>{
 const {readFileSync}=await import('node:fs');
 const dashboard=readFileSync(new URL('../LiveLocationDashboard.js',import.meta.url),'utf8');
 assert.match(dashboard,/accessibilityState=\{\{selected\}\} aria-pressed=\{Platform\.OS==='web'\?selected:undefined\}/);
});


// Mount the actual transpiled component with deterministic hook lifecycle and
// execute its generated inline Leaflet renderer. No network, native device,
// production credentials or real coordinates are needed for these fixtures.
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import * as historySelection from '../historyVehicleSelection.mjs';
const require=createRequire(import.meta.url),babel=require('@babel/core');
const dashboardSource=readFileSync(new URL('../LiveLocationDashboard.js',import.meta.url),'utf8');
const dashboardCode=babel.transformSync(dashboardSource,{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
function leafRenderer(html){
 let markers=[],polylines=[],clears=0;
 const map={setView(){return this;},fitBounds(){},invalidateSize(){},whenReady(fn){fn();},removeLayer(){}};
 const group={addTo(){return this;},clearLayers(){clears++;markers=[];polylines=[];}};
 const L={map:()=>map,canvas:()=>({}),tileLayer:()=>({addTo(){return this;},on(){}}),layerGroup:()=>group,
  circleMarker:(xy,opts)=>{const marker={xy,opts};return {addTo(){markers.push(marker);return this;},bindTooltip(label){marker.label=label;return this;},bindPopup(){return this;}};},
  polygon:()=>({addTo(){return this;}}),polyline:(points,opts)=>({addTo(){polylines.push({points,opts});return this;}})};
 const window={addEventListener(){}};
 const script=html.match(/<script>([\s\S]*)<\/script>/)?.[1];
 assert.ok(script,'actual inline map renderer');
 new Function('L','window','document','requestAnimationFrame','setTimeout',script)(L,window,{getElementById:()=>({style:{}})},fn=>fn(),()=>{});
 return {labels:()=>markers.map(x=>x.label).sort(),positions:()=>markers.map(x=>x.xy),polylines:()=>polylines.map(x=>x.points),clears:()=>clears,inject:js=>new Function('window',js)(window)};
}
function mountDashboard(platform='web',initial=[],options={}){
 let cursor=0,dirty=false,tick=0,tree,answer=initial,effects=[],priorNativeRef=null,networkCalls=0;
 let now=options.now??Date.now();
 class FixtureDate extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
 const cells=[],gpsCalls=[],matchedCalls=[],injections=[];
 const same=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
 const react={
  Fragment:'Fragment',
  useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return [cells[i],v=>{const next=typeof v==='function'?v(cells[i]):v;if(!Object.is(next,cells[i])){cells[i]=next;dirty=true;}}];},
  useRef(value){const i=cursor++;return cells[i]??={current:value};},
  useMemo(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps))cells[i]={deps,value:fn()};return cells[i].value;},
  useEffect(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps)){const next={deps};cells[i]=next;effects.push(()=>{old?.cleanup?.();next.cleanup=fn();});}},
  createElement(type,props,...children){return {type,props:props||{},children};}
 };
 const native={Platform:{OS:platform},Alert:{alert(){}},Linking:{openURL(){networkCalls++;throw Error('unexpected external launch');}}};
 for(const n of ['Modal','ScrollView','Text','TextInput','TouchableOpacity','View'])native[n]=n;
 const modules={react,'react-native':native,'react-native-webview':{WebView:'WebView'},'./TripHistoryPanel':{__esModule:true,default:'TripHistoryPanel'},
  './warehouseLocations':{getWarehouseLocations:()=>[]},'./hooks/useSecondTicker':{__esModule:true,default:ms=>ms===10000?tick:0},
  './historyVehicleSelection.mjs':historySelection,
  './apiClient':{api(){networkCalls++;throw Error('unexpected generic API');},async apiGetGps(){gpsCalls.push(answer);if(answer instanceof Error)throw answer;return answer;},async apiGetMatchedHistory(id){matchedCalls.push(id);return {history:options.matchedRows??[],matched:false,matchedSegments:[]};}}};
 const out={};
 new Function('exports','require','setTimeout','clearTimeout','fetch','process','Date',dashboardCode)(out,id=>{
  assert.ok(Object.hasOwn(modules,id),'unexpected module '+id);return modules[id];
 },()=>({fixtureTimer:true}),()=>{},()=>{networkCalls++;throw Error('unexpected geocoder/network');},{env:{}},FixtureDate);
 const props={vehicleRegistration:'FIX-A',warehouseGeo:{},reportHistory:[],personColors:{},times:options.times??{},weeks:options.weeks??{},weekConfigs:options.weekConfigs??{},hours:options.hours??10,cloudUser:{uid:'fixture',role:'employee',personKey:'P'}};
 const find=(node,predicate)=>{if(!node)return null;if(Array.isArray(node)){for(const child of node){const hit=find(child,predicate);if(hit)return hit;}return null;}if(typeof node!=='object')return null;if(predicate(node))return node;return find(node.children,predicate);};
 const textContent=node=>Array.isArray(node)?node.map(textContent).join(''):node&&typeof node==='object'?textContent(node.children):typeof node==='string'||typeof node==='number'?String(node):'';
 function render(){
  cursor=0;dirty=false;
  const outer=out.default(props);tree=typeof outer.type==='function'?outer.type(outer.props):outer;
  const nativeNode=find(tree,n=>n.type==='WebView');
  if(!nativeNode&&priorNativeRef){priorNativeRef.current=null;priorNativeRef=null;}
  const pending=effects;effects=[];pending.forEach(fn=>fn());
  return tree;
 }
 async function settle(){
  for(let i=0;i<30;i++){
   await Promise.resolve();await Promise.resolve();
   if(dirty)render();
   else{await Promise.resolve();if(!dirty&&!effects.length)return tree;}
  }
  throw Error('dashboard fixture did not settle');
 }
 async function refresh(next){answer=next;tick++;render();await settle();}
 async function advance(clock){now=clock;tick++;render();await settle();}
 function attachNative(){
  const n=find(tree,x=>x.type==='WebView');assert.ok(n);
  const renderer=leafRenderer(n.props.source.html);priorNativeRef=n.props.ref;
  priorNativeRef.current={injectJavaScript(js){injections.push(js);renderer.inject(js);}};
  n.props.onLoadEnd();return renderer;
 }
 const markers=()=>{const n=find(tree,x=>x.type==='iframe');return n?leafRenderer(n.props.srcDoc):null;};
 return {render,settle,refresh,advance,attachNative,markers,find:p=>find(tree,p),text:()=>textContent(tree),gpsCalls,matchedCalls,injections,networkCalls:()=>networkCalls};
}
const fix=(id,lat,lon,timestamp='2027-01-01T08:00:00Z')=>({id,registration:'FIX-'+id,latitude:lat,longitude:lon,observed_at:timestamp});
const fixA=fix('A',51,16),fixB=fix('B',51.1,16.1,'2027-01-01T08:01:00Z'),fixC=fix('C',null,null),fixBad=fix('BAD',100,16);

test('mounted WWW fleet map renders zero, one and every authorized valid fix without changing selected history',async()=>{
 const app=mountDashboard('web',[]);
 app.render();await app.settle();
 assert.equal(app.markers(),null);assert.match(app.text(),/Mapa pojawi się po odebraniu lokalizacji/);
 await app.refresh([fixA,fixC,fixBad]);
 assert.deepEqual(app.markers().labels(),['FIX-A']);
 await app.refresh([fixA,fixB,fixC,fixBad]);
 assert.deepEqual(app.markers().labels(),['FIX-A','FIX-B']);
 assert.deepEqual(app.markers().positions().sort((x,y)=>x[0]-y[0]),[[51,16],[51.1,16.1]]);
 const history=()=>app.find(n=>n.type==='TripHistoryPanel')?.props.vehicleId;
 assert.equal(history(),'A');const matchedBefore=app.matchedCalls.slice();
 const choose=app.find(n=>n.props.accessibilityLabel==='Historia tras: FIX-C');
 assert.ok(choose);choose.props.onPress();app.render();await app.settle();
 assert.equal(history(),'C');assert.deepEqual(app.markers().labels(),['FIX-A','FIX-B']);
 assert.deepEqual(app.matchedCalls,matchedBefore);
 await app.refresh([fixB,fixC,fixBad]);
 assert.deepEqual(app.markers().labels(),['FIX-B']);assert.equal(history(),'C');
 await app.refresh([fixC,fixBad]);
 assert.equal(app.markers(),null);assert.match(app.text(),/Mapa pojawi się po odebraniu lokalizacji/);assert.equal(history(),'C');
 await app.refresh([]);assert.equal(app.markers(),null);assert.equal(history(),undefined);
 assert.equal(app.networkCalls(),0);
});
test('mounted WWW fleet transient errors retain last good markers; deny/malformed clears, successful refresh replaces stale markers',async()=>{
 const app=mountDashboard('web',[fixA,fixB]);
 app.render();await app.settle();assert.deepEqual(app.markers().labels(),['FIX-A','FIX-B']);
 const transient=Object.assign(new Error('fixture transient'),{status:503});
 await app.refresh(transient);assert.deepEqual(app.markers().labels(),['FIX-A','FIX-B']);assert.match(app.text(),/Nie udało się pobrać listy pojazdów/);
 await app.refresh([fix('B',52,17)]);
 assert.deepEqual(app.markers().labels(),['FIX-B']);assert.deepEqual(app.markers().positions(),[[52,17]]);
 const denied=Object.assign(new Error('fixture denied'),{status:403});
 await app.refresh(denied);assert.equal(app.markers(),null);assert.equal(app.find(n=>n.type==='TripHistoryPanel'),null);
 await app.refresh([fixA]);assert.deepEqual(app.markers().labels(),['FIX-A']);
 await app.refresh([fixA,fixA]);assert.equal(app.markers(),null);assert.match(app.text(),/Nieprawidłowa lista pojazdów/);
 assert.equal(app.networkCalls(),0);
});
test('mounted Android keeps existing WebView and actual renderer receives the full fleet, replaces markers on refresh',async()=>{
 const app=mountDashboard('android',[fixA,fixB,fixC,fixBad]);app.render();await app.settle();
 assert.equal(app.markers(),null);
 const view=app.find(n=>n.type==='WebView');assert.ok(view);assert.equal(view.props.key,'gps-live-map');
 const renderer=app.attachNative();assert.deepEqual(renderer.labels(),['FIX-A','FIX-B']);
 const before=renderer.clears(),originalHtml=view.props.source.html;
 await app.refresh([fix('B',52,17),fixC]);assert.deepEqual(renderer.labels(),['FIX-B']);assert.deepEqual(renderer.positions(),[[52,17]]);assert.ok(renderer.clears()>before);
 const after=app.find(n=>n.type==='WebView');assert.equal(after.props.key,'gps-live-map');assert.equal(after.props.source.html,originalHtml);
 await app.refresh([]);assert.equal(app.find(n=>n.type==='WebView'),null);assert.match(app.text(),/Mapa pojawi się po odebraniu lokalizacji/);
 assert.equal(app.networkCalls(),0);
});


// Exercise the exact shift-window helper and mounted current-trail data flow
// on explicit Warsaw civil time rather than the test runner's default zone.
const windowSource=dashboardSource.slice(dashboardSource.indexOf('const getCurrentShiftWindow='),dashboardSource.indexOf('const buildLiveMapData='));
assert.ok(windowSource.startsWith('const getCurrentShiftWindow='));
const currentWindow=new Function(windowSource+'\nreturn getCurrentShiftWindow;')();
const localAt=value=>new Date(value);
const ms=value=>Date.parse(value);
async function warsaw(fn){
 const prior=process.env.TZ;process.env.TZ='Europe/Warsaw';
 try{assert.equal(localAt('2027-01-04T00:00+01:00').getTimezoneOffset(),-60);return await fn();}
 finally{if(prior===undefined)delete process.env.TZ;else process.env.TZ=prior;}
}
const expectedWindow=(number,start,end)=>({number,start:ms(start),end:ms(end)});
const official8={s1:'06:00',e1:'14:00',s2:'14:00',e2:'22:00'};
const official10={s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'};
test('actual live shift helper uses official explicit 8h default boundaries, preserves no-active gap and 10/12 defaults',()=>warsaw(()=>{
 const week='2027-01-04',window=(at,hours)=>currentWindow(localAt(at),{}, {},{[week]:{hours}},10);
 for(const hours of [8,'8']){
  assert.deepEqual(window('2027-01-04T13:59+01:00',hours),expectedWindow(1,'2027-01-04T06:00+01:00','2027-01-04T14:00+01:00'));
  for(const at of ['2027-01-04T14:00+01:00','2027-01-04T21:59+01:00'])assert.deepEqual(window(at,hours),expectedWindow(2,'2027-01-04T14:00+01:00','2027-01-04T22:00+01:00'));
  for(const at of ['2027-01-04T22:00+01:00','2027-01-05T01:00+01:00','2027-01-05T05:59+01:00'])assert.equal(window(at,hours),null);
 }
 assert.deepEqual(window('2027-01-04T15:59+01:00',10),expectedWindow(1,'2027-01-04T06:00+01:00','2027-01-04T16:00+01:00'));
 assert.deepEqual(window('2027-01-05T01:00+01:00','10'),expectedWindow(2,'2027-01-04T16:00+01:00','2027-01-05T02:00+01:00'));
 assert.deepEqual(window('2027-01-04T17:59+01:00',12),expectedWindow(1,'2027-01-04T06:00+01:00','2027-01-04T18:00+01:00'));
 assert.deepEqual(window('2027-01-05T05:59+01:00','12'),expectedWindow(2,'2027-01-04T18:00+01:00','2027-01-05T06:00+01:00'));
}));
test('actual helper preserves custom week clocks, individual overrides, global fallback and different neighboring weeks',()=>warsaw(()=>{
 const week='2027-01-04',next='2027-01-11',custom={s1:'08:00',e1:'16:00',s2:'22:00',e2:'06:00'};
 const configs={[week]:{hours:8,times:custom},[next]:{hours:10}},weeks={[week]:[{shifts:[{startTime:'09:00',endTime:'17:00'}]}]};
 assert.deepEqual(currentWindow(localAt('2027-01-04T09:00+01:00'),official10,weeks,configs,10),expectedWindow(1,'2027-01-04T09:00+01:00','2027-01-04T17:00+01:00'));
 assert.equal(currentWindow(localAt('2027-01-04T08:30+01:00'),official10,weeks,configs,10),null);
 assert.deepEqual(currentWindow(localAt('2027-01-05T15:00+01:00'),official10,weeks,configs,10),expectedWindow(1,'2027-01-05T08:00+01:00','2027-01-05T16:00+01:00'));
 assert.deepEqual(currentWindow(localAt('2027-01-11T01:00+01:00'),official10,weeks,configs,10),expectedWindow(2,'2027-01-10T22:00+01:00','2027-01-11T06:00+01:00'));
 assert.deepEqual(currentWindow(localAt('2027-01-11T06:00+01:00'),official10,weeks,configs,10),expectedWindow(1,'2027-01-11T06:00+01:00','2027-01-11T16:00+01:00'));
 assert.deepEqual(currentWindow(localAt('2027-01-04T14:00+01:00'),official8,{}, {},8),expectedWindow(2,'2027-01-04T14:00+01:00','2027-01-04T22:00+01:00'));
 assert.equal(currentWindow(localAt('2027-01-04T14:00+01:00'),{}, {},{},10),null);
 const gapConfigs={[week]:{hours:8},[next]:{hours:10}};
 assert.equal(currentWindow(localAt('2027-01-11T01:00+01:00'),official10,{},gapConfigs,10),null);
}));
test('actual helper keeps overnight 8h civil clocks across Warsaw spring/fall DST',()=>warsaw(()=>{
 const times={s1:'06:00',e1:'14:00',s2:'22:00',e2:'06:00'};
 for(const [week,at,start,end,elapsed] of [
  ['2027-03-22','2027-03-28T04:00+02:00','2027-03-27T22:00+01:00','2027-03-28T06:00+02:00',7],
  ['2027-10-25','2027-10-31T04:00+01:00','2027-10-30T22:00+02:00','2027-10-31T06:00+01:00',9]
 ]){
  const cfg={[week]:{hours:8,times}},actual=currentWindow(localAt(at),official10,{},cfg,10);
  assert.deepEqual(actual,expectedWindow(2,start,end));assert.equal((actual.end-actual.start)/3600000,elapsed);
 }
}));
const point=(time,latitude,shift_number)=>({observed_at:new Date('2027-01-04T'+time+':00+01:00').toISOString(),latitude,longitude:16,speed:5,driver_key:'P',shift_number});
for(const platform of ['web','android'])test('mounted '+platform+' actual renderer shows only current 8h segment and clears at exclusive end',()=>warsaw(async()=>{
 const rows=[point('13:50',51,1),point('13:55',51.001,1),
  point('14:00',51.02,2),point('14:05',51.021,2),point('14:07',51.2,1),point('14:10',51.022,0),point('22:00',51.3,2)];
 const app=mountDashboard(platform,[fix('A',51,16,'2027-01-04T13:30:00Z')],{
  now:ms('2027-01-04T14:10+01:00'),weekConfigs:{'2027-01-04':{hours:8}},matchedRows:rows,times:official10
 });
 app.render();await app.settle();
 const nativeRenderer=platform==='android'?app.attachNative():null;
 const rendered=()=>nativeRenderer??app.markers();
 assert.ok(rendered());assert.deepEqual(rendered().labels(),['FIX-A']);
 // Previous declared1, the mismatch inside shift2 and the point at its end
 // must not leak into the current polyline; undeclared legacy point may join.
 assert.deepEqual(rendered().polylines(),[[[51.02,16],[51.021,16],[51.022,16]]]);
 assert.deepEqual(app.matchedCalls,['A']);assert.equal(app.find(n=>n.type==='TripHistoryPanel').props.vehicleId,'A');
 await app.advance(ms('2027-01-04T22:00+01:00'));
 assert.deepEqual(rendered().polylines(),[]);assert.deepEqual(rendered().labels(),['FIX-A']);
 await app.advance(ms('2027-01-05T01:00+01:00'));
 assert.deepEqual(rendered().polylines(),[]);assert.deepEqual(app.matchedCalls,['A']);
 assert.equal(app.networkCalls(),0);
}));
