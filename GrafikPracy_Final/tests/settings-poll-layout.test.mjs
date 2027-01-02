import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import * as actualOwner from '../ownerRead.mjs';
const require=createRequire(import.meta.url);
const {transformSync}=require('@babel/core');
const compile=name=>transformSync(readFileSync(new URL('../'+name,import.meta.url),'utf8'),{babelrc:false,configFile:false,plugins:[
  require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')
]}).code;
const ownerCode=compile('OwnerRead.js'),panelCode=compile('AdminUsersPanel.js'),apiCode=compile('apiClient.js');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(r=>setImmediate(r));
const admin={uid:'admin',role:'admin',displayName:'Admin'};
const a={uid:'employee-a',role:'employee',displayName:'Employee A',disabled:false};
const b={uid:'employee-b',role:'employee',displayName:'Employee B',disabled:false};
function mount({realTransport=false,fontScale=1,width=360,initialState='active',platform='android',enabled=true}={}){
  const hooks=[],effects=[],grantChecks=[],polls=[],mutations=[],rowsHistory=[],paths=[],appListeners=new Set(),webListeners=new Set();
  const slotRef={current:null};let authority={active:true},scopeEpoch=0,rosterCalls=0;
  let cursor=0,users=[admin,a,b],failRoster=false,rosterImpl=null,token='synthetic',readTokenImpl=null,mutationImpl=null;
  const react={
    Fragment:Symbol('Fragment'),useState(value){const i=cursor++;if(!(i in hooks))hooks[i]=value;return [hooks[i],v=>{hooks[i]=typeof v==='function'?v(hooks[i]):v;}]},
    useRef(value){const i=cursor++;return hooks[i]??={current:value};},
    useEffect(fn,deps){const i=cursor++,old=hooks[i];if(!old||old.deps.length!==deps.length||deps.some((v,j)=>!Object.is(v,old.deps[j]))){hooks[i]={deps};effects.push(()=>{old?.cleanup?.();hooks[i].cleanup=fn();});}},
    createElement(type,props,...children){return {type,props:props||{},children};}
  };
  const appState={currentState:initialState,addEventListener:(_event,fn)=>{appListeners.add(fn);return {remove(){appListeners.delete(fn)}}}};
  const doc={hidden:initialState!=='active',visibilityState:initialState==='active'?'visible':'hidden',addEventListener:(_e,fn)=>webListeners.add(fn),removeEventListener:(_e,fn)=>webListeners.delete(fn)};
  const native={useWindowDimensions:()=>({width,fontScale}),AppState:appState,Platform:{OS:platform},Alert:{alert(){}},...Object.fromEntries(['Modal','ScrollView','Text','TextInput','TouchableOpacity','View'].map(x=>[x,x]))};
  const mockApi=async(path,options={})=>{
    paths.push(path);
    if(path==='/users'){rosterCalls++;if(rosterImpl)return rosterImpl();if(failRoster)throw Error('NETWORK');return {users:users.map(row=>({...row}))};}
    if(path==='/me')return {user:admin};
    if(path==='/owner-read/grants'){const pending=deferred();grantChecks.push(pending);return pending.promise;}
    if(path.startsWith('/owner-read/grants/')){mutations.push([path,options.method]);return mutationImpl?mutationImpl():{ok:true};}
    throw Error('unexpected path');
  };
  const storage={getItem:async()=>readTokenImpl?readTokenImpl():token};
  const actualApi={};
  new Function('exports','require','process','fetch',apiCode)(actualApi,name=>name==='@react-native-async-storage/async-storage'?storage:undefined,{env:{EXPO_PUBLIC_API_URL:'https://fixture.invalid'}},async(url,options)=>{
    const path=new URL(url).pathname.replace(/^\/api/,'');
    const data=await mockApi(path,options);return {ok:true,json:async()=>data};
  });
  const api=realTransport?actualApi.api:mockApi;
  const owner={};new Function('exports','require',ownerCode)(owner,name=>({react,'react-native':native,
    '@react-native-async-storage/async-storage':storage,'./apiClient':{api,API_TOKEN_KEY:'fixture'},'./ownerRead.mjs':actualOwner})[name]);
  const out={};new Function('exports','require','setInterval','clearInterval','document',panelCode)(out,name=>({react,'react-native':native,
    './OwnerRead':{useOwnerGrants:(...args)=>{rowsHistory.push(args[1]);return owner.useOwnerGrants(...args);}},'./apiClient':{api},
    './AdminFleetPanel':'Fleet','./AdminUserService':{}})[name],fn=>{polls.push(fn);return polls.length;},()=>{},doc);
  const render=()=>{cursor=0;const captured=authority;const tree=out.default({cloudUser:admin,rosterEnabled:enabled,rosterCurrent:()=>captured.active&&captured===authority,rosterScopeKey:scopeEpoch,rosterSlotRef:slotRef});effects.splice(0).forEach(fn=>fn());return tree;};
  const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x&&typeof x==='object'?(x.type==='Modal'&&!x.props.visible?[]:[x,...flatten(x.children)]):[];
  const label=x=>Array.isArray(x)?x.map(label).join(''):x&&typeof x==='object'?label(x.children):x==null||typeof x==='boolean'?'':String(x);
  const controls=tree=>flatten(tree).filter(x=>x.type==='TouchableOpacity'&&/podgląd|Sprawdzam dostęp|Nie potwierdzono listy kont|Sprawdź dostęp ponownie|Sprawdzam…/.test(label(x)));
  return {render,controls,label,flatten,rowsHistory,grantChecks,mutations,paths,poll:()=>polls.at(-1)(),slotRef,rosterCalls:()=>rosterCalls,switchScope:()=>{authority.active=false;authority={active:true};scopeEpoch++;},disableScope:()=>{authority.active=false;enabled=false;scopeEpoch++;},foreground:value=>{appState.currentState=value;doc.hidden=value!=='active';doc.visibilityState=doc.hidden?'hidden':'visible';for(const fn of appListeners)fn(value);for(const fn of webListeners)fn();},users:value=>users=value,fail:value=>failRoster=value,roster:fn=>rosterImpl=fn,token:value=>token=value,readToken:fn=>readTokenImpl=fn,mutation:fn=>mutationImpl=fn};
}
async function initialize(h){
  h.render();await tick();const tree=h.render();await tick();
  return tree;
}
function fixedSlots(h,tree,count){
  const slots=h.controls(tree);assert.equal(slots.length,count);
  for(const slot of slots){assert.equal(slot.props.style.minHeight,68);assert.equal(slot.props.style.marginVertical,6);}
  return slots;
}
test('real mounted poll never removes grant control height above scroll during repeated identical roster checks',async()=>{
  const h=mount();let tree=await initialize(h);
  fixedSlots(h,tree,2).forEach(x=>assert.equal(x.props.disabled,true));
  const pending=h.grantChecks.at(-1);pending.resolve({uids:[a.uid]});await tick();tree=h.render();
  const prior=fixedSlots(h,tree,2);assert.equal(prior[0].props.disabled,false);
  const rosterBefore=h.rowsHistory.at(-1),heightBefore=prior.reduce((sum,node)=>sum+node.props.style.minHeight+2*node.props.style.marginVertical,0);
  for(let i=0;i<3;i++){
    await h.poll();tree=h.render();await tick();
    const checking=fixedSlots(h,tree,2);assert.equal(checking.reduce((sum,node)=>sum+node.props.style.minHeight+2*node.props.style.marginVertical,0),heightBefore);
    checking.forEach(x=>assert.equal(x.props.disabled,true));assert.equal(h.rowsHistory.at(-1),rosterBefore);
    await prior[0].props.onPress();assert.equal(h.mutations.length,0);
    h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();fixedSlots(h,tree,2).forEach(x=>assert.equal(x.props.disabled,false));
  }
});
test('grant failure and roster poll failure hold layout, revoke old actions, and recover only on new successful check',async()=>{
  const h=mount();let tree=await initialize(h);h.grantChecks.at(-1).reject(Error('fixture'));await tick();tree=h.render();
  const retry=fixedSlots(h,tree,2);assert.match(h.label(retry[0]),/Sprawdź dostęp ponownie/);
  await retry[0].props.onPress();tree=h.render();await tick();h.grantChecks.at(-1).resolve({uids:[a.uid]});await tick();tree=h.render();
  const old=fixedSlots(h,tree,2)[0];h.fail(true);await h.poll();tree=h.render();
  fixedSlots(h,tree,2).forEach(x=>assert.equal(x.props.disabled,true));await old.props.onPress();assert.equal(h.mutations.length,0);
  h.fail(false);await h.poll();tree=h.render();await tick();fixedSlots(h,tree,2).forEach(x=>assert.equal(x.props.disabled,true));
  h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();fixedSlots(h,tree,2).forEach(x=>assert.equal(x.props.disabled,false));
});
test('retired physical roster slot blocks overlap; fresh authoritative roster removes row and old grant cannot restore it',async()=>{
  const h=mount();let tree=await initialize(h);h.grantChecks.at(-1).resolve({uids:[a.uid]});await tick();tree=h.render();
  const old=fixedSlots(h,tree,2)[0];
  const slow=deferred(),fast=deferred();let count=0;h.roster(()=>++count===1?slow.promise:fast.promise);
  const previous=h.poll();h.switchScope();tree=h.render();const skipped=h.poll();assert.equal(count,1,'retired slot remains occupied until physically settled');await skipped;
  slow.resolve({users:[admin,a,b]});await previous;tree=h.render();await old.props.onPress();assert.equal(h.mutations.length,0);
  const latest=h.poll();fast.resolve({users:[admin,b]});await latest;tree=h.render();await tick();
  assert.doesNotMatch(h.label(tree),/Employee A/);fixedSlots(h,tree,1);
  await old.props.onPress();assert.equal(h.mutations.length,0);
  h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();assert.equal(fixedSlots(h,tree,1)[0].props.disabled,false);
});
test('current checked grant remains actionable once, stale callback rejected after new generation',async()=>{
  const h=mount();let tree=await initialize(h);
  h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
  const current=fixedSlots(h,tree,2)[0];await current.props.onPress();assert.deepEqual(h.mutations,[['/owner-read/grants/employee-a','PUT']]);
  tree=h.render();await tick();fixedSlots(h,tree,2).forEach(x=>assert.equal(x.props.disabled,true));await current.props.onPress();assert.equal(h.mutations.length,1);
  h.grantChecks.at(-1).resolve({uids:[a.uid]});await tick();tree=h.render();assert.match(h.label(fixedSlots(h,tree,2)[0]),/Cofnij podgląd/);
});

