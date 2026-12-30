import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {validTripStops} from '../validTripStops.js';
import {tripGoogleMapsUrl} from '../tripGoogleMapsUrl.js';
import * as tripActivityStatus from '../tripActivityStatus.mjs';
import * as tripTimingEvidence from '../tripTimingEvidence.mjs';
import {openTripSuppressionClient,tripSuppressionErrorText} from '../tripSuppressionClient.mjs';
import * as visibleTripExport from '../visibleTripHistoryExport.mjs';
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
      './tripActivityStatus.mjs':tripActivityStatus,'./tripTimingEvidence.mjs':tripTimingEvidence,
      './TripStops':'TripStops','./TripSuppressionDialog':'TripSuppressionDialog','./validTripStops.js':{validTripStops},'./tripGoogleMapsUrl.js':{tripGoogleMapsUrl},
      './tripHistoryFilters':{filterTripHistory:x=>x},'./driverStats':{buildDriverStats:()=>({})},
      './warehouseLocations':{getWarehouseLocations:()=>[],getTripWarehouseRoute:()=>''},
      './apiClient':{apiGetGpsTrip:async()=>({vehicleId:'A',trip})}};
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
function routePanelHarness(os,fixtures,holds={current:new Map()}){
  const cells=[],effects=[],links=[],fileExports=[],listCalls=[],detailCalls=[],patchCalls=[];
  let cursor=0,vehicleId='A',cloudUser=undefined,denied=false,foreign=false,linkImplementation,exportImplementation,listImplementation,detailImplementation,patchImplementation,autoRefresh;
  function TripSuppressionDialog(){}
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
    './tripActivityStatus.mjs':tripActivityStatus,'./tripTimingEvidence.mjs':tripTimingEvidence,
    './TripStops':'TripStops','./TripSuppressionDialog':TripSuppressionDialog,'./validTripStops.js':{validTripStops},'./tripGoogleMapsUrl.js':{tripGoogleMapsUrl},
    './warehouseLocations':{getWarehouseLocations:()=>[],getTripWarehouseRoute:()=>({})},
    './apiClient':{
      apiGetGpsTrips:async (id,options)=>{listCalls.push({id,options});if(listImplementation)return listImplementation(id,options);if(denied)throw {status:403};return fixtures.filter(t=>t.vehicleId===id);},
      apiGetGpsTrip:async (id,tripId,options)=>{detailCalls.push({id,tripId,options});if(detailImplementation)return detailImplementation(id,tripId,options);return {vehicleId:id,trip:foreign?{...fixtures.find(t=>t.id===tripId),vehicleId:'B'}:fixtures.find(t=>t.id===tripId)};},
      apiPatchGpsPoint:async (id,pointId,payload,options)=>{if(patchImplementation)return patchImplementation(id,pointId,payload,options);if(options?.authorize&&options.authorize()!==true)throw Error('ROUTE_POINT_EDIT_STALE');patchCalls.push({id,pointId,payload,options});return {ok:true};}
    }};
  const transformed=transformSync(readFileSync(new URL('../TripHistoryPanel.js',import.meta.url),'utf8'),{babelrc:false,configFile:false,plugins:[
    require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')
  ]});
  const out={};
  new Function('exports','require','setInterval','clearInterval',transformed.code)(out,id=>modules[id],fn=>{autoRefresh=fn;return 1;},()=>{});
  const render=()=>{cursor=0;const tree=out.default({vehicleId,cloudUser,unresolvedMutationRef:holds});const pending=effects.splice(0);pending.forEach(fn=>fn());return tree;};
  const flatten=node=>Array.isArray(node)?node.flatMap(flatten):node&&typeof node==='object'?[node,...node.children.flatMap(flatten)]:[];
  const textOf=node=>Array.isArray(node)?node.map(textOf).join(''):node&&typeof node==='object'?textOf(node.children):typeof node==='string'||typeof node==='number'?String(node):'';
  const button=(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n).includes(label));
  return {render,button,textOf,links,fileExports,listCalls,detailCalls,patchCalls,holds,webView:tree=>flatten(tree).find(n=>n.type==='WebView'&&typeof n.props.onMessage==='function'),dialog:tree=>flatten(tree).find(n=>n.type===TripSuppressionDialog),setUser:user=>cloudUser=user,autoRefresh:()=>autoRefresh(),setListImplementation:fn=>listImplementation=fn,setDetailImplementation:fn=>detailImplementation=fn,setPatchImplementation:fn=>patchImplementation=fn,setExportImplementation:fn=>exportImplementation=fn,activityNodes:tree=>flatten(tree).filter(n=>typeof n.type==='function'&&n.type.name==='ActivityStatusText'),selectVehicle:id=>vehicleId=id,deny:()=>denied=true,setForeign:()=>foreign=true,setLinkImplementation:fn=>linkImplementation=fn};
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

