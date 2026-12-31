// Non-sensitive sticky proof for the central API's database-wide projection
// schema. Durable per-read intent keys survive crashes before proof storage.
// No actor, token, vehicle or command identifier is stored.
const MARKER='suppression-v1',PENDING='pending-v1';
const fields=['routeProjectionContract','routeCommandPending','routeReviewRequired'];
const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
const failure=code=>Object.assign(new Error(code),{code});
const invalid=()=>failure('HISTORY_PROJECTION_INVALID');
const unavailable=()=>failure('HISTORY_PROJECTION_STORAGE');
const unresolved=()=>failure('HISTORY_PROJECTION_UNRESOLVED');
const downgrade=()=>failure('HISTORY_PROJECTION_DOWNGRADE');

// Random identifier is only for avoiding storage key collisions across tabs,
// not an authority/token. No account or route identity enters the key.
const newNonce=()=>globalThis.crypto?.randomUUID?.()??[Date.now().toString(36),...Array.from({length:4},()=>Math.random().toString(36).slice(2))].join('-');

export function createRouteProjectionGuard(storage,key,{nonce=newNonce}={}){
  const prefix=key+':intent:';
  const live=new Set(),activeKeys=new Set(),hiddenProofs=new WeakSet();
  let seen=false,durable=false,persisting=null,uncertain=false,sequence=0;
  const markUncertain=()=>{if(!durable)uncertain=true;};
  const readMarker=async()=>{
    let value;try{value=await storage.getItem(key);}catch{markUncertain();throw unavailable();}
    if(value===MARKER){seen=true;durable=true;return true;}
    if(value!==null){markUncertain();throw unavailable();}
    durable=false;
    return false;
  };
  const unknownIntent=async()=>{
    let keys;try{keys=await storage.getAllKeys();}catch{markUncertain();throw unavailable();}
    if(!Array.isArray(keys)||keys.some(k=>typeof k!=='string')){markUncertain();throw unavailable();}
    return keys.some(k=>k.startsWith(prefix)&&!activeKeys.has(k));
  };
  const finish=ticket=>{
    if(!live.delete(ticket))return;
    if(ticket.key)activeKeys.delete(ticket.key);
  };
  const assertTicket=ticket=>{if(!ticket||!live.has(ticket))throw invalid();};
  async function beginRead(){
    const confirmed=await readMarker();
    const ticket={key:null,unknownBefore:false};
    if(confirmed){live.add(ticket);return Object.freeze(ticket);}
    ticket.unknownBefore=await unknownIntent();
    if(ticket.unknownBefore)uncertain=true;
    try{
      const value=nonce();
      if(typeof value!=='string'||!value||value.length>200)throw unavailable();
      const id=prefix+value+'-'+(++sequence);
      if(await storage.getItem(id)!==null)throw unavailable();
      ticket.key=id;live.add(ticket);activeKeys.add(id);
      // The intent must be written and read back before the network read.
      await storage.setItem(id,PENDING);
      if(await storage.getItem(id)!==PENDING)throw unavailable();
      return Object.freeze(ticket);
    }catch{markUncertain();finish(ticket);throw unavailable();}
  }
  async function retireOwn(ticket){
    assertTicket(ticket);
    try{
      if(ticket.key){
        if(await storage.getItem(ticket.key)!==PENDING)throw unavailable();
        await storage.removeItem(ticket.key);
        if(await storage.getItem(ticket.key)!==null)throw unavailable();
      }
    }catch{markUncertain();throw unavailable();}
    finally{finish(ticket);}
  }
  async function failRead(ticket,{unobserved=false,hiddenError}={}){
    if(!live.has(ticket))return;
    // A genuine hidden error from this completed detail read may be adopted
    // only by the still-current UI; leave its intent durable either way.
    if(!unobserved&&isAuthoritativeHiddenRouteError(hiddenError))hiddenProofs.add(hiddenError);
    if(unobserved){
      try{if(!await readMarker()&&await unknownIntent())uncertain=true;}
      catch{markUncertain();finish(ticket);throw unavailable();}
      await retireOwn(ticket);
    }else{
      // Retire cached legacy actions synchronously in this process too.
      // No new network read or render is required to observe uncertainty.
      if(ticket.key)markUncertain();
      finish(ticket); // ambiguous/observed response: intent remains durable
    }
  }
  async function recordSuppression(){
    seen=true;
    if(durable)return;
    if(!persisting){
      persisting=Promise.resolve().then(async()=>{
        try{
          await storage.setItem(key,MARKER);
          if(await storage.getItem(key)!==MARKER)throw unavailable();
          durable=true;
        }catch{throw unavailable();}
      });
    }
    const task=persisting;
    try{await task;}finally{if(persisting===task)persisting=null;}
  }
  const assertCurrent=view=>{
    if(view?.routeProjectionContract!==MARKER){
      if(seen)throw downgrade();
      if(uncertain)throw unresolved();
    }
    return view;
  };
  async function completeLegacy(ticket,view){
    assertTicket(ticket);
    // Exact successful response from this request proves its own intent may
    // be retired. It can never retire another process/request's unknown key.
    await readMarker();
    const unknown=ticket.unknownBefore||await unknownIntent();
    if(unknown)uncertain=true;
    await retireOwn(ticket);
    // Recheck after the asynchronous retirement (another caller may have
    // persisted proof or left an unresolved intent during this request).
    if(!await readMarker()&&await unknownIntent())uncertain=true;
    return assertCurrent(view);
  }
  const verify=async function verify(data,{range='recent',detail=false,ticket}={}){
    assertTicket(ticket);
    if(!data||typeof data!=='object'||Array.isArray(data)||!['recent','older'].includes(range))throw invalid();
    const has=fields.map(k=>own(data,k));
    if(!has.some(Boolean)){
      if(own(data,'range'))throw invalid();
      return completeLegacy(ticket,{routeProjectionContract:'unverified',routeCommandPending:false,routeReviewRequired:false});
    }
    if(!has.every(Boolean)||!['legacy-v1',MARKER].includes(data.routeProjectionContract)||
       typeof data.routeCommandPending!=='boolean'||typeof data.routeReviewRequired!=='boolean'||
       (detail?own(data,'range'):data.range!==range||!own(data,'range')))throw invalid();
    const view={routeProjectionContract:data.routeProjectionContract,routeCommandPending:data.routeCommandPending,routeReviewRequired:data.routeReviewRequired};
    if(view.routeProjectionContract===MARKER){
      // If persistence fails, failRead leaves the durable intent unresolved.
      await recordSuppression();
      finish(ticket); // definitive proof, any prior intent may remain harmless
      return view;
    }
    if(view.routeCommandPending||view.routeReviewRequired)throw invalid();
    return completeLegacy(ticket,view);
  };
  verify.beginRead=beginRead;
  verify.failRead=failRead;
  verify.assertCurrent=assertCurrent;
  verify.recordHidden=async error=>{
    if(!isAuthoritativeHiddenRouteError(error)||!hiddenProofs.has(error))throw invalid();
    hiddenProofs.delete(error);
    await recordSuppression();
  };
  return verify;
}

