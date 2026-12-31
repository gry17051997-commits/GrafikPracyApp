import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {validTripStops} from '../validTripStops.js';
import {tripGoogleMapsUrl} from '../tripGoogleMapsUrl.js';
import * as tripActivityStatus from '../tripActivityStatus.mjs';
import * as tripTimingEvidence from '../tripTimingEvidence.mjs';
import * as visibleTripExport from '../visibleTripHistoryExport.mjs';
import * as routeProjection from '../routeProjectionContract.mjs';
const require=createRequire(import.meta.url);
const {transformSync}=require('@babel/core');
const source=readFileSync(new URL('../TripStops.js',import.meta.url),'utf8');
const {code}=transformSync(source,{babelrc:false,configFile:false,plugins:[
  require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')
]});
const first={id:'a',latitude:51,longitude:17,accuracy:5,durationSeconds:600,
  startedAt:'2026-01-01T10:00:00Z',endedAt:'2026-01-01T10:10:00Z'};
const second={...first,id:'b',estimated:true,latitude:52,accuracy:100,durationSeconds:720,
  startedAt:'2026-01-01T11:00:00Z',endedAt:'2026-01-01T11:12:00Z'};
const stops=validTripStops([first,...[{durationSeconds:undefined},{accuracy:null},{accuracy:101},
  {startedAt:'invalid'},{durationSeconds:599,endedAt:'2026-01-01T10:09:59Z'},
  {durationSeconds:601},{longitude:181}].map(extra=>({...first,...extra})),second]);

test('stop list rejects malformed entries and handles the old API',()=>{
  assert.deepEqual(stops,[first,second]);
  assert.deepEqual(validTripStops(undefined),[]);
});

test('confirmed intermediate stop includes exactly 600 seconds, not 599',()=>{
  const start=Date.parse(first.startedAt);
  const candidates=[599,600,601].map(durationSeconds=>({...first,
    id:'boundary-'+durationSeconds,durationSeconds,
    endedAt:new Date(start+durationSeconds*1000).toISOString()}));
  assert.deepEqual(validTripStops(candidates),candidates.slice(1));
  assert.deepEqual(validTripStops([{...first,endedAt:new Date(start+599999).toISOString()}]),[]);
  assert.deepEqual(validTripStops([{...first,endedAt:new Date(start+600001).toISOString()}]),
    [{...first,endedAt:new Date(start+600001).toISOString()}]);
  assert.deepEqual(validTripStops([{...first,accuracy:null},{...first,latitude:null}]),[]);
});

for(const os of ['web','android']){
  for(const mode of os==='web'?['fallback']:['denied','timeout','empty','offline','success']){
    test(os+' stop controls and address lookup '+mode,async()=>{
      const state=[],links=[],buttons=[];
      let cursor=0,calls=0;
      const react={useState(value){
        const index=cursor++;
        if(!(index in state))state[index]=value;
        return [state[index],v=>{state[index]=v;}];
      },createElement(type,props,...children){
        if(typeof type==='function')return type(props);
        if(props?.onPress)buttons.push(props.onPress);
        return children.join('');
      }};
      const modules={react,'react-native':{Platform:{OS:os},Linking:{openURL:async url=>links.push(url)}},
        'expo-location':{requestForegroundPermissionsAsync:async()=>({granted:mode!=='denied'}),
          reverseGeocodeAsync:async()=>{
            calls++;
            if(mode==='timeout')return new Promise(()=>{});
            if(mode==='offline')throw Error('offline');
            return mode==='empty'?[]:[{street:'Testowa',streetNumber:'7'}];
          }}};
      const out={};
      new Function('exports','require','setTimeout',code)(out,id=>modules[id],fn=>queueMicrotask(fn));
      const render=()=>{cursor=0;buttons.length=0;return out.default({stops}).join('');};
      assert.match(render(),/Postój 1 · 10 min 0 s.*±5 m.*Postój 2 · ok. 12 min 0 s.*±100 m.*Postój przybliżony/s);
      assert.equal(calls,0);
      assert.equal(buttons.length,os==='web'?2:4);
      await buttons.at(-1)();
      assert.match(links[0],/52\.00000%2C%2017\.00000$/);
      if(os==='web')return;
      await buttons[2]();
      const text=render();
      assert.equal(calls,mode==='denied'?0:1);
      if(mode==='success'){
        assert.match(text,/W pobliżu: Testowa/);
        assert.doesNotMatch(text,/Testowa 7/);
      }else assert.match(text,mode==='denied'?/bez zgody/:/±100 m.*Adres niedostępny/);
    });
  }
}