test('settled old grant disappears on base during equal roster poll; fixed slot remains after fetch starts before render and response',async()=>{
  const h=mount();h.render();await tick();let tree=h.render();await tick();
  h.grantChecks.at(-1).resolve({uids:[a.uid]});await tick();tree=h.render();
  const old=h.controls(tree)[0];assert.equal(h.controls(tree).length,2);
  const pending=deferred();h.roster(()=>pending.promise);
  const refresh=h.poll();await old.props.onPress();assert.equal(h.mutations.length,0);
  tree=h.render();assert.equal(h.controls(tree).length,2);
  pending.resolve({users:[admin,a,b]});await refresh;tree=h.render();
  assert.equal(h.controls(tree).length,2);
});

test('equal roster response does not collapse controls until grants resolve (observed jump trigger)',async()=>{
 const h=mount();h.render();await tick();let tree=h.render();await tick();
 h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 assert.equal(h.controls(tree).length,2);
 await h.poll();tree=h.render();assert.equal(h.controls(tree).length,2);
});

test('successful grant write retires captured command before React rerender',async()=>{
 const h=mount({realTransport:true});let tree=await initialize(h);h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 const old=fixedSlots(h,tree,2)[0];await old.props.onPress();assert.equal(h.mutations.length,1);
 await old.props.onPress();assert.equal(h.mutations.length,1);
});
for(const pausedRead of [1,2])test('poll invalidates captured grant while token await '+pausedRead+' is pending, actual transport emits zero PUT/DELETE',async()=>{
 const h=mount({realTransport:true});let tree=await initialize(h);h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 const old=fixedSlots(h,tree,2)[0],pause=deferred();let count=0;h.readToken(()=>++count===pausedRead?pause.promise:'synthetic');
 const press=old.props.onPress();await tick();assert.equal(count,pausedRead);
 h.roster(()=>new Promise(()=>{}));h.poll();pause.resolve('synthetic');await press;assert.equal(h.mutations.length,0);
});
test('large-font narrow screen grant status has stable minimum size and no text line-clipping',async()=>{
 const h=mount({fontScale:2,width:320});let tree=await initialize(h);
 const before=h.controls(tree);assert.equal(before.length,2);
 for(const slot of before){assert.ok(slot.props.style.minHeight>68);assert.equal(slot.props.style.height,undefined);assert.equal(slot.children[0].props.numberOfLines,undefined);}
 h.grantChecks.at(-1).resolve({uids:[a.uid]});await tick();tree=h.render();
 const after=h.controls(tree);assert.equal(after.length,2);assert.equal(before[0].props.style.minHeight,after[0].props.style.minHeight);
 const statusNode=h.flatten(tree).find(n=>n.type==='View'&&n.children.some(child=>child?.props?.accessibilityLabel==='Lista kont'));
 assert.ok(statusNode.props.style.minHeight>40);assert.equal(statusNode.props.style.height,undefined);
 h.fail(true);await h.poll();tree=h.render();const failed=h.flatten(tree).find(n=>n.type==='View'&&n.children.some(child=>child?.props?.accessibilityLabel?.startsWith('Lista kont niepotwierdzona')));assert.equal(failed.props.style.minHeight,statusNode.props.style.minHeight);assert.equal(failed.children[0].props.numberOfLines,undefined);
});

