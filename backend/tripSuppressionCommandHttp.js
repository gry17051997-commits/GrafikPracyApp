import {createHash} from 'node:crypto';
import {validRestoreSummary,restoreSummaryIdentity,compareRestoreItems} from './tripRestoreSummary.js';

// Internal test mount only. Production server/bootstrap is deliberately not
// connected here: reviewed migration and catalog readiness are mandatory.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex=/^[0-9a-f]{64}$/;
const trip=/^trip-[1-9][0-9]{0,18}$/;
const decimal=/^(0|[1-9][0-9]{0,19})$/;
const exact=(v,keys)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const isUuid=v=>typeof v==='string'&&uuid.test(v);
const isTrip=v=>typeof v==='string'&&trip.test(v)&&BigInt(v.slice(5))<=9223372036854775807n;
const isRange=v=>['recent','older'].includes(v);
const isHex=v=>typeof v==='string'&&hex.test(v);
const isDecimal=v=>typeof v==='string'&&decimal.test(v);
const isTime=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const handlePattern=/^v1\.([0-9]{13})\.[0-9a-f]{64}$/;
const isHandle=v=>typeof v==='string'&&handlePattern.test(v);
const validExpiry=(handle,expiry)=>isHandle(handle)&&typeof expiry==='string'&&
  expiry===new Date(Number(handle.match(handlePattern)[1])).toISOString();
const terminalErrors=new Set(['ROUTE_COMMAND_CANCELLED','ROUTE_SELECTION_STALE','ROUTE_SUPPRESSION_NOT_FOUND',
 'ROUTE_REVISION_CONFLICT','ROUTE_ALREADY_SUPPRESSED','ROUTE_SUPPRESSION_LIMIT']);
const errors={
 400:new Set(['ROUTE_COMMAND_CONTEXT_INVALID','ROUTE_RESTORE_CONTEXT_INVALID','ROUTE_PREVIEW_CONTEXT_INVALID','ROUTE_CONFIRMATION_INVALID']),
 403:new Set(['ADMIN_REQUIRED']),
 404:new Set(['ROUTE_COMMAND_NOT_FOUND','ROUTE_SUPPRESSION_NOT_FOUND','TRIP_NOT_FOUND','VEHICLE_NOT_FOUND']),
 409:new Set(['ROUTE_ALREADY_SUPPRESSED','ROUTE_BOUNDARY_UNVERIFIED','ROUTE_COMMAND_CONFLICT','ROUTE_COMMAND_GATE_STALE',
  'ROUTE_COMMAND_PENDING','ROUTE_COMMAND_PROOF_UNVERIFIED','ROUTE_COMMAND_WRITE_CONFLICT','ROUTE_GEOFENCE_UNVERIFIED',
  'ROUTE_IDEMPOTENCY_CONFLICT','ROUTE_MEMBERSHIP_UNAVAILABLE','ROUTE_NOT_CONFIRMED_COMPLETE','ROUTE_ORPHAN_NOT_CONFIRMED',
  'ROUTE_PROOF_SOURCE_LIMIT','ROUTE_RESTORE_HANDLE_STALE','ROUTE_REVISION_CONFLICT','ROUTE_SELECTION_STALE',
  'ROUTE_SOURCE_UNVERIFIED','ROUTE_SUPPRESSION_LIMIT','ROUTE_WINDOW_MISMATCH','ROUTE_WRITE_CONFLICT']),
 410:new Set(['TRIP_NOT_FOUND']),429:new Set(['RATE_LIMITED']),
 503:new Set(['ROUTE_COMMAND_UNAVAILABLE','ROUTE_RESTORE_UNAVAILABLE','ROUTE_WINDOW_UNVERIFIED'])
};
const selection=v=>exact(v,['tripId','range'])&&isTrip(v.tripId)&&isRange(v.range);
const operations=['capability','gate','management','preview','reserve','execute','cancel','pending','status','orphan'];
const fail=(res,status,error)=>{if(status===503)res.set('Retry-After','2');return res.status(status).json({error});};
const noStore=(req,res,next)=>{res.set('Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate');res.set('Pragma','no-cache');res.set('Expires','0');next();};