// Exercise the active panel and its initial-trip effect with isolated native controls.
for(const os of ['web','android'])for(const legacy of [false,true]){
  test(os+' detail renders synchronized marker and row counts, legacy='+legacy,async()=>{
    const trip={id:'route',vehicleId:'A',startedAt:first.startedAt,endedAt:second.endedAt,
      points:[first,second].map(s=>({...s,observedAt:s.startedAt})),
      ...legacy?{}:{stops:[first,{...first,durationSeconds:null},second]}};
    const hooks=[],effects=[];
    let cursor=0,html='',rows;
    const react={useState(value){
      const index=cursor++;
      if(!(index in hooks))hooks[index]=value;
      return [hooks[index],v=>{hooks[index]=v;}];
    },useEffect(fn,deps){if(deps?.includes('route'))effects.push(fn);},
      useRef(value){return thisRef(value);},useMemo:fn=>fn(),
      createElement(type,props){
        if(type==='iframe')html=props.srcDoc;
        if(type==='WebView')html=props.source.html;
        if(type==='TripStops')rows=props.stops;
      }};
    function thisRef(value){const index=cursor++;return hooks[index]??={current:value};}
    const modules={react,'react-native':{Platform:{OS:os}},'react-native-webview':{WebView:'WebView'},'expo-file-system/legacy':{},'./visibleTripHistoryExport.mjs':visibleTripExport,
      './tripActivityStatus.mjs':tripActivityStatus,'./tripTimingEvidence.mjs':tripTimingEvidence,'./routeProjectionContract.mjs':routeProjection,
      './TripStops':'TripStops','./validTripStops.js':{validTripStops},'./tripGoogleMapsUrl.js':{tripGoogleMapsUrl},
      './tripHistoryFilters':{filterTripHistory:x=>x},'./driverStats':{buildDriverStats:()=>({})},
      './warehouseLocations':{getWarehouseLocations:()=>[],getTripWarehouseRoute:()=>''},
      './apiClient':{apiGetGpsTrip:async()=>({vehicleId:'A',trip}),assertCurrentRouteProjection:view=>view,acceptHiddenRouteProjection:async()=>{}}};
    const panel=readFileSync(new URL('../TripHistoryPanel.js',import.meta.url),'utf8');
    if(panel.includes("from './tripMapHtml'"))modules['./tripMapHtml']=await import('../tripMapHtml.js');
    const compiled=transformSync(panel,{babelrc:false,configFile:false,plugins:[
      require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')
    ]});
    const out={};
    new Function('exports','require',compiled.code)(out,id=>modules[id]);
    const render=()=>{cursor=0;effects.length=0;out.default({vehicleId:'A',initialTripId:'route'});};
    render();
    hooks[hooks.findIndex(Array.isArray)]=[trip];
    render();
    effects.forEach(effect=>effect());
    await Promise.resolve();
    render();
    assert.deepEqual(rows,legacy?[]:[first,second]);
    assert.ok(html.includes('"markers":'+JSON.stringify(legacy?[]:[[51,17,1],[52,17,2]])));
  });
}

// Route helper uses synthetic coordinates only and never calls a network endpoint.
const p=(lat,lon,t=0,accuracy=10)=>({latitude:lat,longitude:lon,observedAt:new Date(1700000000000+t*1000).toISOString(),accuracy});
const query=points=>new URL(tripGoogleMapsUrl(points)).searchParams;
test('two points work irrespective of stops',()=>{const q=query([p(10,20),p(10.01,20.01,1)]);assert.equal(q.get('origin'),'10.000000,20.000000');assert.equal(q.get('destination'),'10.010000,20.010000');assert.equal(q.get('waypoints'),null)});
test('chronological route and intermediate sample included',()=>{const q=query([p(10.04,20,4),p(10,20,0),p(10.02,20.02,2)]);assert.equal(q.get('origin'),'10.000000,20.000000');assert.equal(q.get('waypoints'),'10.020000,20.020000');});
test('dense route capped to 3 ordered intermediate positions',()=>{const q=query(Array.from({length:200},(_,i)=>p(10+i/1000,20,i)));const w=q.get('waypoints').split('|').map(x=>Number(x.split(',')[0]));assert.equal(w.length,3);assert.ok(w[0]<w[1]&&w[1]<w[2]);});
test('missing/inaccurate/out of range data never creates fake markers',()=>{const q=query([{...p(null,20,0)},p(10,20,1),p(11,20,2,101),p(91,20,3),p(10.02,20,4)]);assert.equal(q.get('origin'),'10.000000,20.000000');assert.equal(q.get('waypoints'),null);});
test('no valid route means null',()=>{assert.equal(tripGoogleMapsUrl([]),null);assert.equal(tripGoogleMapsUrl([p(0,0),p(10,20)]),null);assert.equal(tripGoogleMapsUrl([p(10,20),p(10,20,1)]),null);});
test('closed loop treated as recorded waypoints not simply empty',()=>{const q=query([p(10,20),p(11,20,1),p(10,20,2)]);assert.equal(q.get('origin'),q.get('destination'));assert.equal(q.get('waypoints'),'11.000000,20.000000');});
test('only explicit Google Maps URL with correct encoding',()=>{const url=tripGoogleMapsUrl([p(10,20),p(10.01,20,1),p(10.02,20,2),p(10.03,20,3)]);assert.equal(new URL(url).origin,'https://www.google.com');assert.equal(new URL(url).searchParams.get('api'),'1');assert.ok(url.length<2048);assert.ok(url.includes('%7C'));});

test('invalid explicit accuracy and booleans are rejected',()=>{const q=query([p(10,20),p(10.01,20,1,-1),p(10.02,20,2,'unknown'),p(10.03,20,3,true),p(10.04,20,4)]);assert.equal(q.get('waypoints'),null);});