test('actual generic API admission rejects after its own token wait with explicit code and preserves absent guard',async()=>{
 const token=deferred(),calls=[],actual={};let allow=true;
 new Function('exports','require','process','fetch',apiCode)(actual,()=>({getItem:()=>token.promise}),{env:{EXPO_PUBLIC_API_URL:'https://fixture.invalid'}},async(url,options)=>{calls.push(options.method);return {ok:true,json:async()=>({ok:true})};});
 const pending=actual.api('/fixture',{method:'PUT',expectedToken:'synthetic',authorize:()=>allow,authorizationErrorCode:'OWNER_GRANT_STALE'});
 allow=false;token.resolve('synthetic');await assert.rejects(pending,e=>e.code==='OWNER_GRANT_STALE');assert.deepEqual(calls,[]);
 await actual.api('/fixture',{method:'GET',expectedToken:'synthetic'});assert.deepEqual(calls,['GET']);
 await assert.rejects(actual.api('/fixture',{method:'DELETE',authorize:()=>false}),e=>e.code==='API_REQUEST_STALE');assert.deepEqual(calls,['GET']);
});

test('already dispatched grant write completing after newer poll retires overlapping result; no automatic replay',async()=>{
 const h=mount({realTransport:true});let tree=await initialize(h);h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 const completion=deferred();h.mutation(()=>completion.promise);const press=h.controls(tree)[0].props.onPress();await tick();assert.equal(h.mutations.length,1);
 await h.poll();tree=h.render();await tick();h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 const overlapping=h.controls(tree)[0];assert.equal(overlapping.props.disabled,true);
 completion.resolve({ok:true});await press;await overlapping.props.onPress();assert.equal(h.mutations.length,1);
 tree=h.render();await tick();assert.equal(h.controls(tree)[0].props.disabled,true);
 h.grantChecks.at(-1).resolve({uids:[a.uid]});await tick();tree=h.render();assert.match(h.label(h.controls(tree)[0]),/Cofnij podgląd/);
});

