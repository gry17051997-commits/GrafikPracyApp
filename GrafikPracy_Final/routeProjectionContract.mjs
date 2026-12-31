// Non-sensitive sticky proof for the central API's database-wide projection
// schema. No actor, token, vehicle or command identifier is stored.
const MARKER='suppression-v1';
const fields=['routeProjectionContract','routeCommandPending','routeReviewRequired'];
const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
const failure=code=>Object.assign(new Error(code),{code});
const invalid=()=>failure('HISTORY_PROJECTION_INVALID');
const unavailable=()=>failure('HISTORY_PROJECTION_STORAGE');

export function createRouteProjectionGuard(storage,key){
  let seen=false,durable=false,persisting=null;
  async function permitLegacy(){
    if(seen)throw failure('HISTORY_PROJECTION_DOWNGRADE');
    let value;
    try{value=await storage.getItem(key);}catch{throw unavailable();}
    if(value===MARKER){seen=true;durable=true;}
    // A concurrent verified response can establish the sticky proof while
    // this legacy response is waiting for storage.
    if(seen)throw failure('HISTORY_PROJECTION_DOWNGRADE');
    if(value!==null)throw unavailable();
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
    if(seen&&view?.routeProjectionContract!==MARKER)throw failure('HISTORY_PROJECTION_DOWNGRADE');
    return view;
  };
  const verify=async function verify(data,{range='recent',detail=false}={}){
    if(!data||typeof data!=='object'||Array.isArray(data)||!['recent','older'].includes(range))throw invalid();
    const has=fields.map(k=>own(data,k));
    if(!has.some(Boolean)){
      if(own(data,'range'))throw invalid();
      await permitLegacy();
      return assertCurrent({routeProjectionContract:'unverified',routeCommandPending:false,routeReviewRequired:false});
    }
    if(!has.every(Boolean)||!['legacy-v1',MARKER].includes(data.routeProjectionContract)||
       typeof data.routeCommandPending!=='boolean'||typeof data.routeReviewRequired!=='boolean'||
       (detail?own(data,'range'):data.range!==range||!own(data,'range')))throw invalid();
    if(data.routeProjectionContract===MARKER)await recordSuppression();
    else{
      if(data.routeCommandPending||data.routeReviewRequired)throw invalid();
      await permitLegacy();
    }
    return assertCurrent({routeProjectionContract:data.routeProjectionContract,routeCommandPending:data.routeCommandPending,routeReviewRequired:data.routeReviewRequired});
  };
  verify.assertCurrent=assertCurrent;
  verify.recordHidden=async error=>{
    if(!isAuthoritativeHiddenRouteError(error))throw invalid();
    await recordSuppression();
  };
  return verify;
}

// The central projection endpoint's exact hidden response is unique to
// suppression. A generic/malformed 410 is not persistent projection proof.
export const isAuthoritativeHiddenRouteError=e=>e?.status===410&&e?.code==='TRIP_HIDDEN'&&
  !!e.details&&typeof e.details==='object'&&!Array.isArray(e.details)&&
  Object.keys(e.details).length===1&&own(e.details,'error')&&e.details.error==='TRIP_HIDDEN';

export const isProjectionFailure=e=>['HISTORY_PROJECTION_INVALID','HISTORY_PROJECTION_DOWNGRADE','HISTORY_PROJECTION_STORAGE'].includes(e?.code??e?.message);
export function projectionErrorMessage(e){
  const code=e?.code??e?.message;
  if(code==='HISTORY_PROJECTION_DOWNGRADE')return 'Serwer zwrócił starszy tryb historii po potwierdzeniu nowego. Spróbuj ponownie.';
  if(code==='HISTORY_PROJECTION_STORAGE')return 'Nie udało się potwierdzić trybu historii na urządzeniu. Spróbuj ponownie.';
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
