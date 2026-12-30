import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {openTripSuppressionClient,tripSuppressionErrorText} from '../tripSuppressionClient.mjs';
const actor='00000000-0000-4000-8000-000000000001',vehicle='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003';
const key='00000000-0000-4000-8000-000000000004',tripId='trip-20',revision='a'.repeat(64),nextRevision='b'.repeat(64),proof='c'.repeat(64);
const start='2026-01-02T10:00:00.000Z',end='2026-01-02T10:05:00.000Z',snapshotAt='2026-01-02T11:00:00.000Z',expiresAt='2026-01-02T11:04:00.000Z';
const user={uid:actor,role:'admin',disabled:false};
const scope={vehicleId:vehicle,range:'recent'};
const trip={id:tripId,vehicleId:vehicle,startedAt:start,endedAt:end,pointCount:9,activityStatus:'completed',completed:true};
const hideAck={ok:true,id:key,vehicleId:vehicle,tripId,revision:'1',restored:false};
const restoreAck={...hideAck,revision:'2',restored:true};
const ledger={id:key,tripId,revision:'1',startedAt:start,endedAt:end};
function fixture(){
  let token='fixture-session',me=user,list={vehicleId:vehicle,registration:'FIX',name:'Fixture',trips:[trip],warehouseStops:[{id:'dwell-1'}],suppressionReviewRequired:false,suppressionRevision:revision,suppressedRoutes:[]};
  let detail={vehicleId:vehicle,trip:{...trip,points:Array.from({length:9},(_,i)=>({id:String(i+20)}))},suppressionRevision:revision};
  let preview={ok:true,eligibility:'CONFIRMABLE',mutationEnabled:true,vehicleId:vehicle,tripId,range:'recent',startedAt:start,endedAt:end,pointCount:9,activityStatus:'completed',snapshotAt,expiresAt,proofRevision:proof};
  let wall=10000,mono=5000,postHook=null,listHook=null,detailHook=null,meHook=null;
  const calls=[];
  const request=async(path,options={})=>{
    calls.push({path,options});
    assert.equal(options.expectedToken,'fixture-session');
    assert.equal(options.headers['Cache-Control'],'no-store');
    if(path==='/me'){if(meHook)await meHook();return {user:me};}
    if(path.endsWith('/suppression-preview?range=recent'))return preview;
    if(path.endsWith('/suppress')||path.endsWith('/restore')){
      if(postHook)return postHook(path,options);
      if(path.endsWith('/restore')){list={...list,trips:[trip],suppressedRoutes:[],suppressionRevision:nextRevision};return restoreAck;}
      list={...list,trips:[],suppressedRoutes:[ledger],suppressionRevision:nextRevision};return hideAck;
    }
    if(path.includes('/trips/'+tripId)){if(detailHook)return detailHook();return detail;}
    if(path.includes('/trips?range=')){if(listHook)return listHook();return list;}
    throw Error('unexpected path '+path);
  };
  return {calls,request,options:{request,readToken:async()=>token,expectedUser:user,makeId:()=>key,wallNow:()=>wall,monoNow:()=>mono},
    setToken:x=>token=x,setMe:x=>me=x,setList:x=>list=x,setDetail:x=>detail=x,setPreview:x=>preview=x,
    getList:()=>list,setPostHook:x=>postHook=x,setListHook:x=>listHook=x,setDetailHook:x=>detailHook=x,setMeHook:x=>meHook=x,
    advance:(w,m=w)=>{wall+=w;mono+=m;}};
}
const posts=f=>f.calls.filter(x=>x.options.method==='POST');
const read=async f=>openTripSuppressionClient(f.options);
test('admin verification and active session bind every operation; non-admin and swapped session never call suppression',async()=>{
  const f=fixture();
  await assert.rejects(openTripSuppressionClient({...f.options,expectedUser:{...user,role:'employee'}}),/ROUTE_ADMIN_REQUIRED/);
  assert.equal(f.calls.length,0);
  f.setMe({...user,uid:other});await assert.rejects(read(f),/ROUTE_ADMIN_REQUIRED/);assert.equal(posts(f).length,0);
  f.setMe(user);const client=await read(f);f.setToken('switched');
  await assert.rejects(client.prepareHide(scope,tripId),/ROUTE_SESSION_CHANGED/);
  assert.equal(posts(f).length,0);
});
test('fresh revision-bound list/detail and exact preview must precede an explicit hide; no local delete and verified server refresh',async()=>{
  const f=fixture(),client=await read(f),intent=await client.prepareHide(scope,tripId);
  assert.equal(intent.kind,'hide');assert.equal(intent.tripId,tripId);
  assert.equal(posts(f).length,0);assert.equal(f.getList().trips.length,1);
  assert.ok(f.calls.some(x=>x.path.includes('/trips/'+tripId+'?')&&x.path.includes('suppressionRevision='+revision)));
  assert.match(f.calls.at(-1).path,/suppression-preview\?range=recent$/);
  await assert.rejects(client.submit(intent),/ROUTE_CONFIRMATION_REQUIRED/);
  const out=await client.submit(intent,{confirmed:true});
  assert.equal(out.status,'confirmed');assert.equal(out.visibility,'hidden');assert.equal(out.snapshot.trips.length,0);
  assert.equal(out.snapshot.warehouseStops[0].id,'dwell-1');
  assert.equal(out.snapshot.suppressionRevision,nextRevision);
  assert.equal(posts(f).length,1);assert.deepEqual(posts(f)[0].options.body,{range:'recent',proofRevision:proof,idempotencyKey:key,confirmation:'SUPPRESS_ONE_ROUTE'});
  assert.equal(posts(f)[0].path,'/gps/'+vehicle+'/trips/'+tripId+'/suppress');
});
test('mismatched detail revision, preview identity/metrics, incomplete route and unresolved review prevent confirmation',async()=>{
  for(const patch of [
    {detail:{vehicleId:vehicle,trip,suppressionRevision:nextRevision}},
    {preview:{ok:true,eligibility:'CONFIRMABLE',mutationEnabled:true,vehicleId:other,tripId,range:'recent',startedAt:start,endedAt:end,pointCount:9,activityStatus:'completed',snapshotAt,expiresAt,proofRevision:proof}},
    {list:{vehicleId:vehicle,trips:[{...trip,completed:false,activityStatus:'recent_open'}],warehouseStops:[],suppressionReviewRequired:false,suppressionRevision:revision,suppressedRoutes:[]}},
    {list:{vehicleId:vehicle,trips:[trip],warehouseStops:[],suppressionReviewRequired:true,suppressionRevision:revision,suppressedRoutes:[]}}
  ]){
    const f=fixture();if(patch.detail)f.setDetail(patch.detail);if(patch.preview)f.setPreview(patch.preview);if(patch.list)f.setList(patch.list);
    const client=await read(f);await assert.rejects(client.prepareHide(scope,tripId));assert.equal(posts(f).length,0);
  }
  const f=fixture(),client=await read(f),intent=await client.prepareHide(scope,tripId);
  f.advance(241000);await assert.rejects(client.submit(intent,{confirmed:true}),/ROUTE_PREVIEW_EXPIRED/);assert.equal(posts(f).length,0);
});
test('concurrent taps and superseded list requests cannot create duplicate writes or revive old revision',async()=>{
  const f=fixture(),client=await read(f);let releaseFirst;
  f.setListHook(()=>new Promise(resolve=>{releaseFirst=resolve;}));
  const earlier=client.readList(scope);await new Promise(resolve=>setImmediate(resolve));
  f.setListHook(null);f.setList({...f.getList(),suppressionRevision:nextRevision});await client.readList(scope);
  releaseFirst({...f.getList(),suppressionRevision:revision});await assert.rejects(earlier,/ROUTE_CLIENT_STALE/);
  f.setList({...f.getList(),suppressionRevision:revision});
  const intent=await client.prepareHide(scope,tripId);let finish;
  f.setPostHook(()=>new Promise(resolve=>{finish=resolve;}));
  const p1=client.submit(intent,{confirmed:true});const p2=client.submit(intent,{confirmed:true});
  const rejection=assert.rejects(p2,/ROUTE_INTENT_USED/);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(posts(f).length,1);
  f.setList({...f.getList(),trips:[],suppressedRoutes:[ledger],suppressionRevision:nextRevision});finish(hideAck);
  await rejection;assert.equal((await p1).status,'confirmed');assert.equal(posts(f).length,1);
});
test('old API without suppression revision or mismatched preview details does not expose a mutation',async()=>{
  const f=fixture(),client=await read(f);f.setList({vehicleId:vehicle,trips:[trip],warehouseStops:[]});
  await assert.rejects(client.prepareHide(scope,tripId),/ROUTE_INVALID_RESPONSE/);
  f.setList({vehicleId:vehicle,trips:[trip],warehouseStops:[],suppressedRoutes:[],suppressionReviewRequired:false,suppressionRevision:revision});
  f.setPreview({ok:true,eligibility:'CONFIRMABLE',mutationEnabled:true,vehicleId:vehicle,tripId,range:'recent',startedAt:start,endedAt:end,pointCount:10,activityStatus:'completed',snapshotAt,expiresAt,proofRevision:proof});
  await assert.rejects(client.prepareHide(scope,tripId),/ROUTE_PREVIEW_MISMATCH/);assert.equal(posts(f).length,0);
});
test('old list revision, forged intent and rollback clock cannot send hide',async()=>{
  let f=fixture(),client=await read(f),intent=await client.prepareHide(scope,tripId);
  f.setList({...f.getList(),suppressionRevision:nextRevision});await client.readList(scope);
  await assert.rejects(client.submit(intent,{confirmed:true}),/ROUTE_PROJECTION_STALE/);
  await assert.rejects(client.submit({...intent},{confirmed:true}),/ROUTE_INTENT_INVALID/);assert.equal(posts(f).length,0);
  f=fixture();client=await read(f);intent=await client.prepareHide(scope,tripId);
  f.advance(-100,10);await assert.rejects(client.submit(intent,{confirmed:true}),/ROUTE_PREVIEW_EXPIRED/);
  f.advance(100,10);await assert.rejects(client.submit(intent,{confirmed:true}),/ROUTE_INTENT_USED/);assert.equal(posts(f).length,0);
});
test('ambiguous network outcome retains exact UUID and body; retry only by explicit confirmation, no optimistic list changes',async()=>{
  const f=fixture(),client=await read(f),intent=await client.prepareHide(scope,tripId);
  f.setPostHook(()=>{throw Error('Network request failed');});
  const first=await client.submit(intent,{confirmed:true});assert.equal(first.status,'uncertain');assert.equal(f.getList().trips.length,1);
  await assert.rejects(client.retry(intent),/ROUTE_CONFIRMATION_REQUIRED/);
  f.advance(400000);
  f.setPostHook(()=>{f.setList({...f.getList(),trips:[],suppressedRoutes:[ledger],suppressionRevision:nextRevision});return {...hideAck,replayed:true};});
  const second=await client.retry(intent,{confirmed:true});assert.equal(second.status,'confirmed');assert.equal(second.visibility,'hidden');
  assert.equal(posts(f).length,2);assert.deepEqual(posts(f)[0].options.body,posts(f)[1].options.body);
});
test('bounded mutation wait stays uncertain without aborting or minting a new key; explicit retry reconciles a late first response',async()=>{
  const f=fixture(),client=await openTripSuppressionClient({...f.options,writeTimeoutMs:5}),intent=await client.prepareHide(scope,tripId);
  let finish;f.setPostHook(()=>new Promise(resolve=>{finish=resolve;}));
  const timedOut=await client.submit(intent,{confirmed:true});assert.equal(timedOut.status,'uncertain');assert.equal(timedOut.code,'ROUTE_WRITE_TIMEOUT');assert.equal(posts(f).length,1);
  f.setPostHook(()=>{f.setList({...f.getList(),trips:[],suppressedRoutes:[ledger],suppressionRevision:nextRevision});return {...hideAck,replayed:true};});
  const recovered=await client.retry(intent,{confirmed:true});assert.equal(recovered.status,'confirmed');assert.equal(recovered.visibility,'hidden');
  finish(hideAck);await new Promise(resolve=>setImmediate(resolve));assert.equal(posts(f).length,2);assert.deepEqual(posts(f)[0].options.body,posts(f)[1].options.body);
});
test('409/410 are honest refresh-required states; 409 never repeats a stale confirmation and no raw delete is sent',async()=>{
  for(const code of ['ROUTE_SELECTION_STALE','ROUTE_WRITE_CONFLICT']){
    const f=fixture(),client=await read(f),intent=await client.prepareHide(scope,tripId);
    f.setPostHook(()=>{throw Object.assign(Error(code),{status:409,code});});
    const result=await client.submit(intent,{confirmed:true});assert.equal(result.status,'refresh_required');
    await assert.rejects(client.retry(intent,{confirmed:true}),/ROUTE_RETRY_NOT_ALLOWED/);
    assert.equal(posts(f).length,1);
  }
  const f=fixture(),client=await read(f);f.setDetailHook(()=>{throw Object.assign(Error('TRIP_SUPPRESSED'),{status:410,code:'TRIP_SUPPRESSED'});});
  await assert.rejects(client.prepareHide(scope,tripId),/TRIP_SUPPRESSED/);assert.equal(posts(f).length,0);
  assert.match(tripSuppressionErrorText({code:'TRIP_SUPPRESSED'}),/ukryt/i);
});
test('restore only verified current ledger revision; explicit CAS, same server refresh, review does not block restore',async()=>{
  const f=fixture();f.setList({...f.getList(),trips:[],suppressedRoutes:[ledger],suppressionReviewRequired:true});
  const client=await read(f),intent=await client.prepareRestore(scope,key);
  assert.equal(intent.kind,'restore');assert.equal(intent.tripId,tripId);
  await assert.rejects(client.submit(intent),/ROUTE_CONFIRMATION_REQUIRED/);
  const out=await client.submit(intent,{confirmed:true});assert.equal(out.status,'confirmed');assert.equal(out.visibility,'restored');
  assert.equal(posts(f)[0].path,'/gps/'+vehicle+'/trip-suppressions/'+key+'/restore');
  assert.deepEqual(posts(f)[0].options.body,{expectedRevision:'1',confirmation:'RESTORE_ONE_ROUTE'});
  assert.equal(out.snapshot.trips.length,1);
  f.setList({...f.getList(),suppressedRoutes:[{...ledger,revision:'2'}]});
  await assert.rejects(client.prepareRestore(scope,key),/ROUTE_(REVISION_CONFLICT|INVALID_RESPONSE)/);
});
test('commit followed by failed refresh is not a failed write; unchanged review/visible route is never labeled deleted',async()=>{
  const f=fixture(),client=await read(f),intent=await client.prepareHide(scope,tripId);
  f.setPostHook(()=>{f.setListHook(()=>{throw Error('fetch failed');});return hideAck;});
  let result=await client.submit(intent,{confirmed:true});assert.equal(result.status,'confirmed_refresh_required');assert.equal(posts(f).length,1);
  f.setListHook(null);f.setList({...f.getList(),trips:[trip],suppressedRoutes:[ledger],suppressionReviewRequired:true,suppressionRevision:nextRevision});
  result=await client.refreshCommitted(intent);assert.equal(result.status,'confirmed');assert.equal(result.visibility,'review');assert.equal(posts(f).length,1);
});
test('changed session during write discards response and never applies old identity snapshot',async()=>{
  const f=fixture(),client=await read(f),intent=await client.prepareHide(scope,tripId);
  f.setPostHook(()=>{f.setToken('other-user');return hideAck;});
  await assert.rejects(client.submit(intent,{confirmed:true}),/ROUTE_SESSION_CHANGED/);assert.equal(posts(f).length,1);
});