// Exercise the actual JSX, effects and callbacks; mock Link.openURL, no network.
function routePanelHarness(os,fixtures){
  const cells=[],effects=[],links=[],fileExports=[],patchCalls=[];
  let cursor=0,vehicleId='A',denied=false,foreign=false,linkImplementation,exportImplementation,listImplementation,detailImplementation,autoRefresh;
  const storage=new Map(),guard=routeProjection.createRouteProjectionGuard({getItem:async k=>storage.get(k)??null,setItem:async(k,v)=>{storage.set(k,v);},removeItem:async k=>{storage.delete(k);},getAllKeys:async()=>[...storage.keys()]},'fixture-projection');
  const verifyRead=async(data,options={})=>{const ticket=await guard.beginRead();try{return await guard(data,{...options,ticket});}catch(e){await guard.failRead(ticket);throw e;}};
  const react={
    useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
    useRef(value){const i=cursor++;return cells[i]??={current:value};},
    useEffect(fn,deps){
      const i=cursor++,previous=cells[i];
      if(JSON.stringify(previous?.deps)!==JSON.stringify(deps)){
        cells[i]={deps};effects.push(()=>{previous?.cleanup?.();cells[i].cleanup=fn();});
      }
    },
    createElement(type,props,...children){return {type,props:props||{},children};}
  };
  const reactNative={Platform:{OS:os},Linking:{openURL:async url=>{links.push(url);return linkImplementation?.(url);}}};
  for(const name of ['Modal','ScrollView','Text','TextInput','TouchableOpacity','View'])reactNative[name]=name;
  const modules={react,'react-native':reactNative,'react-native-webview':{WebView:'WebView'},'expo-file-system/legacy':{},
    './visibleTripHistoryExport.mjs':{...visibleTripExport,saveVisibleTripHistoryFile:async options=>{fileExports.push(options.file);return exportImplementation?exportImplementation(options):{status:'saved'};}},
    './tripActivityStatus.mjs':tripActivityStatus,'./tripTimingEvidence.mjs':tripTimingEvidence,'./routeProjectionContract.mjs':routeProjection,
    './TripStops':'TripStops','./validTripStops.js':{validTripStops},'./tripGoogleMapsUrl.js':{tripGoogleMapsUrl},
    './warehouseLocations':{getWarehouseLocations:()=>[],getTripWarehouseRoute:()=>({})},
    './apiClient':{
      apiGetGpsTripHistoryView:async (id,options)=>{
        if(denied)throw {status:403};const range=options.range==='older'?'older':'recent';
        const response=listImplementation?await listImplementation(id,options):fixtures.filter(t=>t.vehicleId===id);
        const raw=Array.isArray(response)?{vehicleId:id,trips:response}:response;
        const projection=await verifyRead(raw,{range});
        return {...raw,range,...projection};
      },
      assertCurrentRouteProjection:guard.assertCurrent,acceptHiddenRouteProjection:guard.recordHidden,
      apiGetGpsTrip:async (id,tripId,options)=>{
        let raw;
        try{raw=detailImplementation?await detailImplementation(id,tripId,options):{vehicleId:id,trip:foreign?{...fixtures.find(t=>t.id===tripId),vehicleId:'B'}:fixtures.find(t=>t.id===tripId)};}
        catch(e){if(routeProjection.isAuthoritativeHiddenRouteError(e)){const ticket=await guard.beginRead();await guard.failRead(ticket,{hiddenError:e});}throw e;}
        await verifyRead(raw,{range:options?.range==='older'?'older':'recent',detail:true});
        return options?.matched||options?.withProjection?raw:raw.trip;
      },
      apiPatchGpsPoint:async(id,pointId,payload,options)=>{patchCalls.push({id,pointId,payload});if(options?.authorize&&options.authorize()!==true)throw Object.assign(Error('GPS_POINT_EDIT_STALE'),{code:'GPS_POINT_EDIT_STALE'});return {ok:true};}
    }};
  const transformed=transformSync(readFileSync(new URL('../TripHistoryPanel.js',import.meta.url),'utf8'),{babelrc:false,configFile:false,plugins:[
    require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')
  ]});
  const out={};
  new Function('exports','require','setInterval','clearInterval',transformed.code)(out,id=>modules[id],fn=>{autoRefresh=fn;return 1;},()=>{});
  const render=()=>{cursor=0;const tree=out.default({vehicleId});const pending=effects.splice(0);pending.forEach(fn=>fn());return tree;};
  const flatten=node=>Array.isArray(node)?node.flatMap(flatten):node&&typeof node==='object'?[node,...node.children.flatMap(flatten)]:[];
  const textOf=node=>Array.isArray(node)?node.map(textOf).join(''):node&&typeof node==='object'?textOf(node.children):typeof node==='string'||typeof node==='number'?String(node):'';
  const button=(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n).includes(label));
  return {render,button,textOf,links,fileExports,patchCalls,observeProjection:(value)=>verifyRead(value),observeAmbiguous:async()=>{const ticket=await guard.beginRead();await guard.failRead(ticket);},findNode:(tree,type)=>flatten(tree).find(n=>n.type===type),autoRefresh:()=>autoRefresh(),setListImplementation:fn=>listImplementation=fn,setDetailImplementation:fn=>detailImplementation=fn,setExportImplementation:fn=>exportImplementation=fn,activityNodes:tree=>flatten(tree).filter(n=>typeof n.type==='function'&&n.type.name==='ActivityStatusText'),selectVehicle:id=>vehicleId=id,deny:()=>denied=true,setForeign:()=>foreign=true,setLinkImplementation:fn=>linkImplementation=fn};
}
const routeTrip=(id,lat,vehicleId='A',points=2)=>({
  id,vehicleId,startedAt:'2026-01-01T10:00:00Z',endedAt:'2026-01-01T10:10:00Z',
  distanceKm:lat,durationSeconds:600,averageSpeedKmh:30,stops:[],
  points:Array.from({length:points},(_,i)=>p(lat+i/1000,20+i/1000,i))
});
const routeButton='Otwórz całą trasę w Mapach Google';
const settle=()=>new Promise(resolve=>setImmediate(resolve));
async function showRoute(h,km){
  await h.button(h.render(),km.toFixed(1)+' km').props.onPress();
  return h.render();
}
for(const os of ['web','android'])test(os+' actual route button works with zero stops only on explicit click',async()=>{
  const h=routePanelHarness(os,[routeTrip('first',10)]);
  h.render();await settle();
  const tree=await showRoute(h,10);
  const btn=h.button(tree,routeButton);
  assert.ok(btn);assert.equal(btn.props.disabled,false);assert.equal(h.links.length,0);
  assert.match(h.textOf(tree),/Przybliżony przebieg przez punkty GPS/);
  await btn.props.onPress();
  assert.equal(h.links.length,1);assert.equal(new URL(h.links[0]).searchParams.get('origin'),'10.000000,20.000000');
});
test('actual button disables incomplete route and click cannot start navigation',async()=>{
  const h=routePanelHarness('android',[routeTrip('single',10,'A',1)]);
  h.render();await settle();
  const tree=await showRoute(h,10),btn=h.button(tree,routeButton);
  assert.equal(btn.props.disabled,true);assert.match(h.textOf(tree),/Brak wystarczających poprawnych punktów GPS/);
  await btn.props.onPress();assert.equal(h.links.length,0);
});
test('pre-existing callback cannot leak another trip in same vehicle; current trip can open repeatedly',async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10),routeTrip('second',11)]);
  h.render();await settle();
  const old=h.button(await showRoute(h,10),routeButton).props.onPress;
  const current=h.button(await showRoute(h,11),routeButton).props.onPress;
  await old();assert.equal(h.links.length,0);
  await current();assert.equal(h.links.length,1);
  assert.equal(new URL(h.links[0]).searchParams.get('origin'),'11.000000,20.000000');
  await h.button(h.render(),'ODŚWIEŻ HISTORIĘ').props.onPress();
  await h.button(h.render(),routeButton).props.onPress();assert.equal(h.links.length,2);
});
for(const stale of ['vehicle','range','403','closed'])test('stale callback blocked after '+stale,async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10),routeTrip('other',11,'B')]);
  h.render();await settle();const tree=await showRoute(h,10),old=h.button(tree,routeButton).props.onPress;
  if(stale==='vehicle'){h.selectVehicle('B');h.render();await settle();}
  else if(stale==='range'){h.button(tree,'Powyżej 30 dni').props.onPress();h.render();await settle();}
  else if(stale==='403'){h.deny();await h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress();}
  else h.button(tree,'ZAMKNIJ PRZEJAZD').props.onPress();
  await old();assert.equal(h.links.length,0);assert.equal(h.button(h.render(),routeButton),undefined);
});
test('foreign trip detail cannot display/open a route link',async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10)]);
  h.render();await settle();h.setForeign();
  const tree=await showRoute(h,10);assert.equal(h.button(tree,routeButton),undefined);
  assert.match(h.textOf(tree),/HISTORY_VEHICLE_MISMATCH/);assert.equal(h.links.length,0);
});
test('failed Links invocation is reported only for current detail',async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10),routeTrip('second',11)]);
  h.render();await settle();let tree=await showRoute(h,10);
  h.setLinkImplementation(()=>Promise.reject(Error('offline')));
  await h.button(tree,routeButton).props.onPress();assert.match(h.textOf(h.render()),/Nie udało się otworzyć Map Google/);
  let reject; h.setLinkImplementation(()=>new Promise((resolve,r)=>{reject=r;}));
  tree=h.render();const inflight=h.button(tree,routeButton).props.onPress();
  tree=await showRoute(h,11);reject(Error('late'));await inflight;
  assert.doesNotMatch(h.textOf(h.render()),/Nie udało się otworzyć Map Google/);
});

