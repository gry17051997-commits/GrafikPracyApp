import AsyncStorage from '@react-native-async-storage/async-storage';

const API_ORIGIN=String(process.env.EXPO_PUBLIC_API_URL||'').trim().replace(/\/+$/,'').replace(/\/api$/i,'');
// The central Express API mounts all routes under /api (including /api/auth/login).
export const API_BASE_URL=API_ORIGIN ? API_ORIGIN+'/api' : '';
export const API_TOKEN_KEY='grafik-pracy-api-token-v1';

async function token(){return AsyncStorage.getItem(API_TOKEN_KEY);}
export async function api(path,{method='GET',body,headers={},timeoutMs=0,expectedToken,authorize}={}){
  if(!API_BASE_URL)throw new Error('Brak EXPO_PUBLIC_API_URL. Aplikacja nie ma skonfigurowanego centralnego API.');
  const controller=method==='GET'&&timeoutMs>0?new AbortController():null;
  let timeoutId;
  const request=async()=>{
    const t=await token();if(expectedToken!==undefined && (!expectedToken || t!==expectedToken))throw new Error('KAMAG_SESSION_CHANGED');const h={'Content-Type':'application/json',...headers};if(t)h.Authorization='Bearer '+t;
    if(authorize!==undefined&&(typeof authorize!=='function'||authorize()!==true))throw Object.assign(new Error('ROUTE_POINT_EDIT_STALE'),{code:'ROUTE_POINT_EDIT_STALE'});
    const r=await fetch(API_BASE_URL+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),...(expectedToken!==undefined?{cache:'no-store'}:{}),...(controller?{signal:controller.signal}:{})});
    let data=null;try{data=await r.json();}catch{}
    if(!r.ok){const e=new Error(data?.error||'API_ERROR');e.status=r.status;e.code=data?.error;e.details=data;e.conflicts=Array.isArray(data?.conflicts)?data.conflicts:[];throw e;}return data;
  };
  if(!controller)return request();
  try{
    const deadline=new Promise((_,reject)=>{
      timeoutId=setTimeout(()=>{const error=new Error('Przekroczono czas pobierania danych GPS. Spróbuj ponownie.');error.code='GPS_READ_TIMEOUT';reject(error);controller.abort();},timeoutMs);
    });
    return await Promise.race([request(),deadline]);
  }finally{clearTimeout(timeoutId);}
}
export async function apiLogin(email,password){const data=await api('/auth/login',{method:'POST',body:{email,password}});await AsyncStorage.setItem(API_TOKEN_KEY,data.token);return data.user;}
export async function apiLogout(){try{await api('/auth/logout',{method:'POST'});}finally{await AsyncStorage.removeItem(API_TOKEN_KEY);}}
export async function apiMe(){return (await api('/me')).user;}
export async function apiPatchSchedule(w,p){return api('/schedules/'+encodeURIComponent(w)+'/patch',{method:'PATCH',body:p});}
export async function apiApproveProposal(id,p){return api('/proposals/'+encodeURIComponent(id)+'/approve',{method:'POST',body:p});}
export async function apiRejectProposal(id){return api('/proposals/'+encodeURIComponent(id)+'/reject',{method:'POST',body:{}});}
export async function apiGetGps(){return (await api('/gps/vehicles',{timeoutMs:20000}))?.vehicles;}
export async function apiGetMatchedHistory(vehicleId){return api('/gps/'+encodeURIComponent(vehicleId)+'/history?matched=1',{timeoutMs:20000});}
export async function apiGetMyGps(){return (await api('/gps/mine')).vehicle;}
export async function apiPostGps(payload,deviceToken){
  if(!API_BASE_URL)throw new Error('Brak centralnego API.');
  const controller=new AbortController();
  let timeoutId;
  try{
    const timeout=new Promise((_,reject)=>{
      timeoutId=setTimeout(()=>{
        controller.abort();
        reject(new Error('GPS_API_TIMEOUT'));
      },12000);
    });
    const request=fetch(API_BASE_URL+'/gps',{
      method:'POST',
      headers:{'Content-Type':'application/json','X-Device-Token':deviceToken},
      body:JSON.stringify(payload),
      signal:controller.signal
    });
    const r=await Promise.race([request,timeout]);
    let data=null;
    try{data=await r.json();}catch{throw new Error('GPS_API_INVALID_RESPONSE');}
    if(!r.ok)throw new Error(data?.error||'GPS_API_ERROR');
    return data;
  }catch(error){
    if(error?.name==='AbortError')throw new Error('GPS_API_TIMEOUT');
    throw error;
  }finally{
    if(timeoutId)clearTimeout(timeoutId);
  }
}

