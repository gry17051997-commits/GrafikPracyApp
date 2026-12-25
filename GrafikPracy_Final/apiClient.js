import AsyncStorage from '@react-native-async-storage/async-storage';

const API_ORIGIN=String(process.env.EXPO_PUBLIC_API_URL||'').trim().replace(/\/+$/,'').replace(/\/api$/i,'');
// The central Express API mounts all routes under /api (including /api/auth/login).
export const API_BASE_URL=API_ORIGIN ? API_ORIGIN+'/api' : '';
export const API_TOKEN_KEY='grafik-pracy-api-token-v1';
export const REMEMBER_LOGIN_KEY='grafik-pracy-remember-login-v1';

// Undefined means cold startup; null means explicitly signed out. A non-remembered
// session lives only in this JavaScript runtime and never enters AsyncStorage.
let sessionToken;
let sessionStorageTail=Promise.resolve();
function withSessionStorage(operation){
  const run=sessionStorageTail.then(operation);
  sessionStorageTail=run.catch(()=>{});
  return run;
}
export async function getRememberLoginPreference(){
  return (await AsyncStorage.getItem(REMEMBER_LOGIN_KEY))!=='0';
}
async function token(){
  if(sessionToken!==undefined)return sessionToken;
  return withSessionStorage(async()=>{
    if(sessionToken!==undefined)return sessionToken;
    const remember=await AsyncStorage.getItem(REMEMBER_LOGIN_KEY);
    const stored=await AsyncStorage.getItem(API_TOKEN_KEY);
    sessionToken=remember==='1'&&stored?stored:null;
    // Legacy registration could persist a token without an explicit preference.
    if(!sessionToken&&stored)await AsyncStorage.removeItem(API_TOKEN_KEY);
    return sessionToken;
  });
}
async function installSession(data,remember){
  if(typeof data?.token!=='string'||!data.token||!data?.user)throw new Error('AUTH_INVALID_RESPONSE');
  return withSessionStorage(async()=>{
    sessionToken=null;
    // Fail closed if interrupted: old tokens are removed before a new durable
    // session, and the affirmative preference is written only after its token.
    await AsyncStorage.setItem(REMEMBER_LOGIN_KEY,'0');
    await AsyncStorage.removeItem(API_TOKEN_KEY);
    if(remember){
      try{
        await AsyncStorage.setItem(API_TOKEN_KEY,data.token);
        await AsyncStorage.setItem(REMEMBER_LOGIN_KEY,'1');
      }catch(error){
        await AsyncStorage.removeItem(API_TOKEN_KEY).catch(()=>{});
        throw error;
      }
    }
    sessionToken=data.token;
    return data.user;
  });
}
export async function api(path,{method='GET',body,headers={}}={}){if(!API_BASE_URL)throw new Error('Brak EXPO_PUBLIC_API_URL. Aplikacja nie ma skonfigurowanego centralnego API.');const t=await token();const h={'Content-Type':'application/json',...headers};if(t&&!h.Authorization)h.Authorization='Bearer '+t;const r=await fetch(API_BASE_URL+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});let data=null;try{data=await r.json();}catch{}if(!r.ok){const e=new Error(data?.error||'API_ERROR');e.status=r.status;e.code=data?.error;e.details=data;e.conflicts=Array.isArray(data?.conflicts)?data.conflicts:[];throw e;}return data;}
export async function apiLogin(email,password,{remember=true}={}){return installSession(await api('/auth/login',{method:'POST',body:{email,password}}),remember===true);}
export async function apiRegister(email,password,displayName,{remember=true}={}){return installSession(await api('/auth/register',{method:'POST',body:{email,password,displayName}}),remember===true);}
export async function apiLogout(){
  let previous=null,readError=null;
  try{previous=await token();}catch(error){readError=error;}
  sessionToken=null;
  const stored=await withSessionStorage(()=>Promise.allSettled([
    AsyncStorage.setItem(REMEMBER_LOGIN_KEY,'0'),AsyncStorage.removeItem(API_TOKEN_KEY)
  ]));
  let remoteError=null;
  try{if(previous)await api('/auth/logout',{method:'POST',headers:{Authorization:'Bearer '+previous}});}catch(error){remoteError=error;}
  if(stored.some(result=>result.status==='rejected')){
    const error=new Error('AUTH_STORAGE_CLEAR_FAILED');error.code='AUTH_STORAGE_CLEAR_FAILED';throw error;
  }
  if(readError)throw readError;
  if(remoteError)throw remoteError;
}
export async function apiMe(){if(!await token())return null;return (await api('/me')).user;}
export async function apiPatchSchedule(w,p){return api('/schedules/'+encodeURIComponent(w)+'/patch',{method:'PATCH',body:p});}
export async function apiApproveProposal(id,p){return api('/proposals/'+encodeURIComponent(id)+'/approve',{method:'POST',body:p});}
export async function apiRejectProposal(id){return api('/proposals/'+encodeURIComponent(id)+'/reject',{method:'POST',body:{}});}
export async function apiGetGps(){return (await api('/gps/vehicles')).vehicles;}
export async function apiGetMatchedHistory(vehicleId){return api('/gps/'+encodeURIComponent(vehicleId)+'/history?matched=1');}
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
export async function setDoc(r,data,options={}){const body={payload:cleanDeletes(data)};if(Number.isInteger(options.expectedRevision)&&options.expectedRevision>0)body.expectedRevision=options.expectedRevision;return api(pathFor(r)+'?merge='+(options.merge!==false?'true':'false'),{method:'PUT',body});}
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
export async function getDocs(qr){const constraints=qr.constraints||[],params=new URLSearchParams();const w=constraints.find(x=>x.type==='where');if(w&&w.op==='=='){params.set('whereField',w.field);params.set('whereValue',w.value);}const o=constraints.find(x=>x.type==='orderBy');if(o){params.set('orderField',o.field);params.set('orderDirection',o.direction);}const l=constraints.find(x=>x.type==='limit');if(l)params.set('limit',String(l.value));const suffix=params.toString()?'?'+params.toString():'';const d=await api(pathFor(qr)+suffix);return {docs:(d.docs||[]).map(x=>({id:x.id,data:()=>{const y={...x};delete y.id;delete y._revision;delete y._updatedAt;delete y._updatedBy;return y;},metadata:{hasPendingWrites:false},exists:()=>true}))};}
export function onSnapshot(target,options,callback,errorCallback){
  if(typeof options==='function'){errorCallback=callback;callback=options;options={};}
  let stopped=false,last='';
  const poll=async()=>{if(stopped)return;try{const snap=target.kind==='doc'?await getDoc(target):await getDocs(target);const key=target.kind==='doc'?JSON.stringify({exists:snap.exists(),data:snap.exists()?snap.data():null,revision:snap.revision||0,updatedAt:snap.updatedAt||null}):JSON.stringify({docs:(snap.docs||[]).map(d=>({id:d.id,data:d.data(),metadata:d.metadata||{}}))});if(key!==last){last=key;callback(snap);}}catch(e){errorCallback?.(e);}};
  poll();const timer=setInterval(poll,4000);return()=>{stopped=true;clearInterval(timer);};
}
export async function runTransaction(_db,fn){const pending=[];const tx={get:getDoc,update:(r,d)=>{const p=updateDoc(r,d);pending.push(p);return p;},set:(r,d)=>{const p=setDoc(r,d);pending.push(p);return p;}};const result=await fn(tx);await Promise.all(pending);return result;}

export async function apiGetGpsTrips(vehicleId,{range='recent'}={}){const suffix=range==='older'?'?range=older':'';return (await api('/gps/'+encodeURIComponent(vehicleId)+'/trips'+suffix)).trips;}
export async function apiGetGpsTrip(vehicleId,tripId,{matched=false,range='recent'}={}){const params=new URLSearchParams();if(matched)params.set('matched','1');if(range==='older')params.set('range','older');const suffix=params.toString()?'?'+params.toString():'';const data=await api('/gps/'+encodeURIComponent(vehicleId)+'/trips/'+encodeURIComponent(tripId)+suffix);return matched?data:data.trip;}
export async function apiPatchGpsPoint(vehicleId,pointId,payload){return api('/gps/'+encodeURIComponent(vehicleId)+'/points/'+encodeURIComponent(pointId),{method:'PATCH',body:payload});}