export function mountRouteCommandHttp(app,{auth,admin,rate,slot,ready,ops}={}){
 if(!app||[auth,admin,rate,slot,ready,...operations.map(k=>ops?.[k])].some(f=>typeof f!=='function'))
   throw Error('ROUTE_COMMAND_HTTP_NOT_READY');
 const base='/api/gps/:vehicleId/route-commands';
 const add=(method,path,operation,check,invoke)=>app[method](base+path,noStore,auth,admin,rate,slot(async(req,res)=>{
  const raw=req.headers?.authorization;
  const token=typeof raw==='string'&&raw.startsWith('Bearer ')?raw.slice(7).trim():'';
  if(!token||!isUuid(req.user?.id))return fail(res,401,'AUTH_REQUIRED');
  if(req.user.role!=='admin'||req.user.disabled!==false)return fail(res,403,'ADMIN_REQUIRED');
  const vehicleId=req.params?.vehicleId,commandId=req.params?.commandId;
  if(!isUuid(vehicleId)||commandId!==undefined&&!isUuid(commandId))return fail(res,400,'ROUTE_COMMAND_CONTEXT_INVALID');
  const input=method==='get'?req.query:req.body;
  if(method==='post'&&(!req.is('application/json')||!exact(req.query,[]))||method==='get'&&req.body!==undefined&&!exact(req.body,[])||!check(input))
     return fail(res,400,'ROUTE_COMMAND_CONTEXT_INVALID');
  const scope={actorId:req.user.id,vehicleId,tokenHash:createHash('sha256').update(token).digest('hex'),...(commandId===undefined?{}:{commandId})};
  try{
    if(await ready()!==true)return fail(res,503,'ROUTE_COMMAND_UNAVAILABLE');
    const result=await invoke(ops[operation],scope,input);
    if(!result||!Number.isInteger(result.status)||!result.body||typeof result.body!=='object')throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
    // Known internal adapter outputs are already ownership-checked; only
    // whitelisted DTO fields pass the HTTP boundary (never internal proof,
    // foreign command, token hash or raw point membership).
    if(result.status!==200){
     if(!errors[result.status]?.has(result.body.error)||
        !(exact(result.body,['error'])||['preview','reserve'].includes(operation)&&exact(result.body,['error','mutationEnabled'])&&result.body.mutationEnabled===false))
        throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
     return fail(res,result.status,result.body.error);
    }
    const b=result.body;
    if(operation==='capability'){
      if(!exact(b,['vehicleId','range','contract','mode','canMutate','canRecover','pending','gateRevision'])||
        b.vehicleId!==vehicleId||b.range!==input.range||b.contract!=='opaque-v1'||!['active','drain'].includes(b.mode)||
        b.canMutate!==(b.mode==='active')||b.canRecover!==true||typeof b.pending!=='boolean'||!isDecimal(b.gateRevision))
        throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
    }else if(operation==='gate'){
      if(!exact(b,['pending','revision'])||typeof b.pending!=='boolean'||!isDecimal(b.revision))throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
    }else if(operation==='management'){
      if(!exact(b,['vehicleId','range','items','reviewRequired','unselectableCount'])||b.vehicleId!==vehicleId||b.range!==input.range||
        typeof b.reviewRequired!=='boolean'||!Number.isSafeInteger(b.unselectableCount)||b.unselectableCount<0||b.unselectableCount>16||
        b.unselectableCount>0&&!b.reviewRequired||!Array.isArray(b.items)||b.items.length+b.unselectableCount>16||
        b.items.some(i=>!exact(i,['tripId','handle','expiresAt','summary'])||!isTrip(i.tripId)||!validExpiry(i.handle,i.expiresAt)||!validRestoreSummary(i.summary))||
        new Set(b.items.map(i=>i.tripId)).size!==b.items.length||new Set(b.items.map(i=>i.handle)).size!==b.items.length||
        new Set(b.items.map(i=>restoreSummaryIdentity(i.summary))).size!==b.items.length||
        b.items.some((i,index)=>index>0&&compareRestoreItems(b.items[index-1],i)>0))
        throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
    }else if(operation==='preview'){
      if(!exact(b,['ok','eligibility','mutationEnabled','vehicleId','tripId','range','startedAt','endedAt','pointCount','activityStatus','snapshotAt','proofRevision','expiresAt'])||
         b.vehicleId!==vehicleId||b.tripId!==input.tripId||b.range!==input.range||b.ok!==true||b.eligibility!=='CONFIRMABLE'||b.mutationEnabled!==true||!isHex(b.proofRevision)||!isTime(b.startedAt)||!isTime(b.endedAt)||!isTime(b.snapshotAt)||!isTime(b.expiresAt)||!Number.isSafeInteger(b.pointCount)||b.pointCount<1||b.activityStatus!=='completed')throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
    }else if(operation==='orphan'){
      if(!exact(b,['pending','revision','cancelled'])||b.pending!==false||b.cancelled!==true||!isDecimal(b.revision))throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
    }else{
      const pending=operation==='pending';
      if(!exact(b,pending?['pending','command']:['command'])||pending&&typeof b.pending!=='boolean')throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
      const c=b.command;
      if(pending&&c===null)return res.json({pending:b.pending,command:null});
      const terminal=c?.state!=='pending';
      const fields=['id','state','kind','vehicleId','tripId',...(c?.kind==='hide'?['range']:['range','expectedRevision']),...(terminal?['outcome']:[])];
      if(!exact(c,fields)||!isUuid(c.id)||c.vehicleId!==vehicleId||commandId!==undefined&&c.id!==commandId||
        !isTrip(c.tripId)||!['pending','committed','rejected','cancelled'].includes(c.state)||pending&&(b.pending!==true||terminal)||
        !(c.kind==='hide'&&isRange(c.range)||c.kind==='restore'&&isRange(c.range)&&c.expectedRevision==='1')||
        operation==='reserve'&&(c.kind!==input.kind||c.tripId!==input.tripId||c.range!==input.range))
        throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
      if(terminal){
       const o=c.outcome;
       if(c.state==='committed'){
        if(!exact(o,c.kind==='hide'?['ok','id','vehicleId','tripId','revision','restored']:['ok','vehicleId','tripId','revision','restored'])||
          o.ok!==true||o.vehicleId!==vehicleId||o.tripId!==c.tripId||
          (c.kind==='hide'?o.id!==c.id||o.revision!=='1'||o.restored!==false:o.revision!=='2'||o.restored!==true))
          throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
       }else if(!exact(o,['error'])||!terminalErrors.has(o.error)||c.state==='cancelled'&&o.error!=='ROUTE_COMMAND_CANCELLED'||c.state==='rejected'&&o.error==='ROUTE_COMMAND_CANCELLED')throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
      }
    }
    return res.json(b);
  }catch(error){
    if(error?.message==='ROUTE_COMMAND_AUTH_CHANGED')return fail(res,403,'ADMIN_REQUIRED');
    return fail(res,503,'ROUTE_COMMAND_UNAVAILABLE');
  }
 }));
 add('get','/capability','capability',v=>exact(v,['range'])&&isRange(v.range),(op,s,v)=>op(s,v));
 add('get','/gate','gate',v=>exact(v,[]),(op,s)=>op(s));
 add('get','/management','management',v=>exact(v,['range'])&&isRange(v.range),(op,s,v)=>op(s,v));
 add('get','/pending','pending',v=>exact(v,[]),(op,s)=>op(s));
 add('post','/orphan/cancel','orphan',v=>exact(v,['confirmation','expectedRevision'])&&v.confirmation==='CANCEL_ORPHAN_ROUTE_COMMAND'&&isDecimal(v.expectedRevision),(op,s,v)=>op({...s,...v}));
 add('get','/:commandId/preview','preview',selection,(op,s,v)=>op(s,v));
 add('get','/:commandId','status',v=>exact(v,[]),(op,s)=>op(s));
 add('post','/:commandId/reserve','reserve',v=>v?.confirmation==='RESERVE_ONE_ROUTE_COMMAND'&&(
    v.kind==='hide'&&exact(v,['confirmation','kind','tripId','range','proofRevision'])&&isTrip(v.tripId)&&isRange(v.range)&&isHex(v.proofRevision)||
    v.kind==='restore'&&exact(v,['confirmation','kind','range','tripId','handle'])&&isRange(v.range)&&isTrip(v.tripId)&&isHandle(v.handle)),
   (op,s,{confirmation,...intent})=>op({...s,confirmation},intent));
 for(const action of ['execute','cancel']){
  const confirmation=action==='execute'?'EXECUTE_ONE_ROUTE_COMMAND':'CANCEL_ONE_ROUTE_COMMAND';
  add('post','/:commandId/'+action,action,v=>exact(v,['confirmation'])&&v.confirmation===confirmation,(op,s,v)=>op({...s,...v}));
 }
}