const require=createRequire(import.meta.url);
const {transformSync}=require('@babel/core');
const dialogSource=readFileSync(new URL('../TripSuppressionDialog.js',import.meta.url),'utf8');
const compiled=transformSync(dialogSource,{babelrc:false,configFile:false,plugins:[
  require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')
]}).code;
test('actual default GP wrapper binds the existing api transport and existing session token key',async()=>{
  const f=fixture(),modules={react:{},'react-native':{},'@react-native-async-storage/async-storage':{getItem:async name=>{assert.equal(name,'fixture-token-key');return 'fixture-session';}},
    './apiClient':{api:f.request,API_TOKEN_KEY:'fixture-token-key'},'./kamagViewModel.mjs':{createId:()=>key},'./tripSuppressionClient.mjs':{openTripSuppressionClient,tripSuppressionErrorText}};
  const out={};new Function('exports','require',compiled)(out,id=>modules[id]);
  const client=await out.openGpTripSuppressionClient(user);assert.equal(f.calls[0].path,'/me');assert.equal((await client.readList(scope)).suppressionRevision,revision);assert.equal(posts(f).length,0);
});
function dialogHarness(f,initial={}){
  const cells=[],effects=[],snapshots=[],closes=[],refreshes=[];let cursor=0,opens=0;
  const react={
    useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
    useRef(value){const i=cursor++;return cells[i]??={current:value};},
    useEffect(fn,deps){const i=cursor++,previous=cells[i];if(JSON.stringify(previous?.deps)!==JSON.stringify(deps)){cells[i]={deps};effects.push(()=>{previous?.cleanup?.();cells[i].cleanup=fn();});}},
    createElement(type,props,...children){if(typeof type==='function')return type({...props,children});return {type,props:props||{},children};}
  };
  const reactNative={};for(const name of ['ActivityIndicator','Modal','Text','TouchableOpacity','View'])reactNative[name]=name;
  const modules={react,'react-native':reactNative,'@react-native-async-storage/async-storage':{getItem:async()=>null},
    './apiClient':{api:()=>{throw Error('production transport not used');},API_TOKEN_KEY:'fixture'},
    './kamagViewModel.mjs':{createId:()=>key},'./tripSuppressionClient.mjs':{openTripSuppressionClient,tripSuppressionErrorText}};
  const out={};new Function('exports','require',compiled)(out,id=>modules[id]);
  let props={visible:true,user,vehicleId:vehicle,range:'recent',tripId,mode:'hide',
    onSnapshot:s=>snapshots.push(s),onClose:s=>closes.push(s),onRefreshRequested:s=>refreshes.push(s),
    openClient:async()=>{opens++;return read(f);},...initial};
  const render=()=>{cursor=0;const tree=out.default(props);const pending=effects.splice(0);pending.forEach(fn=>fn());return tree;};
  const flatten=node=>Array.isArray(node)?node.flatMap(flatten):node&&typeof node==='object'?[node,...node.children.flatMap(flatten)]:[];
  const textOf=node=>Array.isArray(node)?node.map(textOf).join(''):node&&typeof node==='object'?textOf(node.children):typeof node==='string'||typeof node==='number'?String(node):'';
  const button=(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&n.props.accessibilityLabel===label);
  return {render,button,textOf,snapshots,closes,refreshes,setProps:next=>{props={...props,...next};},get opens(){return opens;}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
test('actual dialog JSX is absent for non-admin; explicit hide only, authoritative refreshed snapshot and no misleading permanent deletion text',async()=>{
  const f=fixture(),h=dialogHarness(f,{user:{...user,role:'employee'}});
  assert.equal(h.render(),null);await settle();assert.equal(h.opens,0);
  h.setProps({user});h.render();await settle();const tree=h.render(),button=h.button(tree,'Ukryj trasę');
  assert.ok(button);assert.match(h.textOf(tree),/nie z danych GPS/);assert.equal(posts(f).length,0);
  await button.props.onPress();const result=h.render();assert.match(h.textOf(result),/Trasa została ukryta/);assert.equal(h.snapshots.length,1);assert.equal(h.snapshots[0].trips.length,0);
});
test('actual dialog stale hide button cannot trigger new restore command in same vehicle; restore requires its own press',async()=>{
  const f=fixture(),h=dialogHarness(f);h.render();await settle();
  const old=h.button(h.render(),'Ukryj trasę').props.onPress;
  f.setList({...f.getList(),trips:[],suppressedRoutes:[ledger]});
  h.setProps({mode:'restore',suppressionId:key});h.render();await settle();
  const restore=h.button(h.render(),'Przywróć trasę');assert.ok(restore);
  await old();assert.equal(posts(f).length,0);
  await restore.props.onPress();assert.equal(posts(f).length,1);assert.match(posts(f)[0].path,/\/restore$/);
});
test('actual dialog 409 refresh forces new preview and confirmation; uncertain retry uses same exact command',async()=>{
  const f=fixture(),h=dialogHarness(f);h.render();await settle();
  f.setPostHook(()=>{throw Object.assign(Error('ROUTE_SELECTION_STALE'),{status:409,code:'ROUTE_SELECTION_STALE'});});
  await h.button(h.render(),'Ukryj trasę').props.onPress();
  const refresh=h.button(h.render(),'Odśwież i sprawdź ponownie');assert.ok(refresh);
  refresh.props.onPress();h.render();await settle();assert.equal(posts(f).length,1);assert.equal(h.refreshes.length,1);
  f.setPostHook(()=>{throw Error('Network failed');});
  await h.button(h.render(),'Ukryj trasę').props.onPress();
  const retry=h.button(h.render(),'Sprawdź wynik – ponów to samo żądanie');assert.ok(retry);
  assert.match(h.textOf(h.render()),/Nie wiadomo jeszcze/);
  f.setPostHook(()=>{f.setList({...f.getList(),trips:[],suppressedRoutes:[ledger],suppressionRevision:nextRevision});return hideAck;});
  await retry.props.onPress();assert.equal(posts(f).length,3);assert.deepEqual(posts(f)[1].options.body,posts(f)[2].options.body);
  const oldRetry=retry.props.onPress;await oldRetry();assert.equal(posts(f).length,3);
  assert.match(h.textOf(h.render()),/Trasa została ukryta/);
});
test('actual dialog changed actor/scope while write pending drops old server response and does not apply old snapshot',async()=>{
  const f=fixture(),h=dialogHarness(f);h.render();await settle();let release;
  f.setPostHook(()=>new Promise(resolve=>{release=resolve;}));
  const pending=h.button(h.render(),'Ukryj trasę').props.onPress();await settle();
  assert.equal(posts(f).length,1);h.setProps({user:{...user,role:'employee'}});assert.equal(h.render(),null);
  release(hideAck);await pending;assert.equal(h.snapshots.length,0);assert.equal(h.render(),null);
});
test('actual dialog confirmed write with failed refresh offers reading only, never repeats POST',async()=>{
  const f=fixture(),h=dialogHarness(f);h.render();await settle();
  f.setPostHook(()=>{f.setListHook(()=>{throw Error('offline');});return hideAck;});
  await h.button(h.render(),'Ukryj trasę').props.onPress();
  assert.match(h.textOf(h.render()),/Serwer potwierdził operację/);
  const refresh=h.button(h.render(),'Wczytaj historię');assert.ok(refresh);assert.equal(h.snapshots.length,0);
  f.setListHook(null);f.setList({...f.getList(),trips:[],suppressedRoutes:[ledger],suppressionRevision:nextRevision});
  await refresh.props.onPress();assert.equal(posts(f).length,1);assert.equal(h.snapshots.length,1);
});