test('slow authoritative roster holds one physical request; skipped ticks do not retire first current response',async()=>{
 const h=mount();let tree=await initialize(h);h.grantChecks.at(-1).resolve({uids:[a.uid]});await tick();tree=h.render();
 const old=fixedSlots(h,tree,2)[0],pending=deferred();let count=0;h.roster(()=>{count++;return pending.promise;});
 const first=h.poll(),skipped=h.poll();assert.equal(count,1,'no overlapping physical /users read');
 await old.props.onPress();assert.equal(h.mutations.length,0);
 pending.resolve({users:[admin,b]});await first;await skipped;tree=h.render();await tick();
 assert.doesNotMatch(h.label(tree),/Employee A/);fixedSlots(h,tree,1);
 h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();assert.equal(fixedSlots(h,tree,1)[0].props.disabled,false);
});
test('native unknown and WWW hidden roster never dispatch before visible; background retirement discards response and resumes only when physical slot is free',async()=>{
 for(const platform of ['android','web']){
  const h=mount({initialState:'unknown',platform});h.render();await tick();assert.equal(h.rosterCalls(),0);await h.poll();assert.equal(h.rosterCalls(),0);
  const pending=deferred();h.roster(()=>pending.promise);h.foreground('active');await tick();assert.equal(h.rosterCalls(),1);assert.ok(h.slotRef.current);
  h.foreground('background');await h.poll();assert.equal(h.rosterCalls(),1);h.foreground('active');await h.poll();assert.equal(h.rosterCalls(),1,'no overlap on resume');
  pending.resolve({users:[admin,a,b]});await tick();h.render();assert.equal(h.slotRef.current,null);assert.equal(h.grantChecks.length,0,'retired result not forwarded');
  h.roster(()=>({users:[admin,b]}));await h.poll();h.render();await tick();assert.equal(h.rosterCalls(),2);assert.equal(h.grantChecks.length,1);
 }
});
test('retired deferred token after scope transition never dispatches /users, fresh poll after completion works',async()=>{
 const h=mount({realTransport:true});let tree=await initialize(h);h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 const old=fixedSlots(h,tree,2)[0],pause=deferred();const before=h.rosterCalls();h.readToken(()=>pause.promise);
 const pending=h.poll();await tick();h.switchScope();h.render();const skipped=h.poll();
 pause.resolve('synthetic');await pending;await skipped;await tick();assert.equal(h.rosterCalls(),before,'retired token must never dispatch /users');assert.equal(h.slotRef.current,null);
 await old.props.onPress();assert.equal(h.mutations.length,0);h.readToken(()=> 'synthetic');await h.poll();assert.equal(h.rosterCalls(),before+1);
});
test('already fast roster preserves each 5s tick and disabled parent cannot dispatch',async()=>{
 const fast=mount();await initialize(fast);for(let i=0;i<11;i++)await fast.poll();assert.equal(fast.rosterCalls(),12);
 const denied=mount({enabled:false});denied.render();await tick();await denied.poll();assert.equal(denied.rosterCalls(),0);
});
test('retired physically admitted roster error never publishes into replacement, fresh success recovers',async()=>{
 const h=mount({realTransport:true});let tree=await initialize(h);h.grantChecks.at(-1).resolve({uids:[a.uid]});await tick();tree=h.render();
 const old=fixedSlots(h,tree,2)[0],pending=deferred();h.roster(()=>pending.promise);const before=h.rosterCalls();const previous=h.poll();await tick();assert.equal(h.rosterCalls(),before+1);
 h.switchScope();h.render();const skipped=h.poll();await tick();assert.equal(h.rosterCalls(),before+1);await skipped;
 pending.reject(Error('retired physical error'));await previous;tree=h.render();assert.doesNotMatch(h.label(tree),/Lista kont niepotwierdzona\. Ponowię odczyt/);await old.props.onPress();assert.equal(h.mutations.length,0);
 h.roster(()=>({users:[admin,b]}));await h.poll();tree=h.render();await tick();assert.doesNotMatch(h.label(tree),/Employee A/);assert.equal(h.rosterCalls(),before+2);
 h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();assert.equal(fixedSlots(h,tree,1)[0].props.disabled,false);
});
test('retiring admin admission while roster promise held disables captured grant and ignores old result',async()=>{
 const h=mount();let tree=await initialize(h);h.grantChecks.at(-1).resolve({uids:[a.uid]});await tick();tree=h.render();
 const old=fixedSlots(h,tree,2)[0],pending=deferred();h.roster(()=>pending.promise);const before=h.rosterCalls();const previous=h.poll();assert.equal(h.rosterCalls(),before+1);
 h.disableScope();h.render();const skipped=h.poll();assert.equal(h.rosterCalls(),before+1);await skipped;await old.props.onPress();assert.equal(h.mutations.length,0);
 pending.resolve({users:[admin,b]});await previous;tree=h.render();await tick();assert.match(h.label(tree),/Employee A/,'retired response must not overwrite previously retained rows');
 fixedSlots(h,tree,2).forEach(x=>assert.equal(x.props.disabled,true));await h.poll();assert.equal(h.rosterCalls(),before+1);
});
test('actual parent admin roster scope separate from Teraz and retires on A→B→A, logout generation and mismatched role',()=>{
 const app=readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 const start=app.indexOf('  const [tab,setTabState]'),endAt=app.indexOf('  const adminRosterSlotRef=useRef(null);',start);
 assert.ok(start>=0&&endAt>start,'distinct mounted roster slot');const end=endAt+'  const adminRosterSlotRef=useRef(null);'.length;
 const tab=new Function('useState','useRef',app.slice(start,end)+';return {setTab,tabScopeRef,fleetSlotRef,adminRosterSlotRef};')(v=>[v,()=>{}],current=>({current}));
 assert.notEqual(tab.adminRosterSlotRef,tab.fleetSlotRef);tab.setTab('ustawienia');
 const a=app.indexOf('  const adminRosterTabScope='),b=app.indexOf('\n',app.indexOf('  const adminRosterScopeKey=',a));assert.ok(a>=0&&b>a);
 let generation=0,active=true;
 const scope={tabScopeRef:tab.tabScopeRef,globalReadGeneration:()=>generation,globalReadCurrent:()=>active,personalAccess:true,cloudUser:{uid:'fixture',role:'admin'},cloudRole:'admin',tab:'ustawienia',rangeLogoutPending:false,rangeLogoutPendingRef:{current:false},globalReadEpoch:0,tabEpoch:0,guestMode:false};
 const make=()=>new Function(...Object.keys(scope),app.slice(a,b)+';return {adminRosterCurrent,adminRosterEnabled};')(...Object.values(scope));
 let admitted=make();assert.equal(admitted.adminRosterCurrent(),true);tab.setTab('teraz');tab.setTab('ustawienia');assert.equal(admitted.adminRosterCurrent(),false);
 admitted=make();generation++;assert.equal(admitted.adminRosterCurrent(),false);admitted=make();active=false;assert.equal(admitted.adminRosterCurrent(),false);
 active=true;scope.cloudUser.role='employee';assert.equal(make().adminRosterEnabled,false);scope.cloudUser.role='admin';scope.personalAccess=false;assert.equal(make().adminRosterEnabled,false);
 assert.match(app,/<AdminUsersPanel cloudUser=\{cloudUser\} rosterEnabled=\{adminRosterEnabled\} rosterCurrent=\{adminRosterCurrent\} rosterScopeKey=\{adminRosterScopeKey\} rosterSlotRef=\{adminRosterSlotRef\}\/>/);
});
test('unverified pending or failed roster never claims there are no accounts; verified empty is explicit',async()=>{
 const h=mount(),first=deferred();h.roster(()=>first.promise);let tree=h.render();await tick();tree=h.render();
 assert.match(h.label(tree),/Sprawdzam listę kont/);assert.doesNotMatch(h.label(tree),/Brak zarejestrowanych użytkowników/);
 first.reject(Error('fixture roster network'));await tick();tree=h.render();
 assert.match(h.label(tree),/Lista kont niepotwierdzona/);assert.doesNotMatch(h.label(tree),/Brak zarejestrowanych użytkowników/);
 h.roster(()=>({users:[]}));await h.poll();tree=h.render();await tick();
 assert.match(h.label(tree),/Brak zarejestrowanych użytkowników/);
 h.switchScope();tree=h.render();assert.doesNotMatch(h.label(tree),/Brak zarejestrowanych użytkowników/);
});
test('pre-render parent lease retirement disables captured grant before cleanup; current verified grant still works',async()=>{
 const h=mount({realTransport:true});let tree=await initialize(h);h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 const old=fixedSlots(h,tree,2)[0];assert.equal(old.props.disabled,false);
 h.switchScope();await old.props.onPress();assert.equal(h.mutations.length,0,'captured grant cannot use an already retired parent lease before React cleanup');
 h.render();await tick();tree=h.render();await tick();h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 const current=fixedSlots(h,tree,2)[0];assert.equal(current.props.disabled,false);
 await current.props.onPress();assert.equal(h.mutations.length,1);
});
test('parent lease retirement during grant token await rejects final API admission before React render',async()=>{
 const h=mount({realTransport:true});let tree=await initialize(h);h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 const old=fixedSlots(h,tree,2)[0],pause=deferred();let count=0;
 h.readToken(()=>++count===2?pause.promise:'synthetic');const pending=old.props.onPress();await tick();assert.equal(count,2);
 h.switchScope();pause.resolve('synthetic');await pending;assert.equal(h.mutations.length,0);
});

