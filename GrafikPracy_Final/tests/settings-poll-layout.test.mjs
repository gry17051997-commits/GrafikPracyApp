import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import * as actualOwner from '../ownerRead.mjs';
import * as actualProjection from '../routeProjectionContract.mjs';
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
function mount({realTransport=false,fontScale=1,width=360}={}){
  const hooks=[],effects=[],grantChecks=[],polls=[],mutations=[],rowsHistory=[];
  let cursor=0,users=[admin,a,b],failRoster=false,rosterImpl=null,token='synthetic',readTokenImpl=null,mutationImpl=null;
  const react={
    Fragment:Symbol('Fragment'),useState(value){const i=cursor++;if(!(i in hooks))hooks[i]=value;return [hooks[i],v=>{hooks[i]=typeof v==='function'?v(hooks[i]):v;}]},
    useRef(value){const i=cursor++;return hooks[i]??={current:value};},
    useEffect(fn,deps){const i=cursor++,old=hooks[i];if(!old||old.deps.length!==deps.length||deps.some((v,j)=>!Object.is(v,old.deps[j]))){hooks[i]={deps};effects.push(()=>{old?.cleanup?.();hooks[i].cleanup=fn();});}},
    createElement(type,props,...children){return {type,props:props||{},children};}
  };
  const native={useWindowDimensions:()=>({width,fontScale}),Alert:{alert(){}},...Object.fromEntries(['Modal','ScrollView','Text','TextInput','TouchableOpacity','View'].map(x=>[x,x]))};
  const mockApi=async(path,options={})=>{
    if(path==='/users'){if(rosterImpl)return rosterImpl();if(failRoster)throw Error('NETWORK');return {users:users.map(row=>({...row}))};}
    if(path==='/me')return {user:admin};
    if(path==='/owner-read/grants'){const pending=deferred();grantChecks.push(pending);return pending.promise;}
    if(path.startsWith('/owner-read/grants/')){mutations.push([path,options.method]);return mutationImpl?mutationImpl():{ok:true};}
    throw Error('unexpected path');
  };
  const storage={getItem:async()=>readTokenImpl?readTokenImpl():token};
  const actualApi={};
  new Function('exports','require','process','fetch',apiCode)(actualApi,name=>name==='@react-native-async-storage/async-storage'?storage:name==='./routeProjectionContract.mjs'?actualProjection:undefined,{env:{EXPO_PUBLIC_API_URL:'https://fixture.invalid'}},async(url,options)=>{
    const path=new URL(url).pathname.replace(/^\/api/,'');
    const data=await mockApi(path,options);return {ok:true,json:async()=>data};
  });
  const api=realTransport?actualApi.api:mockApi;
  const owner={};new Function('exports','require',ownerCode)(owner,name=>({react,'react-native':native,
    '@react-native-async-storage/async-storage':storage,'./apiClient':{api,API_TOKEN_KEY:'fixture'},'./ownerRead.mjs':actualOwner})[name]);
  const out={};new Function('exports','require','setInterval','clearInterval',panelCode)(out,name=>({react,'react-native':native,
    './OwnerRead':{useOwnerGrants:(...args)=>{rowsHistory.push(args[1]);return owner.useOwnerGrants(...args);}},'./apiClient':{api},
    './AdminFleetPanel':'Fleet','./AdminUserService':{}})[name],fn=>{polls.push(fn);return polls.length;},()=>{});
  const render=()=>{cursor=0;const tree=out.default({cloudUser:admin});effects.splice(0).forEach(fn=>fn());return tree;};
  const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x&&typeof x==='object'?(x.type==='Modal'&&!x.props.visible?[]:[x,...flatten(x.children)]):[];
  const label=x=>Array.isArray(x)?x.map(label).join(''):x&&typeof x==='object'?label(x.children):x==null||typeof x==='boolean'?'':String(x);
  const controls=tree=>flatten(tree).filter(x=>x.type==='TouchableOpacity'&&/podgląd|Sprawdzam dostęp|Nie potwierdzono listy kont|Sprawdź dostęp ponownie|Sprawdzam…/.test(label(x)));
  return {render,controls,label,flatten,rowsHistory,grantChecks,mutations,poll:()=>polls[0](),users:value=>users=value,fail:value=>failRoster=value,roster:fn=>rosterImpl=fn,token:value=>token=value,readToken:fn=>readTokenImpl=fn,mutation:fn=>mutationImpl=fn};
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
test('new authoritative roster removes row; older in-flight response and its stale grant cannot restore it',async()=>{
  const h=mount();let tree=await initialize(h);h.grantChecks.at(-1).resolve({uids:[a.uid]});await tick();tree=h.render();
  const old=fixedSlots(h,tree,2)[0];
  const slow=deferred(),fast=deferred();let count=0;h.roster(()=>++count===1?slow.promise:fast.promise);
  const previous=h.poll(),latest=h.poll();fast.resolve({users:[admin,b]});await latest;tree=h.render();await tick();
  assert.doesNotMatch(h.label(tree),/Employee A/);fixedSlots(h,tree,1);
  slow.resolve({users:[admin,a,b]});await previous;tree=h.render();
  assert.doesNotMatch(h.label(tree),/Employee A/);await old.props.onPress();assert.equal(h.mutations.length,0);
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
 new Function('exports','require','process','fetch',apiCode)(actual,name=>name==='./routeProjectionContract.mjs'?actualProjection:{getItem:()=>token.promise},{env:{EXPO_PUBLIC_API_URL:'https://fixture.invalid'}},async(url,options)=>{calls.push(options.method);return {ok:true,json:async()=>({ok:true})};});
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