export const serverTimestamp=()=>new Date().toISOString();
export const deleteField=()=>({__apiDeleteField:true});
export const Timestamp={fromMillis(ms){return {toMillis:()=>Number(ms),toDate:()=>new Date(Number(ms))};}};
const ref=(kind,name,id=null)=>({kind,name,id});
export const collection=(_db,name)=>ref('collection',name);
export const doc=(_db,name,id)=>ref('doc',name,id);
export const where=(field,op,value)=>({type:'where',field,op,value});
export const orderBy=(field,direction='asc')=>({type:'orderBy',field,direction});
export const limit=n=>({type:'limit',value:n});
export const query=(base,...constraints)=>({...base,constraints});
const cleanDeletes=(obj)=>{if(!obj||typeof obj!=='object')return obj;const out={};for(const [k,v] of Object.entries(obj)){if(v&&v.__apiDeleteField)continue;out[k]=v&&typeof v==='object'&&!Array.isArray(v)?cleanDeletes(v):v;}return out;};
const pathFor=r=>r.kind==='doc'?'/store/'+encodeURIComponent(r.name)+'/'+encodeURIComponent(r.id):'/store/'+encodeURIComponent(r.name);
export async function getDoc(r){const raw=await api(pathFor(r));if(r.kind==='doc'){if(!raw.exists)return {exists:()=>false,data:()=>({}),id:r.id,metadata:{hasPendingWrites:false}};return {exists:()=>true,data:()=>raw.data||{},id:raw.id||r.id,metadata:{hasPendingWrites:false},updatedAt:raw.updatedAt,revision:raw.revision};}return raw;}
export async function setDoc(r,data,options={}){const body={payload:cleanDeletes(data)};if(Number.isInteger(options.expectedRevision)&&options.expectedRevision>=0)body.expectedRevision=options.expectedRevision;return api(pathFor(r)+'?merge='+(options.merge!==false?'true':'false'),{method:'PUT',body});}
const updateQueues=new Map();

export function updateDoc(r,data){
  const queueKey=pathFor(r);
  const previous=updateQueues.get(queueKey)||Promise.resolve();
  const task=previous.catch(()=>{}).then(async()=>{
    const patch=Object.entries(data||{});
    let lastError=null;
    // Multiple clients can update the same schedule document at nearly the
    // same time. Re-read the latest revision and rebase the patch on every
    // conflict instead of failing after only four short retries.
    const maxAttempts=8;
    for(let attempt=0;attempt<maxAttempts;attempt++){
      try{
        const current=await getDoc(r);
        const base=current.exists()?current.data():{};
        const next={...base};
        for(const [key,value] of patch){
          const parts=key.split('.');
          let target=next;
          for(let i=0;i<parts.length-1;i++){
            const p=parts[i];
            if(!target[p]||typeof target[p]!=='object'||Array.isArray(target[p]))target[p]={};
            target=target[p];
          }
          const leaf=parts[parts.length-1];
          if(value&&value.__apiDeleteField)delete target[leaf];
          else target[leaf]=cleanDeletes(value);
        }
        return await setDoc(r,next,{merge:false,expectedRevision:Number(current.revision)||undefined});
      }catch(e){
        lastError=e;
        if(e?.code!=='REVISION_CONFLICT' || attempt===maxAttempts-1) throw e;
        // Exponential backoff gives the competing client time to finish its
        // write; the next iteration fetches a fresh server revision.
        const delay=Math.min(3000,200*Math.pow(2,attempt));
        await new Promise(resolve=>setTimeout(resolve,delay));
      }
    }
    throw lastError||new Error('UPDATE_FAILED');
  });
  updateQueues.set(queueKey,task);
  task.finally(()=>{
    if(updateQueues.get(queueKey)===task)updateQueues.delete(queueKey);
  }).catch(()=>{});
  return task;
}
export async function addDoc(r,data){return api(pathFor(r),{method:'POST',body:{payload:cleanDeletes(data)}});}
export async function deleteDoc(r){return api(pathFor(r),{method:'DELETE'});}
export async function getDocs(qr){const constraints=qr.constraints||[],params=new URLSearchParams();const w=constraints.find(x=>x.type==='where');if(w&&w.op==='=='){params.set('whereField',w.field);params.set('whereValue',w.value);}const o=constraints.find(x=>x.type==='orderBy');if(o){params.set('orderField',o.field);params.set('orderDirection',o.direction);}const l=constraints.find(x=>x.type==='limit');if(l)params.set('limit',String(l.value));const suffix=params.toString()?'?'+params.toString():'';const d=await api(pathFor(qr)+suffix);return {docs:(d.docs||[]).map(x=>({id:x.id,revision:x._revision,data:()=>{const y={...x};delete y.id;delete y._revision;delete y._updatedAt;delete y._updatedBy;return y;},metadata:{hasPendingWrites:false},exists:()=>true}))};}
export function onSnapshot(target,options,callback,errorCallback){
  if(typeof options==='function'){errorCallback=callback;callback=options;options={};}
  let stopped=false,last='';
  const poll=async()=>{if(stopped)return;try{const snap=target.kind==='doc'?await getDoc(target):await getDocs(target);const key=target.kind==='doc'?JSON.stringify({exists:snap.exists(),data:snap.exists()?snap.data():null,revision:snap.revision||0,updatedAt:snap.updatedAt||null}):JSON.stringify({docs:(snap.docs||[]).map(d=>({id:d.id,data:d.data(),metadata:d.metadata||{}}))});if(key!==last){last=key;callback(snap);}}catch(e){errorCallback?.(e);}};
  poll();const timer=setInterval(poll,4000);return()=>{stopped=true;clearInterval(timer);};
}
export async function runTransaction(_db,fn){const pending=[];const tx={get:getDoc,update:(r,d)=>{const p=updateDoc(r,d);pending.push(p);return p;},set:(r,d)=>{const p=setDoc(r,d);pending.push(p);return p;}};const result=await fn(tx);await Promise.all(pending);return result;}

