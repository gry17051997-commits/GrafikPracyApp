import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mountRouteCommandHttp} from './tripSuppressionCommandHttp.js';
const actor='10000000-0000-0000-0000-000000000001',vehicle='20000000-0000-0000-0000-000000000002',command='30000000-0000-0000-0000-000000000003';
const proofRevision='a'.repeat(64),token='synthetic-token';
function harness({ready=async()=>true,override={},omit}={}){
 const mounted=new Map(),calls=[],stages=[];
 const app=Object.fromEntries(['get','post'].map(m=>[m,(path,...f)=>mounted.set(m+path.split('/route-commands')[1],f)]));
 const ops=Object.fromEntries(['capability','gate','management','preview','reserve','execute','cancel','status','pending','orphan'].map(k=>[k,async(s,v)=>{
  calls.push([k,s,v]);return {status:200,body:k==='capability'?{vehicleId:vehicle,range:v.range,contract:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:true,gateRevision:'2'}:k==='gate'?{pending:true,revision:'2'}:k==='management'?{vehicleId:vehicle,range:v.range,items:[],reviewRequired:false,unselectableCount:0}:k==='pending'?{pending:true,command:null}:k==='orphan'?{pending:false,revision:'2',cancelled:true}:{command:{id:command,kind:'hide',state:'pending',vehicleId:vehicle,tripId:'trip-20',range:'recent'}}};
 }]));
 const config={auth:(req,res,next)=>{stages.push('auth');return req.authenticated===false?res.status(401).json({error:'AUTH_INVALID'}):next();},
 admin:(req,res,next)=>{stages.push('admin');return req.user.role==='admin'?next():res.status(403).json({error:'ADMIN_REQUIRED'});},
 rate:(req,res,next)=>{stages.push('rate');return req.rateDenied?res.status(429).json({error:'RATE_LIMITED'}):next();},
 slot:handler=>(req,res)=>{stages.push('slot');return req.slotDenied?res.status(429).json({error:'RATE_LIMITED'}):handler(req,res);},ready,ops:{...ops,...override}};
 if(omit)delete config[omit];
 mountRouteCommandHttp(app,config);
 return {calls,stages,async run(method,path,options={}){
  const query=options.query??{},body=options.body,params={vehicleId:vehicle,...(path.includes(':commandId')?{commandId:command}:{}),...options.params};
  const req={query,body,params,headers:{authorization:'Bearer '+token},user:{id:actor,role:'admin',disabled:false},is:()=>true,...options};
  const result={status:200,headers:{}};
  const res={set(k,v){result.headers[k]=v;return this;},status(s){result.status=s;return this;},json(v){result.body=v;return this;}};
  const stack=mounted.get(method+path);assert.ok(stack);let i=0;
  const next=()=>stack[i++]?.(req,res,next);await next();return result;
 }};
}
test('missing mandatory readiness/auth/rate/slot collaborator prevents mount',()=>{
 for(const omit of ['auth','admin','rate','slot','ready','ops'])assert.throws(()=>harness({omit}),/NOT_READY/);
});
test('auth, role, rate, slot, readiness fail before operation; no-store',async()=>{
 for(const [options,status] of [[{authenticated:false},401],[{user:{role:'employee'}},403],[{rateDenied:true},429],[{slotDenied:true},429],[{user:{id:actor,role:'admin',disabled:true}},403],[{headers:{}},401]]){
  const h=harness(),r=await h.run('get','/pending',options);assert.equal(r.status,status);assert.equal(h.calls.length,0);assert.match(r.headers['Cache-Control'],/no-store/);
 }
 for(const ready of [async()=>false,async()=>undefined,async()=>{throw Error('private db info');}]){
  const h=harness({ready}),r=await h.run('get','/pending');assert.deepEqual(r.body,{error:'ROUTE_COMMAND_UNAVAILABLE'});assert.equal(r.status,503);assert.equal(h.calls.length,0);
 }
});
test('strict route scopes, whitelisted JSON and exact confirmations; no command or actor injection',async()=>{
 const base={confirmation:'RESERVE_ONE_ROUTE_COMMAND',kind:'hide',tripId:'trip-20',range:'recent',proofRevision};
 for(const body of [{...base,actorId:actor},{...base,commandId:command},{...base,selectionRevision:proofRevision},{...base,tokenHash:proofRevision},{...base,confirmation:'yes'},{...base,range:'all'},{...base,tripId:'trip-9999999999999999999'},{...base,proofRevision:[proofRevision]},{kind:'restore',confirmation:base.confirmation,suppressionId:command,expectedRevision:'1',tripId:'trip-20'}]){
  const h=harness(),r=await h.run('post','/:commandId/reserve',{body});assert.equal(r.status,400);assert.equal(h.calls.length,0);
 }
 for(const options of [{query:{actorId:actor}},{params:{vehicleId:'invalid'}},{params:{commandId:'malformed'}}]){
  const h=harness(),r=await h.run('get','/:commandId',options);assert.equal(r.status,400);assert.equal(h.calls.length,0);
 }
 const h=harness(),r=await h.run('post','/:commandId/reserve',{body:base});
 assert.equal(r.status,200);assert.deepEqual(h.stages,['auth','admin','rate','slot']);assert.deepEqual(h.calls,[['reserve',{actorId:actor,vehicleId:vehicle,commandId:command,tokenHash:createHash('sha256').update(token).digest('hex'),confirmation:base.confirmation},{kind:base.kind,tripId:base.tripId,range:base.range,proofRevision}]]);
 assert.doesNotMatch(JSON.stringify(r.body),/synthetic-token|tokenHash|selectionRevision/);
});
test('own status, neutral foreign pending, orphan CAS; exact operation only',async()=>{
 const h=harness();
 assert.deepEqual((await h.run('get','/pending')).body,{pending:true,command:null});
 assert.deepEqual((await h.run('get','/gate')).body,{pending:true,revision:'2'});
 assert.equal((await h.run('get','/:commandId')).body.command.id,command);
 for(const action of ['execute','cancel']){
  const path='/:commandId/'+action,confirmation=action==='execute'?'EXECUTE_ONE_ROUTE_COMMAND':'CANCEL_ONE_ROUTE_COMMAND';
  const n=h.calls.length;assert.equal((await h.run('post',path,{body:{confirmation,other:'x'}})).status,400);assert.equal(h.calls.length,n);
  assert.equal((await h.run('post',path,{body:{confirmation}})).status,200);assert.equal(h.calls.at(-1)[0],action);assert.equal(h.calls.at(-1)[1].commandId,command);
 }
 const orphan={confirmation:'CANCEL_ORPHAN_ROUTE_COMMAND',expectedRevision:'1'};
 assert.equal((await h.run('post','/orphan/cancel',{body:{...orphan,commandId:command}})).status,400);
 assert.deepEqual((await h.run('post','/orphan/cancel',{body:orphan})).body,{pending:false,revision:'2',cancelled:true});
 assert.equal(Object.hasOwn(h.calls.at(-1)[1],'commandId'),false);
});
test('unexpected/private response, exception and mismatched scope fail closed',async()=>{
 for(const pending of [async()=>{throw Error('private token');},async()=>({status:200,body:{pending:true,command:null,actorId:actor}}),async()=>({status:200,body:{pending:true,command:{id:command,state:'pending',kind:'hide',vehicleId:actor,tripId:'trip-20',range:'recent'}}})]){
  const r=await harness({override:{pending}}).run('get','/pending');assert.equal(r.status,503);assert.deepEqual(r.body,{error:'ROUTE_COMMAND_UNAVAILABLE'});
 }
});

