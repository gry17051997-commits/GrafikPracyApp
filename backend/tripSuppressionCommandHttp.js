import {createHash} from 'node:crypto';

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
const selection=v=>exact(v,['tripId','range'])&&isTrip(v.tripId)&&isRange(v.range);
const operations=['preview','reserve','execute','cancel','pending','status','orphan'];
const fail=(res,status,error)=>res.status(status).json({error});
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
     if(![400,403,404,409,410,429,503].includes(result.status)||typeof result.body.error!=='string'||!/^([A-Z][A-Z_0-9]{2,79})$/.test(result.body.error))throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
     return fail(res,result.status,result.body.error);
    }
    const b=result.body;
    if(operation==='preview'){
      if(!exact(b,['ok','eligibility','mutationEnabled','vehicleId','tripId','range','startedAt','endedAt','pointCount','activityStatus','snapshotAt','proofRevision','expiresAt'])||
         b.vehicleId!==vehicleId||b.tripId!==input.tripId||b.range!==input.range||b.ok!==true||b.eligibility!=='CONFIRMABLE'||b.mutationEnabled!==true||!isHex(b.proofRevision)||!isTime(b.startedAt)||!isTime(b.endedAt)||!isTime(b.snapshotAt)||!isTime(b.expiresAt)||!Number.isSafeInteger(b.pointCount)||b.pointCount<1||typeof b.activityStatus!=='string')throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
    }else if(operation==='orphan'){
      if(!exact(b,['pending','revision','cancelled'])||b.pending!==false||b.cancelled!==true||!isDecimal(b.revision))throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
    }else{
      const pending=operation==='pending';
      if(!exact(b,pending?['pending','command']:['command'])||pending&&typeof b.pending!=='boolean')throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
      const c=b.command;
      if(pending&&c===null)return res.json({pending:b.pending,command:null});
      const terminal=c?.state!=='pending';
      const fields=['id','state','kind','vehicleId','tripId',...(c?.kind==='hide'?['range']:['suppressionId','expectedRevision']),...(terminal?['outcome']:[])];
      if(!exact(c,fields)||!isUuid(c.id)||c.vehicleId!==vehicleId||commandId!==undefined&&c.id!==commandId||
        !isTrip(c.tripId)||!['pending','committed','rejected','cancelled'].includes(c.state)||pending&&(b.pending!==true||terminal)||
        !(c.kind==='hide'&&isRange(c.range)||c.kind==='restore'&&isUuid(c.suppressionId)&&c.expectedRevision==='1'))
        throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
      if(terminal){
       const o=c.outcome;
       if(c.state==='committed'){
        if(!exact(o,['ok','id','vehicleId','tripId','revision','restored'])||o.ok!==true||o.vehicleId!==vehicleId||o.tripId!==c.tripId||
          (c.kind==='hide'?o.id!==c.id||o.revision!=='1'||o.restored!==false:o.id!==c.suppressionId||o.revision!=='2'||o.restored!==true))throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
       }else if(!exact(o,['error'])||typeof o.error!=='string'||!/^ROUTE_[A-Z_0-9]+$/.test(o.error))throw Error('ROUTE_COMMAND_RESPONSE_UNVERIFIED');
      }
    }
    return res.json(b);
  }catch(error){
    if(error?.message==='ROUTE_COMMAND_AUTH_CHANGED')return fail(res,403,'ADMIN_REQUIRED');
    return fail(res,503,'ROUTE_COMMAND_UNAVAILABLE');
  }
 }));
 add('get','/pending','pending',v=>exact(v,[]),(op,s)=>op(s));
 add('post','/orphan/cancel','orphan',v=>exact(v,['confirmation','expectedRevision'])&&v.confirmation==='CANCEL_ORPHAN_ROUTE_COMMAND'&&isDecimal(v.expectedRevision),(op,s,v)=>op({...s,...v}));
 add('get','/:commandId/preview','preview',selection,(op,s,v)=>op(s,v));
 add('get','/:commandId','status',v=>exact(v,[]),(op,s)=>op(s));
 add('post','/:commandId/reserve','reserve',v=>v?.confirmation==='RESERVE_ONE_ROUTE_COMMAND'&&(
    v.kind==='hide'&&exact(v,['confirmation','kind','tripId','range','proofRevision'])&&isTrip(v.tripId)&&isRange(v.range)&&isHex(v.proofRevision)||
    v.kind==='restore'&&exact(v,['confirmation','kind','suppressionId','expectedRevision'])&&isUuid(v.suppressionId)&&v.expectedRevision==='1'),
   (op,s,{confirmation,...intent})=>op({...s,confirmation},intent));
 for(const action of ['execute','cancel']){
  const confirmation=action==='execute'?'EXECUTE_ONE_ROUTE_COMMAND':'CANCEL_ONE_ROUTE_COMMAND';
  add('post','/:commandId/'+action,action,v=>exact(v,['confirmation'])&&v.confirmation===confirmation,(op,s,v)=>op({...s,...v}));
 }
}