test('many-point closed loop keeps a distinct detour even when samples repeat its origin',()=>{
  const points=Array.from({length:17},(_,i)=>i%2?p(10.01+i/1000,20,i):p(10,20,i));
  // Force selected indices in the helper's three-point sampling to equal origin
  // (interior indices 3,7,11 in this length); consecutive duplicates are avoided.
  const q=query(points);
  assert.equal(q.get('origin'),q.get('destination'));
  assert.ok(q.get('waypoints').split('|').some(w=>w!=='10.000000,20.000000'));
});

// Legacy payloads do not fabricate evidence from duration or sampled average.
const timingTrip=(props={})=>({...routeTrip('timing',12),endedAt:'2026-01-01T12:13:00Z',...props});
const exactStop=(id,offset,seconds)=>({...first,id,durationSeconds:seconds,
  startedAt:new Date(Date.parse(first.startedAt)+offset*1000).toISOString(),
  endedAt:new Date(Date.parse(first.startedAt)+(offset+seconds)*1000).toISOString()});
for(const os of ['web','android'])test(os+' timing status: explicit legacy duration but no fabricated evidence',async()=>{
  const h=routePanelHarness(os,[timingTrip({durationSeconds:7980,drivingSeconds:1080,stopSeconds:6900,stops:[]})]);
  h.render();await settle();
  const tree=await showRoute(h,12),text=h.textOf(tree);
  assert.match(text,/Okres pierwszego–ostatniego pomiaru: 2 godz\. 13 min/);
  assert.match(text,/Czas uwzględniony w trasie \(dotychczasowe reguły\): 2 godz\. 13 min/);
  assert.match(text,/Czas rozpoznanej jazdy: brak danych/);
  assert.match(text,/Potwierdzony czas postoju \(≥10 min\): brak danych/);
  assert.match(text,/Czas nierozpoznany: brak danych/);
  assert.match(text,/Znaczniki postojów ≥10 min: 0 · szacowane wg API: 0/);
  assert.doesNotMatch(text,/czas całkowity:|Czas poza rozpoznaną jazdą:|Średnia z postojami:/);
  assert.equal(h.button(tree,routeButton).props.disabled,false);
  assert.equal(h.links.length,0);
});
test('timing evidence separates verified stationary from estimated markers and exact gaps',async()=>{
  const stops=[{...exactStop('exact-600',60,600),estimated:false},{...exactStop('601',900,601),estimated:true},
    {...exactStop('invalid-accuracy',1700,900),accuracy:101},
    exactStop('short',2700,599),{...exactStop('bad-duration',3300,900),durationSeconds:'900'}];
  const timingEvidence={version:1,wallMs:7980000,recognizedDrivingMs:1200000,recognizedDrivingDistanceMeters:10000,
    verifiedStationaryMs:600000,longSampleGapMs:3600000,unclassifiedMs:2580000};
  const h=routePanelHarness('android',[timingTrip({durationSeconds:3600,drivingSeconds:1200,stopSeconds:2400,stops,timingEvidence})]);
  h.render();await settle();const tree=await showRoute(h,12),text=h.textOf(tree);
  assert.match(text,/Czas rozpoznanej jazdy: 20 min/);
  assert.match(text,/Potwierdzony czas postoju \(≥10 min\): 10 min/);
  assert.match(text,/Znaczniki postojów ≥10 min: 2 · szacowane wg API: 1/);
  assert.match(text,/Odstępy ponad 2 min między pomiarami: 1 godz\. 0 min/);
  assert.match(text,/Czas nierozpoznany: 43 min/);
  assert.match(text,/Szacowana średnia rozpoznanej jazdy: 30\.0 km\/h/);
  assert.equal(h.links.length,0);
});
for(const [name,durations] of [
  ['missing total',{durationSeconds:undefined,drivingSeconds:1800,stopSeconds:1800}],
  ['missing driving',{durationSeconds:3600,drivingSeconds:null,stopSeconds:3600}],
  ['string driving',{durationSeconds:3600,drivingSeconds:'1800',stopSeconds:1800}],
  ['negative total',{durationSeconds:-1,drivingSeconds:1800,stopSeconds:1800}],
  ['non-integer total',{durationSeconds:3600.5,drivingSeconds:1800,stopSeconds:1800}],
  ['driving exceeds total',{durationSeconds:100,drivingSeconds:101,stopSeconds:0}],
  ['mismatch reported remainder',{durationSeconds:3600,drivingSeconds:1800,stopSeconds:1799}],
  ['malformed remainder',{durationSeconds:3600,drivingSeconds:1800,stopSeconds:'1800'}]
])test('timing status does not invent a remainder: '+name,async()=>{
  const h=routePanelHarness('android',[timingTrip({...durations,stops:[]})]);
  h.render();await settle();const text=h.textOf(await showRoute(h,12));
  assert.match(text,/Czas nierozpoznany: brak danych/);
  assert.match(text,/Znaczniki postojów ≥10 min: 0 · szacowane wg API: 0/);
  assert.match(text,/Czas rozpoznanej jazdy: brak danych/);
  if(name==='missing total'||name==='negative total'||name==='non-integer total')
    assert.match(text,/Czas uwzględniony w trasie \(dotychczasowe reguły\): brak danych/);
});
test('legacy detail without stop list shows unknown count and evidence',async()=>{
  const h=routePanelHarness('web',[timingTrip({durationSeconds:3600,drivingSeconds:1800,stopSeconds:undefined,stops:undefined})]);
  h.render();await settle();const tree=await showRoute(h,12),text=h.textOf(tree);
  assert.match(text,/Znaczniki postojów ≥10 min: brak danych · szacowane wg API: brak danych/);
  assert.match(text,/Czas nierozpoznany: brak danych/);
  assert.equal(h.button(tree,routeButton).props.disabled,false);
});