test('opaque management and restore accept only literal redacted DTO; raw/mixed response fails closed',async()=>{
 const expiry=1800000000000,handle='v1.'+expiry+'.'+'b'.repeat(64),summary={startedAt:'2026-01-01T10:00:00.000Z',endedAt:'2026-01-01T11:00:00.000Z',startWarehouse:'PNT A',endWarehouse:null,distanceMeters:1200},item={tripId:'trip-20',handle,expiresAt:new Date(expiry).toISOString(),summary};
 const managementBody={vehicleId:vehicle,range:'recent',items:[item],reviewRequired:false,unselectableCount:0};
 const request={kind:'restore',range:'recent',tripId:'trip-20',handle,confirmation:'RESERVE_ONE_ROUTE_COMMAND'};
 const pending={id:command,kind:'restore',state:'pending',vehicleId:vehicle,tripId:'trip-20',range:'recent',expectedRevision:'1'};
 const committed={...pending,state:'committed',outcome:{ok:true,vehicleId:vehicle,tripId:'trip-20',revision:'2',restored:true}};
 const h=harness({override:{management:async()=>({status:200,body:managementBody}),reserve:async()=>({status:200,body:{command:pending}}),execute:async()=>({status:200,body:{command:committed}})}});
 assert.deepEqual((await h.run('get','/management',{query:{range:'recent'}})).body,managementBody);
 assert.deepEqual((await h.run('post','/:commandId/reserve',{body:request})).body,{command:pending});
 assert.deepEqual((await h.run('post','/:commandId/execute',{body:{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'}})).body,{command:committed});
 for(const body of [{...request,summary},{...request,suppressionId:actor},{...request,handle:'not-a-handle'},{kind:'restore',suppressionId:actor,expectedRevision:'1',confirmation:request.confirmation}]){
  const before=h.calls.length;assert.equal((await h.run('post','/:commandId/reserve',{body})).status,400);assert.equal(h.calls.length,before);
 }
 const unavailable={...managementBody,items:[],reviewRequired:true,unselectableCount:2};
 assert.deepEqual((await harness({override:{management:async()=>({status:200,body:unavailable})}}).run('get','/management',{query:{range:'recent'}})).body,unavailable);
 for(const body of [
   {...managementBody,vehicleId:actor},{...managementBody,range:'older'},{...managementBody,unselectableCount:17},
   {...managementBody,unselectableCount:1,reviewRequired:false},{...managementBody,items:[{...item,id:actor}]},
   {...managementBody,items:[{...item,expiresAt:'2030-01-01T00:00:00.000Z'}]},{...managementBody,items:[item,item]},
   {...managementBody,items:[{...item,handle:actor}]},{...managementBody,items:[{...item,summary:{...summary,driverKey:'P'}}]},
   {...managementBody,items:[{...item,summary:{...summary,startWarehouse:' control '}}]},
   {...managementBody,items:[{...item,summary:{...summary,distanceMeters:1.5}}]},
   {...managementBody,items:[{...item,summary:{...summary,endedAt:'2020-01-01T00:00:00.000Z'}}]},
   {...managementBody,items:[item,{...item,tripId:'trip-21',handle:'v1.'+expiry+'.'+'c'.repeat(64)}]}
 ]){
  assert.deepEqual((await harness({override:{management:async()=>({status:200,body})}}).run('get','/management',{query:{range:'recent'}})).body,{error:'ROUTE_COMMAND_UNAVAILABLE'});
 }
 for(const c of [{...pending,suppressionId:actor},{...pending,requestDigest:proofRevision},{...committed,outcome:{...committed.outcome,id:actor}},
   {...pending,state:'cancelled',outcome:{error:'ROUTE_PRIVATE_SECRET'}},{...pending,state:'rejected',outcome:{error:'ROUTE_COMMAND_CANCELLED'}}]){
  const r=await harness({override:{status:async()=>({status:200,body:{command:c}})}}).run('get','/:commandId');
  assert.equal(r.status,503);assert.deepEqual(r.body,{error:'ROUTE_COMMAND_UNAVAILABLE'});
 }
 for(const body of [{error:'ROUTE_PRIVATE_SECRET'},{error:'ROUTE_RESTORE_HANDLE_STALE',suppressionId:actor}]){
  const r=await harness({override:{reserve:async()=>({status:409,body})}}).run('post','/:commandId/reserve',{body:request});
  assert.equal(r.status,503);assert.deepEqual(r.body,{error:'ROUTE_COMMAND_UNAVAILABLE'});
 }
});

test('scoped capability validates exact range, mode, admin gates and neutral DTO',async()=>{
 const expected={vehicleId:vehicle,range:'older',contract:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:true,gateRevision:'2'};
 const h=harness(),good=await h.run('get','/capability',{query:{range:'older'}});
 assert.equal(good.status,200);assert.deepEqual(good.body,expected);assert.match(good.headers['Cache-Control'],/no-store/);
 assert.deepEqual(h.stages,['auth','admin','rate','slot']);
 for(const query of [{},{range:'all'},{range:['recent','older']},{range:'older',actorId:actor}]){
  const n=h.calls.length;assert.equal((await h.run('get','/capability',{query})).status,400);assert.equal(h.calls.length,n);
 }
 for(const [options,status] of [[{authenticated:false},401],[{user:{role:'employee'}},403],[{rateDenied:true},429],[{slotDenied:true},429]]){
  const q=harness(),r=await q.run('get','/capability',{query:{range:'older'},...options});
  assert.equal(r.status,status);assert.equal(q.calls.length,0);assert.match(r.headers['Cache-Control'],/no-store/);
 }
 for(const body of [{...expected,vehicleId:actor},{...expected,range:'recent'},{...expected,contract:'unknown'},{...expected,mode:'drain'},{...expected,canRecover:false},{...expected,gateRevision:'-1'},{...expected,commandId:command}]){
  const q=harness({override:{capability:async()=>({status:200,body})}});
  const r=await q.run('get','/capability',{query:{range:'older'}});
  assert.equal(r.status,503);assert.deepEqual(r.body,{error:'ROUTE_COMMAND_UNAVAILABLE'});assert.equal(r.headers['Retry-After'],'2');
 }
 const drain={...expected,mode:'drain',canMutate:false};
 const q=harness({override:{capability:async()=>({status:200,body:drain})}});
 assert.deepEqual((await q.run('get','/capability',{query:{range:'older'}})).body,drain);
});