function assertHistoryVehicle(value,vehicleId){if(!vehicleId||String(value?.vehicleId??'')!==String(vehicleId))throw new Error('HISTORY_VEHICLE_MISMATCH');}
const historyRevision=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const historySessionError=()=>Object.assign(new Error('HISTORY_SESSION_CHANGED'),{status:401,code:'HISTORY_SESSION_CHANGED'});
async function historyRequest(expectedUser){
  // Preserve old callers while the mounted panel binds reads to its actor.
  if(expectedUser===undefined)return api;
  if(!expectedUser?.uid||expectedUser.disabled||!expectedUser.role)throw historySessionError();
  const uid=expectedUser.uid,role=expectedUser.role,personKey=expectedUser.personKey||'';
  const expectedToken=await token();if(!expectedToken)throw historySessionError();
  const request=async(path,options={})=>{
    if(await token()!==expectedToken)throw historySessionError();
    let result;
    try{result=await api(path,{...options,expectedToken,headers:{'Cache-Control':'no-store'}});}
    catch(e){if(await token()!==expectedToken||e?.message==='KAMAG_SESSION_CHANGED')throw historySessionError();throw e;}
    if(await token()!==expectedToken)throw historySessionError();return result;
  };
  const me=(await request('/me',{timeoutMs:15000}))?.user;
  if(me?.uid!==uid||me.role!==role||me.disabled!==false||(me.personKey||'')!==personKey)throw historySessionError();
  return request;
}
export async function apiGetGpsTrips(vehicleId,{range='recent',includeProjection=false,expectedUser}={}){const request=await historyRequest(expectedUser);const suffix=range==='older'?'?range=older':'';const data=await request('/gps/'+encodeURIComponent(vehicleId)+'/trips'+suffix,{timeoutMs:20000});assertHistoryVehicle(data,vehicleId);if(!Array.isArray(data.trips))throw new Error('HISTORY_INVALID_RESPONSE');for(const trip of data.trips)assertHistoryVehicle(trip,vehicleId);if(!includeProjection)return data.trips;const meta=Object.hasOwn(data,'suppressionRevision')||Object.hasOwn(data,'suppressionReviewRequired')||Object.hasOwn(data,'suppressedRoutes');if(!meta)return {...data,suppressionRevision:null,suppressionReviewRequired:false,suppressedRoutes:[],suppressionAvailable:false};if(!historyRevision(data.suppressionRevision)||typeof data.suppressionReviewRequired!=='boolean')throw new Error('HISTORY_INVALID_RESPONSE');const admin=expectedUser?.role==='admin'&&expectedUser.disabled===false;const management=admin?data.suppressedRoutes:[];if(!Array.isArray(management)||management.some(row=>!row||typeof row.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(row.id)||typeof row.tripId!=='string'||!/^trip-[1-9][0-9]{0,18}$/.test(row.tripId)||row.revision!=='1'||!Number.isFinite(Date.parse(row.startedAt))||!Number.isFinite(Date.parse(row.endedAt)))||new Set(management.map(row=>row.id)).size!==management.length||new Set(management.map(row=>row.tripId)).size!==management.length)throw new Error('HISTORY_INVALID_RESPONSE');let available=false;if(admin){try{available=(await request('/health',{timeoutMs:10000}))?.gpsTripSuppressionMutation===true;}catch(e){if(e?.status===401||e?.status===403)throw e;}}return {...data,suppressedRoutes:management,suppressionAvailable:available};}
export async function apiGetGpsTrip(vehicleId,tripId,{matched=false,range='recent',suppressionRevision=null,includeProjection=false,expectedUser}={}){const request=await historyRequest(expectedUser);const params=new URLSearchParams();if(matched)params.set('matched','1');if(range==='older')params.set('range','older');if(suppressionRevision!=null){if(!historyRevision(suppressionRevision))throw new Error('HISTORY_INVALID_RESPONSE');params.set('suppressionRevision',suppressionRevision);}const suffix=params.toString()?'?'+params.toString():'';const data=await request('/gps/'+encodeURIComponent(vehicleId)+'/trips/'+encodeURIComponent(tripId)+suffix,{timeoutMs:20000});assertHistoryVehicle(data,vehicleId);assertHistoryVehicle(data.trip,vehicleId);if(!tripId||String(data.trip.id??'')!==String(tripId))throw new Error('HISTORY_TRIP_MISMATCH');if(suppressionRevision!=null&&data.suppressionRevision!==suppressionRevision)throw Object.assign(new Error('ROUTE_PROJECTION_STALE'),{status:409,code:'ROUTE_PROJECTION_STALE'});return matched||includeProjection?data:data.trip;}
export async function apiPatchGpsPoint(vehicleId,pointId,payload,{expectedUser,authorize}={}){if(!expectedUser?.uid||expectedUser.role!=='admin'||expectedUser.disabled!==false||typeof authorize!=='function')throw historySessionError();const request=await historyRequest(expectedUser);return request('/gps/'+encodeURIComponent(vehicleId)+'/points/'+encodeURIComponent(pointId),{method:'PATCH',body:payload,authorize});}