for(const phase of [1,3,6])test('retired grant read token phase '+phase+' never dispatches stale /me or /owner-read/grants',async()=>{
 const h=mount({realTransport:true});h.render();await tick();
 let count=0;const pause=deferred();h.readToken(()=>++count===phase?pause.promise:'synthetic');
 h.render();await tick();assert.equal(count,phase);
 const before=h.paths.slice();h.switchScope();pause.resolve('synthetic');await tick();
 assert.deepEqual(h.paths.slice(before.length),[],'retired grant read must not dispatch before React cleanup');
 h.readToken(()=> 'synthetic');h.render();await tick();let tree=h.render();await tick();
 assert.ok(h.paths.includes('/owner-read/grants'),'fresh current scope still reads grants');
 h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 const current=fixedSlots(h,tree,2)[0];assert.equal(current.props.disabled,false);
 await current.props.onPress();assert.equal(h.mutations.length,1,'fresh verified grant remains actionable once');
});
test('grant read final token admission is retired by background visibility, fresh visible roster resumes',async()=>{
 for(const platform of ['android','web']){
  const h=mount({realTransport:true,platform});h.render();await tick();
  const pause=deferred();let count=0;h.readToken(()=>++count===6?pause.promise:'synthetic');
  h.render();await tick();assert.equal(count,6);
  const before=h.paths.slice();h.foreground('background');pause.resolve('synthetic');await tick();
  assert.deepEqual(h.paths.slice(before.length),[],'background must not dispatch old grant read');
  h.readToken(()=> 'synthetic');h.foreground('active');await tick();let tree=h.render();await tick();
  h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
  assert.equal(fixedSlots(h,tree,2)[0].props.disabled,false);
 }
});
test('malformed roster rows are never verified or actionable; last verified rows, legacy optional fields and empty recovery',async()=>{
 const h=mount();h.roster(()=>({users:[null]}));h.render();await tick();let tree=h.render();
 assert.match(h.label(tree),/Lista kont niepotwierdzona/);assert.doesNotMatch(h.label(tree),/Brak zarejestrowanych użytkowników/);
 assert.equal(h.grantChecks.length,0);assert.equal(h.controls(tree).length,0);
 h.roster(()=>({users:[admin,{uid:a.uid,role:'employee',displayName:'Employee A'}]}));await h.poll();tree=h.render();await tick();
 h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 const old=fixedSlots(h,tree,1)[0];assert.equal(old.props.disabled,false);
 const validGrantChecks=h.grantChecks.length;
 for(const malformed of [
  [{role:'employee',disabled:false,displayName:'Missing UID'}],
  [{uid:' ',role:'employee'}],
  [{uid:' untrimmed ',role:'employee'}],
  [{uid:'fixture',role:'owner'}],
  [{uid:'fixture',role:'employee',disabled:'false'}],
  [a,{...a}],
  [null], [[]]
 ]){
  h.roster(()=>({users:malformed}));await h.poll();tree=h.render();await tick();
  assert.match(h.label(tree),/Lista kont niepotwierdzona/);assert.match(h.label(tree),/Employee A/);
  assert.doesNotMatch(h.label(tree),/Missing UID|Brak zarejestrowanych użytkowników/);
  fixedSlots(h,tree,1).forEach(x=>assert.equal(x.props.disabled,true));
  assert.equal(h.grantChecks.length,validGrantChecks);await old.props.onPress();assert.equal(h.mutations.length,0);
 }
 h.roster(()=>({users:[]}));await h.poll();tree=h.render();await tick();
 assert.match(h.label(tree),/Brak zarejestrowanych użytkowników/);assert.equal(h.controls(tree).length,0);
 h.grantChecks.at(-1).resolve({uids:[]});await tick();
 h.roster(()=>({users:[admin,b]}));await h.poll();tree=h.render();await tick();h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 assert.equal(fixedSlots(h,tree,1)[0].props.disabled,false);
});