test('actual list/detail JSX exposes identical historical status without altering route metrics',async()=>{
 const h=routePanelHarness('web',[{...routeTrip('first',10),completed:false,activityStatus:'historical_unconfirmed'}]);
 h.render();await settle();
 const list=h.render();assert.equal(h.activityNodes(list).length,1);
 const node=h.activityNodes(list)[0];assert.match(h.textOf(node.type(node.props)),/Koniec niepotwierdzony/);
 const detail=await showRoute(h,10);
 assert.equal(h.activityNodes(detail).length,2);
 for(const status of h.activityNodes(detail))assert.match(h.textOf(status.type(status.props)),/Koniec niepotwierdzony/);
 assert.ok(h.button(detail,routeButton));
});

test('actual detail loses recent label when refreshed list evidence is malformed or expired',async()=>{
 const observed=Date.now()-1000;
 const row={...routeTrip('first',10),completed:false,endedAt:new Date(observed).toISOString(),
  activityStatus:'recent_open',activityAsOf:observed+1000,activityExpiresAt:observed+180000};
 const fixtures=[row],h=routePanelHarness('web',fixtures);
 h.render();await settle();
 let tree=await showRoute(h,10);
 const labels=tree=>h.activityNodes(tree).map(node=>h.textOf(node.type(node.props)));
 assert.equal(labels(tree).filter(x=>x.startsWith('Aktualne dane GPS')).length,2);
 fixtures[0]={...row,activityExpiresAt:observed+180001};
 await h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress();tree=h.render();
 assert.deepEqual(labels(tree),['Koniec niepotwierdzony','Koniec niepotwierdzony']);
 fixtures[0]={...row,activityAsOf:row.activityExpiresAt};
 await h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress();tree=h.render();
 assert.deepEqual(labels(tree),['Koniec niepotwierdzony','Koniec niepotwierdzony']);
 assert.ok(h.button(tree,routeButton));
});

test('actual detail completed status becomes neutral if refreshed list no longer confirms it',async()=>{
 const row={...routeTrip('first',10),completed:true,activityStatus:'completed'};
 const fixtures=[row],h=routePanelHarness('web',fixtures);
 h.render();await settle();
 let tree=await showRoute(h,10);
 const labels=tree=>h.activityNodes(tree).map(node=>h.textOf(node.type(node.props)));
 assert.deepEqual(labels(tree),['Zakończona','Zakończona']);
 fixtures[0]={...row,completed:false,activityStatus:'historical_unconfirmed'};
 await h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress();tree=h.render();
 assert.deepEqual(labels(tree),['Koniec niepotwierdzony','Status zakończenia niedostępny']);
 assert.ok(h.button(tree,routeButton));
});

test('actual detail keeps legacy distance precision and invalid timing thresholds neutral',async()=>{
 const row={...timingTrip({distanceKm:5.08}),timingEvidence:{version:1,wallMs:7980000,recognizedDrivingMs:0,recognizedDrivingDistanceMeters:0,verifiedStationaryMs:1,longSampleGapMs:1,unclassifiedMs:7979998}};
 const h=routePanelHarness('web',[row]);h.render();await settle();
 const tree=await showRoute(h,5.08),text=h.textOf(tree);
 assert.match(text,/Dystans trasy: 5\.08 km/);
 assert.match(text,/Potwierdzony czas postoju \(≥10 min\): brak danych/);
 assert.match(text,/Odstępy ponad 2 min między pomiarami: brak danych/);
 assert.match(text,/Czas nierozpoznany: brak danych/);
 assert.equal(h.button(tree,routeButton).props.disabled,false);
});