const mountVehicle='00000000-0000-4000-8000-000000000001',mountOther='00000000-0000-4000-8000-000000000002',mountActor='00000000-0000-4000-8000-000000000003',mountLedger='00000000-0000-4000-8000-000000000004';
const mountAdmin={uid:mountActor,role:'admin',disabled:false,personKey:'P'},revR='a'.repeat(64),revS='b'.repeat(64),revT='d'.repeat(64);
const mountTrip=(id,lat)=>{const value=routeTrip(id,lat,mountVehicle);return {...value,points:value.points.map((point,i)=>({...point,id:String(Number(id.slice(5))+i),speedKmh:10})),pointCount:2,completed:true,activityStatus:'completed'};};
const mountA=mountTrip('trip-20',10),mountB=mountTrip('trip-30',11),mountEntry={id:mountLedger,tripId:mountA.id,revision:'1',startedAt:mountA.startedAt,endedAt:mountA.endedAt};
const projectionView=(rows,revision=revR,{management=[],review=false,available=true}={})=>({vehicleId:mountVehicle,trips:rows,warehouseStops:[],suppressionRevision:revision,suppressionReviewRequired:review,suppressedRoutes:management,suppressionAvailable:available});
const actionEvent=(dialog,revision=revR,action='submit')=>({actorId:mountActor,vehicleId:mountVehicle,range:'recent',tripId:dialog.props.tripId,mode:dialog.props.mode,suppressionRevision:revision,action});
async function mounted(os='android',user=mountAdmin,view=projectionView([mountA,mountB])){
  const h=routePanelHarness(os,[mountA,mountB]);h.selectVehicle(mountVehicle);h.setUser(user);
  let current=view;h.setListImplementation(()=>current);
  h.setDetailImplementation((id,tripId,options)=>({vehicleId:id,trip:current.trips.find(t=>t.id===tripId),suppressionRevision:current.suppressionRevision}));
  h.render();await settle();return {h,setView:value=>{current=value;}};
}
test('mounted admin hide: visible list is unchanged before POST; exact revision, mandatory epoch, authoritative stats and own refresh before export',async()=>{
  const {h,setView}=await mounted();let tree=await showRoute(h,10);
  assert.equal(h.detailCalls.at(-1).options.suppressionRevision,revR);
  const hide=h.button(tree,'UKRYJ TRASĘ W HISTORII');assert.ok(hide);assert.equal(hide.props.disabled,false);
  assert.equal(h.button(tree,'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,false);
  hide.props.onPress();tree=h.render();const dialog=h.dialog(tree);assert.ok(dialog);assert.equal(dialog.props.user.uid,mountActor);
  assert.ok(h.button(tree,'10.0 km'));assert.ok(h.button(tree,'11.0 km'));assert.match(h.textOf(tree),/2Trasy/);assert.equal(h.button(tree,'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,true);
  assert.equal(dialog.props.onMutationStart(actionEvent(dialog)),true);
  assert.ok(h.button(h.render(),'10.0 km')); // no optimistic removal
  const next=projectionView([mountB],revS,{management:[mountEntry]});setView(next);
  dialog.props.onSnapshot({...next,range:'recent'});tree=h.render();
  assert.equal(h.button(tree,'10.0 km'),undefined);assert.ok(h.button(tree,'11.0 km'));assert.match(h.textOf(tree),/1Trasy/);assert.equal(h.button(tree,'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,true);
  let finish;h.setListImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const refresh=dialog.props.onClose({needsRefresh:false});tree=h.render();assert.equal(h.button(tree,'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,true);
  finish(next);await refresh;tree=h.render();assert.equal(h.button(tree,'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,false);
  await h.button(tree,'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.onPress();assert.equal(h.fileExports.at(-1).rowCount,1);
  await showRoute(h,11);assert.equal(h.detailCalls.at(-1).options.suppressionRevision,revS);
});
test('mounted restore exact ledger scope and review: management only admin, restored authoritative rows not fabricated',async()=>{
  const {h,setView}=await mounted('android',mountAdmin,projectionView([mountB],revR,{management:[mountEntry],review:true}));
  let tree=h.render();assert.match(h.textOf(tree),/wymagające sprawdzenia/);
  h.button(tree,'UKRYTE TRASY (1)').props.onPress();tree=h.render();
  const restore=h.button(tree,'PRZYWRÓĆ trip-20');assert.ok(restore);restore.props.onPress();const dialog=h.dialog(h.render());
  assert.equal(dialog.props.mode,'restore');assert.equal(dialog.props.suppressionId,mountLedger);
  assert.equal(dialog.props.onMutationStart({...actionEvent(dialog),tripId:'trip-999'}),false);
  assert.equal(dialog.props.onMutationStart(actionEvent(dialog)),true);
  assert.equal(h.button(h.render(),'10.0 km'),undefined);
  const next=projectionView([mountA,mountB],revS);setView(next);dialog.props.onSnapshot({...next,range:'recent'});
  assert.ok(h.button(h.render(),'10.0 km'));await dialog.props.onClose({needsRefresh:false});
  assert.equal(h.button(h.render(),'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,false);
});
test('mounted admin-only controls and old API fallback preserve ordinary history',async()=>{
  for(const [role,available] of [['employee',true],['locator',true],['admin',false]]){
    const user={...mountAdmin,role};const {h}=await mounted('web',user,projectionView([mountA],revR,{available}));
    const tree=await showRoute(h,10);assert.equal(h.button(tree,'UKRYJ TRASĘ W HISTORII'),undefined);assert.equal(h.button(tree,'UKRYTE TRASY'),undefined);
    assert.ok(h.button(tree,'Otwórz całą trasę w Mapach Google'));
  }
  const {h}=await mounted('web',mountAdmin,[mountA]);
  const tree=await showRoute(h,10);assert.equal(h.button(tree,'UKRYJ TRASĘ W HISTORII'),undefined);
});
test('mounted stale export picker authorization is revoked synchronously on dialog open and before mandatory mutation',async()=>{
  const {h}=await mounted();let tree=await showRoute(h,10),release,authorize,writes=0;
  h.setExportImplementation(async options=>{authorize=options.authorize;await new Promise(resolve=>{release=resolve;});if(authorize()){writes++;return {status:'saved'};}return {status:'stale'};});
  const saving=h.button(tree,'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.onPress();assert.equal(authorize(),true);
  h.button(tree,'UKRYJ TRASĘ W HISTORII').props.onPress();assert.equal(authorize(),false);
  const dialog=h.dialog(h.render());assert.equal(dialog.props.onMutationStart(actionEvent(dialog)),true);assert.equal(authorize(),false);
  release();await saving;assert.equal(writes,0);assert.ok(h.button(h.render(),'10.0 km'));
});
test('mounted old hide callback cannot open after pending new list; actor switch vetoes old dialog and old snapshot',async()=>{
  const {h}=await mounted();const tree=await showRoute(h,10),oldHide=h.button(tree,'UKRYJ TRASĘ W HISTORII').props.onPress;
  let finish;h.setListImplementation(()=>new Promise(resolve=>{finish=resolve;}));const pending=h.autoRefresh();
  oldHide();assert.equal(h.dialog(h.render()),undefined);
  finish(projectionView([mountA,mountB],revR));await pending;
  const next=await showRoute(h,10);h.button(next,'UKRYJ TRASĘ W HISTORII').props.onPress();const dialog=h.dialog(h.render());
  h.setUser({...mountAdmin,role:'employee'});h.setListImplementation(()=>projectionView([mountA,mountB],revR,{available:false}));h.render();await settle();
  assert.equal(dialog.props.onMutationStart(actionEvent(dialog)),false);
  assert.throws(()=>dialog.props.onSnapshot({...projectionView([mountB],revS),range:'recent'}),/HISTORY_INVALID_RESPONSE/);
  assert.equal(h.dialog(h.render()),undefined);assert.ok(h.button(h.render(),'10.0 km'));
});
test('mounted restore invalidates pending old detail and polls cannot reauthorize export during action',async()=>{
  const {h,setView}=await mounted('android',mountAdmin,projectionView([mountB],revR,{management:[mountEntry]}));
  let release;h.setDetailImplementation(()=>new Promise(resolve=>{release=resolve;}));
  const pending=h.button(h.render(),'11.0 km').props.onPress();
  h.button(h.render(),'UKRYTE TRASY (1)').props.onPress();h.button(h.render(),'PRZYWRÓĆ trip-20').props.onPress();
  const dialog=h.dialog(h.render());assert.ok(dialog);assert.equal(dialog.props.onMutationStart(actionEvent(dialog)),true);
  const calls=h.listCalls.length;await h.autoRefresh();assert.equal(h.listCalls.length,calls);
  const next=projectionView([mountA,mountB],revS);setView(next);dialog.props.onSnapshot({...next,range:'recent'});
  release({vehicleId:mountVehicle,trip:mountB,suppressionRevision:revR});await pending;
  const tree=h.render();assert.equal(h.button(tree,'Otwórz całą trasę w Mapach Google'),undefined);
  assert.equal(h.button(tree,'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,true);
  await dialog.props.onClose({needsRefresh:false});assert.equal(h.button(h.render(),'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,false);
});
test('mounted stale projection detail 409 or hidden 410 closes detail, refreshes current history and never shows old detail',async()=>{
  for(const [status,code] of [[409,'ROUTE_PROJECTION_STALE'],[410,'TRIP_SUPPRESSED']]){
    const {h,setView}=await mounted();h.setDetailImplementation(()=>{setView(projectionView([mountB],revS));throw Object.assign(Error(code),{status,code});});
    await h.button(h.render(),'10.0 km').props.onPress();const tree=h.render();
    assert.equal(h.button(tree,'Otwórz całą trasę w Mapach Google'),undefined);assert.equal(h.button(tree,'10.0 km'),undefined);
    assert.ok(h.button(tree,'11.0 km'));assert.match(h.textOf(tree),/Odświeżam historię/);
  }
});

test('mounted captured stale GPS editor and WebView callback after authoritative suppression cannot PATCH or reopen point',async()=>{
  const {h,setView}=await mounted();let tree=await showRoute(h,10);
  const oldMessage=h.webView(tree).props.onMessage;
  oldMessage({nativeEvent:{data:JSON.stringify({type:'gpsPoint',point:mountA.points[0]})}});
  tree=h.render();h.button(tree,'EDYTUJ BŁĘDNY POMIAR').props.onPress();tree=h.render();
  const oldSave=h.button(tree,'ZAPISZ KOREKTĘ').props.onPress;
  h.button(tree,'ANULUJ').props.onPress();h.button(h.render(),'WRÓĆ DO PRZEJAZDU').props.onPress();
  h.button(h.render(),'UKRYJ TRASĘ W HISTORII').props.onPress();const dialog=h.dialog(h.render());assert.equal(dialog.props.onMutationStart(actionEvent(dialog)),true);
  const next=projectionView([mountB],revS,{management:[mountEntry]});setView(next);dialog.props.onSnapshot({...next,range:'recent'});await dialog.props.onClose({needsRefresh:false,certainty:'confirmed',phase:'confirmed'});
  await oldSave();oldMessage({nativeEvent:{data:JSON.stringify({type:'gpsPoint',point:mountA.points[0]})}});
  tree=h.render();assert.equal(h.patchCalls.length,0);assert.equal(h.button(tree,'EDYTUJ BŁĘDNY POMIAR'),undefined);assert.equal(h.button(tree,'10.0 km'),undefined);
});
test('mounted authorized ordinary point edit uses trusted actual member and expected actor guard; forged or stale WebView point is ignored',async()=>{
  const {h}=await mounted();let tree=await showRoute(h,10),message=h.webView(tree).props.onMessage;
  message({nativeEvent:{data:JSON.stringify({type:'gpsPoint',point:{id:'foreign',latitude:88,longitude:66}})}});
  assert.equal(h.button(h.render(),'EDYTUJ BŁĘDNY POMIAR'),undefined);
  message({nativeEvent:{data:JSON.stringify({type:'gpsPoint',point:{id:mountA.points[0].id,latitude:88,longitude:66}})}});
  tree=h.render();assert.match(h.textOf(tree),/Współrzędne: 10\.000000, 20\.000000/);
  h.button(tree,'EDYTUJ BŁĘDNY POMIAR').props.onPress();await h.button(h.render(),'ZAPISZ KOREKTĘ').props.onPress();
  assert.equal(h.patchCalls.length,1);assert.equal(h.patchCalls[0].pointId,mountA.points[0].id);assert.equal(h.patchCalls[0].payload.latitude,10);assert.equal(h.patchCalls[0].options.expectedUser.uid,mountActor);
  await showRoute(h,11);message({nativeEvent:{data:JSON.stringify({type:'gpsPoint',point:mountA.points[0]})}});
  assert.equal(h.button(h.render(),'EDYTUJ BŁĘDNY POMIAR'),undefined);
});
test('mounted unresolved marker persists across same actor/vehicle remount; ordinary read remains, export/new hide blocked; other scope does not leak',async()=>{
  const {h}=await mounted();let tree=await showRoute(h,10);h.button(tree,'UKRYJ TRASĘ W HISTORII').props.onPress();const dialog=h.dialog(h.render());
  assert.equal(dialog.props.onMutationStart(actionEvent(dialog)),true);
  // A direct close callback cannot bypass unresolved hold either.
  dialog.props.onClose({needsRefresh:true,certainty:'unknown',phase:'uncertain'});
  assert.ok(h.dialog(h.render()));assert.equal(h.button(h.render(),'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,true);
  const remount=routePanelHarness('android',[mountA,mountB],h.holds);remount.selectVehicle(mountVehicle);remount.setUser(mountAdmin);
  remount.setListImplementation(()=>projectionView([mountA,mountB]));remount.setDetailImplementation((id,tripId)=>({vehicleId:id,trip:mountA,suppressionRevision:revR}));
  remount.render();await settle();tree=await showRoute(remount,10);
  assert.match(remount.textOf(tree),/nie został potwierdzony/);assert.equal(remount.button(tree,'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,true);
  assert.equal(remount.button(tree,'UKRYJ TRASĘ W HISTORII').props.disabled,true);
  const otherActor={...mountAdmin,uid:mountOther};remount.setUser(otherActor);remount.render();await settle();tree=remount.render();
  assert.doesNotMatch(remount.textOf(tree),/nie został potwierdzony/);assert.equal(remount.button(tree,'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,false);
});
test('actual mounted Babel panel and actual dialog/client perform explicit reversible hide and restore, with server-only list/stat refresh',async()=>{
  const {h,setView}=await mounted();let server=projectionView([mountA,mountB],revR),posts=[],reads=[],lateResolve;
  const childSource=readFileSync(new URL('../TripSuppressionDialog.js',import.meta.url),'utf8');
  const dialogCode=transformSync(childSource,{babelrc:false,configFile:false,plugins:[
    require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')
  ]}).code;
  const openClient=expectedUser=>openTripSuppressionClient({expectedUser,readToken:async()=> 'synthetic-session',makeId:()=>mountLedger,writeTimeoutMs:5,
    request:async(path,options)=>{
      assert.equal(options.expectedToken,'synthetic-session');
      if(path==='/me')return {user:mountAdmin};
      if(path.includes('/suppression-preview')){
        const at=Date.now();return {ok:true,eligibility:'CONFIRMABLE',mutationEnabled:true,vehicleId:mountVehicle,tripId:mountA.id,range:'recent',
          startedAt:mountA.startedAt,endedAt:mountA.endedAt,pointCount:mountA.pointCount,activityStatus:'completed',
          snapshotAt:new Date(at).toISOString(),expiresAt:new Date(at+240000).toISOString(),proofRevision:'c'.repeat(64)};
      }
      if(options.method==='POST'){
        posts.push({path,body:options.body});
        // Mandatory mounted parent guard ran before the real adapter POST.
        assert.equal(h.button(h.render(),'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,true);
        const restore=path.endsWith('/restore');
        if(!restore)assert.ok(h.button(h.render(),'10.0 km'));
        if(!restore&&posts.length===1)return new Promise(resolve=>{lateResolve=resolve;});
        if(!restore&&posts.length===2)throw Object.assign(new Error('retry conflict'),{status:409,code:'ROUTE_WRITE_CONFLICT'});
        server=restore?projectionView([mountA,mountB],revT):projectionView([mountB],revS,{management:[mountEntry]});setView(server);
        return {ok:true,id:mountLedger,vehicleId:mountVehicle,tripId:mountA.id,revision:restore?'2':'1',restored:restore};
      }
      reads.push(path);
      if(path.includes('/trips/'+mountA.id))return {vehicleId:mountVehicle,trip:mountA,suppressionRevision:server.suppressionRevision};
      if(path.includes('/trips?range='))return server;
      throw new Error('unexpected fixture route '+path);
    }});
  function child(props){
    const cells=[],effects=[];let cursor=0;
    const react={
      useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
      useRef(value){const i=cursor++;return cells[i]??={current:value};},
      useEffect(fn,deps){const i=cursor++,previous=cells[i];if(JSON.stringify(previous?.deps)!==JSON.stringify(deps)){cells[i]={deps};effects.push(()=>{previous?.cleanup?.();cells[i].cleanup=fn();});}},
      createElement(type,props,...children){if(typeof type==='function')return type({...props,children});return {type,props:props||{},children};}
    };
    const rn={};for(const name of ['ActivityIndicator','Modal','Text','TouchableOpacity','View'])rn[name]=name;
    const modules={react,'react-native':rn,'@react-native-async-storage/async-storage':{getItem:async()=>null},
      './apiClient':{api:()=>{throw Error('no real API');},API_TOKEN_KEY:'fixture'},'./kamagViewModel.mjs':{createId:()=>mountLedger},
      './tripSuppressionClient.mjs':{openTripSuppressionClient,tripSuppressionErrorText}};
    const out={};new Function('exports','require',dialogCode)(out,id=>modules[id]);
    const render=()=>{cursor=0;const tree=out.default({...props,openClient});effects.splice(0).forEach(fn=>fn());return tree;};
    const flatten=node=>Array.isArray(node)?node.flatMap(flatten):node&&typeof node==='object'?[node,...node.children.flatMap(flatten)]:[];
    const button=(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&n.props.accessibilityLabel===label);
    return {render,button};
  }
  let tree=await showRoute(h,10);h.button(tree,'UKRYJ TRASĘ W HISTORII').props.onPress();let mountedDialog=h.dialog(h.render());
  let dlg=child(mountedDialog.props);dlg.render();await settle();
  assert.equal(posts.length,0);assert.ok(dlg.button(dlg.render(),'Ukryj trasę'));
  await dlg.button(dlg.render(),'Ukryj trasę').props.onPress();
  assert.equal(posts.length,1);assert.equal(posts[0].body.confirmation,'SUPPRESS_ONE_ROUTE');assert.equal(posts[0].body.idempotencyKey,mountLedger);
  assert.ok(reads.some(path=>path.includes('suppressionRevision='+revR)));
  assert.equal(dlg.button(dlg.render(),'Zamknij')?.props.disabled??dlg.button(dlg.render(),'Zamknij i odśwież')?.props.disabled,true);
  dlg.button(dlg.render(),'Zamknij').props.onPress();await settle();
  assert.ok(h.dialog(h.render()));assert.equal(h.button(h.render(),'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,true);
  await dlg.button(dlg.render(),'Sprawdź wynik – ponów to samo żądanie').props.onPress();
  assert.equal(posts.length,2);assert.deepEqual(posts[1],posts[0]);
  assert.equal(dlg.button(dlg.render(),'Zamknij').props.disabled,true);
  server=projectionView([mountB],revS,{management:[mountEntry]});setView(server);
  lateResolve({ok:true,id:mountLedger,vehicleId:mountVehicle,tripId:mountA.id,revision:'1',restored:false});await settle();
  assert.ok(h.button(h.render(),'10.0 km'));assert.equal(h.button(h.render(),'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,true);
  await dlg.button(dlg.render(),'Sprawdź wynik – ponów to samo żądanie').props.onPress();
  assert.equal(posts.length,3);assert.deepEqual(posts[2],posts[0]);
  assert.equal(h.button(h.render(),'10.0 km'),undefined);assert.ok(h.button(h.render(),'11.0 km'));
  dlg.button(dlg.render(),'Zamknij').props.onPress();await settle();
  tree=h.render();assert.equal(h.button(tree,'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,false);
  h.button(tree,'UKRYTE TRASY (1)').props.onPress();h.button(h.render(),'PRZYWRÓĆ trip-20').props.onPress();
  mountedDialog=h.dialog(h.render());dlg=child(mountedDialog.props);dlg.render();await settle();
  assert.equal(posts.length,3);await dlg.button(dlg.render(),'Przywróć trasę').props.onPress();
  assert.equal(posts.length,4);assert.deepEqual(posts[3].body,{expectedRevision:'1',confirmation:'RESTORE_ONE_ROUTE'});
  assert.ok(h.button(h.render(),'10.0 km'));dlg.button(dlg.render(),'Zamknij').props.onPress();await settle();
  assert.equal(h.button(h.render(),'ZAPISZ WIDOCZNĄ HISTORIĘ CSV').props.disabled,false);
});