for(const field of ['displayName','email','personKey'])test('malformed optional roster '+field+' cannot verify or expose an invalid React child',async()=>{
 const h=mount();h.roster(()=>({users:[admin,{uid:a.uid,role:'employee',displayName:'Employee A',email:null,personKey:''}]}));h.render();await tick();let tree=h.render();await tick();
 h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
 const earlier=fixedSlots(h,tree,1)[0];assert.equal(earlier.props.disabled,false);const before=h.grantChecks.length;
 for(const invalid of [{bad:'value'},42,['invalid'],false]){
  h.roster(()=>({users:[admin,{...a,[field]:invalid}]}));await h.poll();tree=h.render();await tick();
  assert.match(h.label(tree),/Lista kont niepotwierdzona/);assert.match(h.label(tree),/Employee A/);
  assert.equal(h.grantChecks.length,before);assert.equal(fixedSlots(h,tree,1)[0].props.disabled,true);
  await earlier.props.onPress();assert.equal(h.mutations.length,0);
 }
 for(const value of [null,undefined,'','valid-fixture']){
  const row={...a};if(value===undefined)delete row[field];else row[field]=value;
  h.roster(()=>({users:[admin,row]}));await h.poll();tree=h.render();await tick();
  h.grantChecks.at(-1).resolve({uids:[]});await tick();tree=h.render();
  assert.doesNotMatch(h.label(tree),/Lista kont niepotwierdzona/);assert.equal(fixedSlots(h,tree,1)[0].props.disabled,false);
 }
});