test('actual detail displays recognized short distance in metres instead of rounded zero',async()=>{
 const row={...timingTrip({distanceKm:5.08}),timingEvidence:{version:1,wallMs:7980000,recognizedDrivingMs:1000,recognizedDrivingDistanceMeters:12,verifiedStationaryMs:0,longSampleGapMs:0,unclassifiedMs:7979000}};
 const h=routePanelHarness('web',[row]);h.render();await settle();
 const tree=await showRoute(h,5.08),text=h.textOf(tree);
 assert.match(text,/Dystans trasy: 5\.08 km/);assert.match(text,/Dystans rozpoznanej jazdy: 12 m/);
 assert.match(text,/Szacowana średnia rozpoznanej jazdy: 43\.2 km\/h/);
});

const visibleExportButton='ZAPISZ WIDOCZNĄ HISTORIĘ CSV';
test('actual history export button writes only selected vehicle visible list on explicit click',async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10),routeTrip('other',11,'B')]);
  const initial=h.render();assert.equal(h.button(initial,visibleExportButton).props.disabled,true);
  await settle();const current=h.render();
  assert.equal(h.button(current,visibleExportButton).props.disabled,false);
  assert.match(h.textOf(current),/Nie jest to pełna historia ani kopia zapasowa/);
  assert.equal(h.fileExports.length,0);
  await h.button(current,visibleExportButton).props.onPress();
  assert.equal(h.fileExports.length,1);const file=h.fileExports[0];
  assert.equal(file.scope,'visible_subset');assert.equal(file.rowCount,1);
  assert.doesNotMatch(file.csv,/first|other|10\.001|20\.001/);
  assert.match(h.textOf(h.render()),/Zapisano plik CSV/);
});
for(const stale of ['vehicle','range','403'])test('actual visible history export refuses old callback after '+stale,async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10),routeTrip('other',11,'B')]);h.render();await settle();
  const tree=h.render(),old=h.button(tree,visibleExportButton).props.onPress;
  if(stale==='vehicle'){h.selectVehicle('B');h.render();await settle();}
  else if(stale==='range'){h.button(tree,'Powyżej 30 dni').props.onPress();h.render();await settle();}
  else {h.deny();await h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress();}
  await old();assert.equal(h.fileExports.length,0);
});
test('actual visible history export guard turns false when vehicle changes while file picker pending',async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10),routeTrip('other',11,'B')]);h.render();await settle();
  let complete,guard;h.setExportImplementation(options=>{guard=options.authorize;return new Promise(resolve=>{complete=resolve;});});
  const pending=h.button(h.render(),visibleExportButton).props.onPress();
  assert.equal(guard(),true);
  h.selectVehicle('B');h.render();await settle();
  assert.equal(guard(),false);complete({status:'stale'});await pending;
  assert.doesNotMatch(h.textOf(h.render()),/Zapisano plik CSV/);
});

test('actual visible history export guard turns false on observed 403 while file picker pending',async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10)]);h.render();await settle();
  let complete,guard;h.setExportImplementation(options=>{guard=options.authorize;return new Promise(resolve=>{complete=resolve;});});
  const pending=h.button(h.render(),visibleExportButton).props.onPress();
  assert.equal(guard(),true);h.deny();
  await h.button(h.render(),'ODŚWIEŻ HISTORIĘ').props.onPress();
  assert.equal(guard(),false);complete({status:'stale'});await pending;
  assert.equal(h.button(h.render(),visibleExportButton).props.disabled,true);
  assert.doesNotMatch(h.textOf(h.render()),/Zapisano plik CSV/);
});

for(const refresh of ['auto','manual'])test('held '+refresh+' invalidates export synchronously before 403 or render',async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10)]);h.render();await settle();
  let complete,guard,reject;h.setExportImplementation(options=>{guard=options.authorize;return new Promise(resolve=>{complete=resolve;});});
  const tree=h.render(),old=h.button(tree,visibleExportButton).props.onPress;
  const pending=old();assert.equal(guard(),true);
  h.setListImplementation(()=>new Promise((resolve,r)=>{reject=r;}));
  const refreshPending=refresh==='auto'?h.autoRefresh():h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress();
  assert.equal(guard(),false); // No render, no API response.
  complete({status:'stale'});await pending;
  await old();assert.equal(h.fileExports.length,1);
  assert.equal(h.button(h.render(),visibleExportButton).props.disabled,true);
  reject({status:403});await refreshPending;
  assert.equal(h.button(h.render(),visibleExportButton).props.disabled,true);
});
test('successful latest refresh never reauthorizes held prior callback or old rendered list',async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10)]);h.render();await settle();
  let complete,guard,resolve;h.setExportImplementation(options=>{guard=options.authorize;return new Promise(r=>{complete=r;});});
  const tree=h.render(),old=h.button(tree,visibleExportButton).props.onPress,pending=old();
  h.setListImplementation(()=>new Promise(r=>{resolve=r;}));const request=h.autoRefresh();
  assert.equal(guard(),false);resolve([{...routeTrip('new',11),startedAt:'2026-01-02T10:00:00Z',endedAt:'2026-01-02T10:10:00Z'}]);await request;
  assert.equal(guard(),false);complete({status:'stale'});await pending;await old();
  assert.equal(h.fileExports.length,1);h.setExportImplementation(null);
  const updated=h.render();assert.equal(h.button(updated,visibleExportButton).props.disabled,false);
  await h.button(updated,visibleExportButton).props.onPress();assert.equal(h.fileExports.length,2);
  assert.match(h.fileExports[1].csv,/2026-01-02T10:00:00/);assert.doesNotMatch(h.fileExports[1].csv,/2026-01-01T10:00:00/);
});
test('queued manual stays disabled until the second response succeeds',async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10)]);h.render();await settle();
  const old=h.render(),resolvers=[];h.setListImplementation(()=>new Promise(r=>resolvers.push(r)));
  const auto=h.autoRefresh(),manual=h.button(old,'ODŚWIEŻ HISTORIĘ').props.onPress();
  assert.equal(h.button(h.render(),visibleExportButton).props.disabled,true);
  resolvers[0]([routeTrip('new',11)]);await auto;await settle();
  assert.equal(resolvers.length,2);assert.equal(h.button(h.render(),visibleExportButton).props.disabled,true);
  resolvers[1]([routeTrip('newest',12)]);await manual;
  assert.equal(h.button(h.render(),visibleExportButton).props.disabled,false);
});
test('stale earlier context response cannot restore export authorization',async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10),routeTrip('other',11,'B')]);h.render();await settle();
  const res=[];h.setListImplementation(id=>new Promise(r=>res.push([id,r])));
  const stale=h.autoRefresh();h.selectVehicle('B');h.render();
  res[0][1]([routeTrip('first',10)]);await stale;
  assert.equal(h.button(h.render(),visibleExportButton).props.disabled,true);
  res[1][1]([routeTrip('other',11,'B')]);await settle();
  assert.equal(h.button(h.render(),visibleExportButton).props.disabled,false);
});
for(const [reason,offset] of [['suspension',61000],['clock rollback',-61000]])test('held folder picker expires after '+reason,async()=>{
  const h=routePanelHarness('android',[routeTrip('first',10)]);h.render();await settle();
  const real=Date.now,now=real();let complete,guard;
  h.setExportImplementation(options=>{guard=options.authorize;return new Promise(r=>{complete=r;});});
  const pending=h.button(h.render(),visibleExportButton).props.onPress();assert.equal(guard(),true);
  try{Date.now=()=>now+offset;assert.equal(guard(),false);Date.now=real;assert.equal(guard(),false);}
  finally{Date.now=real;complete({status:'stale'});await pending;}
});