// Bind private work requests to the authenticated session that opened MOJE. Do
// not persist KAMAG data, tokens, or request queues separately.
export async function openKamagSession(expectedUid){
  const expectedToken=await token();
  if(!expectedToken||!expectedUid)throw new Error('KAMAG_SESSION_CHANGED');
  const request=(path,options={})=>api(path,{...options,expectedToken,headers:{'Cache-Control':'no-store',...options.headers}});
  const me=(await request('/me',{timeoutMs:15000}))?.user;
  if(me?.uid!==expectedUid||me.disabled||me.role!=='admin')throw new Error('KAMAG_SESSION_CHANGED');
  return {
    patchMain:(weekId,body)=>request('/schedules/'+encodeURIComponent(weekId)+'/patch',{method:'PATCH',body}),
    approve:(id,body)=>request('/proposals/'+encodeURIComponent(id)+'/approve',{method:'POST',body}),
    read:()=>request('/kamag',{timeoutMs:15000}),
    rates:body=>request('/kamag/rates',{method:'PUT',body}),
    binding:personKey=>request('/kamag/binding',{method:'PUT',body:{personKey}}),
    shift:(id,body)=>request('/kamag/shifts/'+encodeURIComponent(id),{method:'PUT',body}),
    cancel:(id,expectedRevision)=>request('/kamag/shifts/'+encodeURIComponent(id),{method:'DELETE',body:{expectedRevision}}),
    correction:(shiftId,id,body)=>request('/kamag/shifts/'+encodeURIComponent(shiftId)+'/corrections/'+encodeURIComponent(id),{method:'PUT',body}),
    unavailability:weekId=>{if(me.role!=='admin')throw new Error('KAMAG_SESSION_CHANGED');return request('/kamag/unavailability?weekId='+encodeURIComponent(weekId),{timeoutMs:15000});}
  };
}

export async function openAvailabilitySession(expectedUid,expectedPersonKey){
  const expectedToken=await token();
  if(!expectedToken||!expectedUid||!expectedPersonKey)throw new Error('AVAILABILITY_FORBIDDEN');
  const request=(path,options={})=>api(path,{...options,expectedToken,headers:{'Cache-Control':'no-store'}});
  const me=(await request('/me',{timeoutMs:15000}))?.user;
  if(me?.uid!==expectedUid||me.disabled||me.role!=='employee'||me.personKey!==expectedPersonKey)throw new Error('AVAILABILITY_FORBIDDEN');
  return {read:(range)=>request('/availability'+(range?.from&&range?.to?'?from='+encodeURIComponent(range.from)+'&to='+encodeURIComponent(range.to):''),{timeoutMs:15000}),interval:(id,body)=>request('/availability/'+encodeURIComponent(id),{method:'PUT',body}),cancel:(id,expectedRevision)=>request('/availability/'+encodeURIComponent(id),{method:'DELETE',body:{expectedRevision}})};
}