// The central projection endpoint's exact hidden response is unique to
// suppression. A generic/malformed 410 is not persistent projection proof.
export const isAuthoritativeHiddenRouteError=e=>e?.status===410&&e?.code==='TRIP_HIDDEN'&&
  !!e.details&&typeof e.details==='object'&&!Array.isArray(e.details)&&
  Object.keys(e.details).length===1&&own(e.details,'error')&&e.details.error==='TRIP_HIDDEN';

// Exact early auth/permission/admission denial cannot contain a projection
// result. It can retire only the current request's own intent.
const earlyDenials={401:new Set(['AUTH_REQUIRED','AUTH_INVALID']),403:new Set(['ACCOUNT_APPROVAL_REQUIRED','GPS_VEHICLE_FORBIDDEN','ADMIN_REQUIRED']),429:new Set(['RATE_LIMITED'])};
export const isExactEarlyProjectionDenial=e=>earlyDenials[e?.status]?.has(e?.code)===true&&
  !!e.details&&typeof e.details==='object'&&!Array.isArray(e.details)&&
  Object.keys(e.details).length===1&&own(e.details,'error')&&e.details.error===e.code;

export const isProjectionFailure=e=>['HISTORY_PROJECTION_INVALID','HISTORY_PROJECTION_DOWNGRADE','HISTORY_PROJECTION_STORAGE','HISTORY_PROJECTION_UNRESOLVED'].includes(e?.code??e?.message);
export function projectionErrorMessage(e){
  const code=e?.code??e?.message;
  if(code==='HISTORY_PROJECTION_DOWNGRADE')return 'Serwer zwrócił starszy tryb historii po potwierdzeniu nowego. Spróbuj ponownie.';
  if(code==='HISTORY_PROJECTION_STORAGE')return 'Nie udało się potwierdzić trybu historii na urządzeniu. Spróbuj ponownie.';
  if(code==='HISTORY_PROJECTION_UNRESOLVED')return 'Nie potwierdzono trybu historii po wcześniejszym przerwanym odczycie. Historia będzie dostępna po zweryfikowaniu nowego trybu.';
  if(code==='HISTORY_PROJECTION_INVALID')return 'Serwer zwrócił niezgodny stan historii. Spróbuj ponownie.';
  return String(e?.message||'Nie udało się pobrać historii tras');
}
export function projectionNotices(view){
  if(view?.routeProjectionContract!=='suppression-v1')return [];
  return [
    ...(view.routeCommandPending?['Trwa zmiana historii tras. Odśwież po jej zakończeniu.']:[]),
    ...(view.routeReviewRequired?['Część historii wymaga sprawdzenia. Niejednoznaczne trasy pozostają widoczne.']:[])
  ];
}