for(const os of ['web','android'])test(os+' actual mounted route projection notices, hidden detail and current visible CSV stay synchronized',async()=>{
 const firstTrip=routeTrip('first',10),secondTrip={...routeTrip('second',11),startedAt:'2026-01-02T10:00:00Z',endedAt:'2026-01-02T10:10:00Z'};
 const h=routePanelHarness(os,[firstTrip,secondTrip]);
 const view=(rows,pending=false,review=false)=>({vehicleId:'A',range:'recent',trips:rows,routeProjectionContract:'suppression-v1',routeCommandPending:pending,routeReviewRequired:review});
 h.setListImplementation(()=>view([firstTrip,secondTrip],true,true));
 h.setDetailImplementation((id,tripId)=>({vehicleId:id,trip:[firstTrip,secondTrip].find(t=>t.id===tripId),routeProjectionContract:'suppression-v1',routeCommandPending:true,routeReviewRequired:true}));
 h.render();await settle();
 let tree=h.render(),text=h.textOf(tree);
 assert.match(text,/Trwa zmiana historii tras/);assert.match(text,/Niejednoznaczne trasy pozostają widoczne/);
 tree=await showRoute(h,10);const staleRoute=h.button(tree,routeButton).props.onPress;
 h.setListImplementation(()=>view([secondTrip]));
 await h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress();tree=h.render();text=h.textOf(tree);
 assert.match(text,/Wybrana trasa nie jest już widoczna/);assert.doesNotMatch(text,/Trwa zmiana historii tras|Niejednoznaczne trasy pozostają widoczne/);
 assert.equal(h.button(tree,routeButton),undefined);await staleRoute();assert.equal(h.links.length,0);
 const save=h.button(tree,visibleExportButton);assert.ok(save);assert.equal(save.props.disabled,false);await save.props.onPress();
 assert.equal(h.fileExports.length,1);assert.match(h.fileExports[0].csv,/2026-01-02T10:00:00/);assert.doesNotMatch(h.fileExports[0].csv,/2026-01-01T10:00:00/);
 // A raw legacy response after verified projection becomes an unavailable
 // history, never an empty-success or a stale export.
 h.setListImplementation(()=>[]);await h.button(h.render(),'ODŚWIEŻ HISTORIĘ').props.onPress();tree=h.render();text=h.textOf(tree);
 assert.match(text,/Historia niedostępna.*starszy tryb historii/s);assert.doesNotMatch(text,/Brak zapisanych przejazdów/);
 assert.equal(h.button(tree,visibleExportButton)?.props.disabled,true);
});


test('actual Android retained Save callback cannot PATCH after hidden detail was synchronously retired',async()=>{
 const route=routeTrip('first',10);route.points=route.points.map((point,index)=>({...point,id:'point-'+index}));
 const h=routePanelHarness('android',[route]);
 const view=rows=>({vehicleId:'A',range:'recent',trips:rows,routeProjectionContract:'suppression-v1',routeCommandPending:false,routeReviewRequired:false});
 h.setListImplementation(()=>view([route]));
 h.setDetailImplementation((id,tripId)=>({vehicleId:id,trip:route,routeProjectionContract:'suppression-v1',routeCommandPending:false,routeReviewRequired:false}));
 h.render();await settle();let tree=await showRoute(h,10);
 const openEdit=()=>{
  const map=h.findNode(tree,'WebView');assert.ok(map);
  map.props.onMessage({nativeEvent:{data:JSON.stringify({type:'gpsPoint',point:route.points[0]})}});
  tree=h.render();h.button(tree,'EDYTUJ BŁĘDNY POMIAR').props.onPress();tree=h.render();
  return h.button(tree,'ZAPISZ KOREKTĘ').props.onPress;
 };
 const current=openEdit();await current();assert.equal(h.patchCalls.length,1);
 tree=h.render();const retained=openEdit();
 h.setListImplementation(()=>view([]));
 await h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress();
 // No render between response-driven closeDetail and invocation of old handler.
 await retained();assert.equal(h.patchCalls.length,1);
 assert.match(h.textOf(h.render()),/Wybrana trasa nie jest już widoczna/);
});

test('actual Android current detail hidden410 blocks retained CSV action until fresh visible list',async()=>{
 const firstTrip=routeTrip('first',10),secondTrip={...routeTrip('second',11),startedAt:'2026-01-02T10:00:00Z',endedAt:'2026-01-02T10:10:00Z'};
 const h=routePanelHarness('android',[firstTrip,secondTrip]);
 const view=rows=>({vehicleId:'A',range:'recent',trips:rows,routeProjectionContract:'suppression-v1',routeCommandPending:false,routeReviewRequired:false});
 h.setListImplementation(()=>view([firstTrip,secondTrip]));
 h.setDetailImplementation(()=>Promise.reject({status:410,code:'TRIP_HIDDEN',details:{error:'TRIP_HIDDEN'}}));
 h.render();await settle();let tree=h.render(),retained=h.button(tree,visibleExportButton).props.onPress;
 await h.button(tree,'10.0 km').props.onPress();
 await retained();assert.equal(h.fileExports.length,0);
 tree=h.render();assert.equal(h.button(tree,visibleExportButton).props.disabled,true);
 assert.match(h.textOf(tree),/Dane nieaktualne.*Odśwież historię/s);
 assert.doesNotMatch(h.textOf(tree),/Brak zapisanych przejazdów/);
 h.setListImplementation(()=>view([secondTrip]));await h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress();
 tree=h.render();assert.equal(h.button(tree,visibleExportButton).props.disabled,false);
 await h.button(tree,visibleExportButton).props.onPress();assert.equal(h.fileExports.length,1);
 assert.match(h.fileExports[0].csv,/2026-01-02T10:00:00/);assert.doesNotMatch(h.fileExports[0].csv,/2026-01-01T10:00:00/);
});


test('actual Android first authoritative hidden410 from legacy blocks old CSV and rejects legacy recovery',async()=>{
 const firstTrip=routeTrip('first',10),secondTrip={...routeTrip('second',11),startedAt:'2026-01-02T10:00:00Z',endedAt:'2026-01-02T10:10:00Z'};
 const h=routePanelHarness('android',[firstTrip,secondTrip]);
 h.render();await settle();let tree=h.render(),retained=h.button(tree,visibleExportButton).props.onPress;
 h.setDetailImplementation(()=>Promise.reject({status:410,code:'TRIP_HIDDEN',details:{error:'TRIP_HIDDEN'}}));
 await h.button(tree,'10.0 km').props.onPress();await retained();
 assert.equal(h.fileExports.length,0);tree=h.render();
 assert.match(h.textOf(tree),/Historia niedostępna/);assert.doesNotMatch(h.textOf(tree),/Brak zapisanych przejazdów/);
 assert.equal(h.button(tree,visibleExportButton).props.disabled,true);
 await h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress();tree=h.render();
 assert.match(h.textOf(tree),/starszy tryb historii/);assert.equal(h.button(tree,visibleExportButton).props.disabled,true);
 h.setListImplementation(()=>({vehicleId:'A',range:'recent',trips:[secondTrip],routeProjectionContract:'suppression-v1',routeCommandPending:false,routeReviewRequired:false}));
 await h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress();tree=h.render();
 await h.button(tree,visibleExportButton).props.onPress();assert.equal(h.fileExports.length,1);
 assert.match(h.fileExports[0].csv,/2026-01-02T10:00:00/);assert.doesNotMatch(h.fileExports[0].csv,/2026-01-01T10:00:00/);
});
test('actual Android successful first projected detail retires legacy export but keeps verified map',async()=>{
 const route=routeTrip('first',10),h=routePanelHarness('android',[route]);
 h.render();await settle();let tree=h.render(),old=h.button(tree,visibleExportButton).props.onPress;
 h.setDetailImplementation(()=>({vehicleId:'A',trip:route,routeProjectionContract:'suppression-v1',routeCommandPending:false,routeReviewRequired:false}));
 tree=await showRoute(h,10);await old();assert.equal(h.fileExports.length,0);
 assert.ok(h.button(tree,routeButton));assert.equal(h.button(tree,visibleExportButton).props.disabled,true);
 assert.match(h.textOf(tree),/Potwierdzono nowy tryb historii/);
 h.setListImplementation(()=>({vehicleId:'A',range:'recent',trips:[route],routeProjectionContract:'suppression-v1',routeCommandPending:false,routeReviewRequired:false}));
 await h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress();tree=h.render();
 assert.equal(h.button(tree,visibleExportButton).props.disabled,false);
 assert.ok(h.button(tree,routeButton));
});
test('actual Android other caller projection proof retires captured legacy CSV and route actions before render',async()=>{
 const h=routePanelHarness('android',[routeTrip('first',10)]);
 h.render();await settle();let tree=await showRoute(h,10);
 const csv=h.button(tree,visibleExportButton).props.onPress,link=h.button(tree,routeButton).props.onPress;
 await h.observeProjection({vehicleId:'B',range:'recent',trips:[],routeProjectionContract:'suppression-v1',routeCommandPending:false,routeReviewRequired:false});
 await csv();await link();assert.equal(h.fileExports.length,0);assert.equal(h.links.length,0);
 tree=h.render();assert.equal(h.button(tree,visibleExportButton).props.disabled,true);
 assert.equal(h.button(tree,routeButton),undefined);assert.match(h.textOf(tree),/Historia niedostępna/);
 assert.doesNotMatch(h.textOf(tree),/Brak zapisanych przejazdów/);
});

test('actual Android another ambiguous caller retires cached legacy CSV and route before render',async()=>{
 const h=routePanelHarness('android',[routeTrip('first',10)]);
 h.render();await settle();let tree=await showRoute(h,10);
 const csv=h.button(tree,visibleExportButton).props.onPress,link=h.button(tree,routeButton).props.onPress;
 await h.observeAmbiguous();
 await csv();await link();assert.equal(h.fileExports.length,0);assert.equal(h.links.length,0);
 tree=h.render();assert.equal(h.button(tree,visibleExportButton).props.disabled,true);
 assert.equal(h.button(tree,routeButton),undefined);assert.match(h.textOf(tree),/Historia niedostępna.*przerwanym odczycie/s);
 assert.doesNotMatch(h.textOf(tree),/Brak zapisanych przejazdów/);
});
