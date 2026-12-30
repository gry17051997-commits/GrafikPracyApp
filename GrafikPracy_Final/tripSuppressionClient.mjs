// Client-only adapter for the central reversible single-route ledger API.
// No GPS point mutation, local deletion, optimistic filtering or legacy clear.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX=/^[0-9a-f]{64}$/;
const validUuid=value=>typeof value==='string'&&UUID.test(value);
const validHash=value=>typeof value==='string'&&HEX.test(value);
const validTripId=value=>typeof value==='string'&&/^trip-[1-9][0-9]{0,18}$/.test(value)&&BigInt(value.slice(5))<=9223372036854775807n;
const validTime=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const error=code=>Object.assign(new Error(code),{code});
const fail=code=>{throw error(code);};
const sameSelection=(a,b)=>a&&b&&a.id===b.id&&a.vehicleId===b.vehicleId&&
  a.startedAt===b.startedAt&&a.endedAt===b.endedAt&&a.pointCount===b.pointCount&&
  a.activityStatus===b.activityStatus&&a.completed===b.completed;
const verifiedAdmin=user=>validUuid(user?.uid)&&user.role==='admin'&&user.disabled===false;
const scopeOf=value=>{
  if(!validUuid(value?.vehicleId)||!['recent','older'].includes(value?.range))fail('ROUTE_SCOPE_INVALID');
  return Object.freeze({vehicleId:value.vehicleId,range:value.range});
};
const scopeKey=scope=>scope.vehicleId+':'+scope.range;
const base=scope=>'/gps/'+encodeURIComponent(scope.vehicleId);
const tripPath=(scope,tripId)=>{if(!validTripId(tripId))fail('ROUTE_SCOPE_INVALID');return base(scope)+'/trips/'+encodeURIComponent(tripId);};
const selectedTrip=(value,vehicleId)=>{
  if(value?.vehicleId!==vehicleId||!validTripId(value.id)||!validTime(value.startedAt)||!validTime(value.endedAt)||
    Date.parse(value.endedAt)<Date.parse(value.startedAt)||!Number.isSafeInteger(value.pointCount)||value.pointCount<1||
    typeof value.activityStatus!=='string'||typeof value.completed!=='boolean')fail('ROUTE_INVALID_RESPONSE');
  return Object.freeze({id:value.id,vehicleId,startedAt:value.startedAt,endedAt:value.endedAt,pointCount:value.pointCount,
    activityStatus:value.activityStatus,completed:value.completed});
};
const ledgerEntry=value=>{
  if(!validUuid(value?.id)||!validTripId(value.tripId)||typeof value.revision!=='string'||!/^[1-9][0-9]*$/.test(value.revision)||
    !validTime(value.startedAt)||!validTime(value.endedAt)||Date.parse(value.endedAt)<Date.parse(value.startedAt))fail('ROUTE_INVALID_RESPONSE');
  return Object.freeze({id:value.id,tripId:value.tripId,revision:value.revision,startedAt:value.startedAt,endedAt:value.endedAt});
};
function parseList(data,scope){
  if(data?.vehicleId!==scope.vehicleId||!Array.isArray(data.trips)||!Array.isArray(data.warehouseStops)||
    !Array.isArray(data.suppressedRoutes)||typeof data.suppressionReviewRequired!=='boolean'||!validHash(data.suppressionRevision))fail('ROUTE_INVALID_RESPONSE');
  const trips=new Map(),entries=new Map(),anchors=new Set();
  for(const raw of data.trips){const trip=selectedTrip(raw,scope.vehicleId);if(trips.has(trip.id))fail('ROUTE_INVALID_RESPONSE');trips.set(trip.id,trip);}
  for(const raw of data.suppressedRoutes){const item=ledgerEntry(raw);if(entries.has(item.id)||anchors.has(item.tripId))fail('ROUTE_INVALID_RESPONSE');entries.set(item.id,item);anchors.add(item.tripId);}
  const snapshot=Object.freeze({vehicleId:scope.vehicleId,range:scope.range,registration:data.registration,name:data.name,
    trips:Object.freeze(data.trips.slice()),warehouseStops:Object.freeze(data.warehouseStops.slice()),
    suppressedRoutes:Object.freeze([...entries.values()]),suppressionReviewRequired:data.suppressionReviewRequired,suppressionRevision:data.suppressionRevision});
  return {snapshot,trips,entries};
}
const authFailure=e=>e?.status===401||e?.status===403||['KAMAG_SESSION_CHANGED','ROUTE_SESSION_CHANGED','ROUTE_ADMIN_REQUIRED'].includes(e?.code||e?.message);
const staleFailure=e=>e?.status===409||e?.status===410||e?.status===404||e?.status===400;
const safeCode=e=>typeof e?.code==='string'&&/^[A-Z0-9_]{1,70}$/.test(e.code)?e.code:'ROUTE_REQUEST_FAILED';
export function tripSuppressionErrorText(value){
  const code=value?.code||value?.message||value;
  if(['ROUTE_SELECTION_STALE','ROUTE_PROJECTION_STALE','ROUTE_CLIENT_STALE','ROUTE_PREVIEW_EXPIRED','ROUTE_REVISION_CONFLICT','ROUTE_WRITE_CONFLICT','ROUTE_ALREADY_SUPPRESSED'].includes(code))
    return 'Dane trasy zmieniły się lub potwierdzenie wygasło. Odśwież historię i sprawdź trasę ponownie.';
  if(code==='ROUTE_SUPPRESSION_LIMIT')return 'Osiągnięto limit aktywnych ukrytych tras dla tego pojazdu (16). Przywróć wcześniej ukrytą trasę w panelu ukrytych tras, a potem odśwież historię.';
  if(['ROUTE_IDEMPOTENCY_CONFLICT','IDEMPOTENCY_CONFLICT'].includes(code))return 'Konflikt identyfikatora żądania. Sprawdź aktualną historię i listę ukrytych tras. Nie ponawiaj operacji ani nie twórz nowego żądania przed sprawdzeniem stanu serwera.';
  if(code==='TRIP_SUPPRESSED')return 'Trasa została już ukryta. Odśwież historię przed dalszymi zmianami.';
  if(code==='ROUTE_REVIEW_REQUIRED')return 'Historia zawiera trasy wymagające sprawdzenia. Możesz przywrócić ukrytą trasę, ale nowe ukrycie wymaga ponownej weryfikacji.';
  if(['ROUTE_NOT_CONFIRMED_COMPLETE','ROUTE_BOUNDARY_UNVERIFIED','ROUTE_MEMBERSHIP_UNAVAILABLE','ROUTE_PROOF_SOURCE_LIMIT','ROUTE_SOURCE_UNVERIFIED','ROUTE_WINDOW_MISMATCH','ROUTE_WINDOW_UNVERIFIED'].includes(code))
    return 'Nie można bezpiecznie potwierdzić tej zakończonej trasy. Punkty GPS pozostają bez zmian.';
  if(['ROUTE_ADMIN_REQUIRED','ROUTE_SESSION_CHANGED','ADMIN_REQUIRED','AUTH_INVALID','AUTH_REQUIRED'].includes(code))
    return 'Sesja administratora zmieniła się lub wygasła. Otwórz ponownie historię po zalogowaniu.';
  if(code==='ROUTE_NOT_VISIBLE'||code==='ROUTE_SUPPRESSION_NOT_FOUND'||code==='TRIP_NOT_FOUND')
    return 'Wybranej trasy nie ma już w aktualnym widoku. Odśwież historię.';
  if(code==='ROUTE_INVALID_RESPONSE'||code==='ROUTE_PREVIEW_MISMATCH')return 'Serwer nie potwierdził zgodności trasy i rewizji. Nie wykonano kolejnej operacji.';
  if(code==='RATE_LIMITED')return 'Zbyt wiele żądań. Odczekaj chwilę i ponów tę samą operację.';
  return 'Nie udało się potwierdzić aktualnych danych. Spróbuj ponownie.';
}

// The request dependency is the existing central api() transport. Both the
// current token and /me are checked against the selected admin, and every
// request is bound to the exact in-memory token before AND after transport.
export async function openTripSuppressionClient({request,readToken,expectedUser,makeId,wallNow=Date.now,
  monoNow=()=>globalThis.performance?.now?.()??Date.now(),writeTimeoutMs=20000}={}){
  if(!verifiedAdmin(expectedUser))fail('ROUTE_ADMIN_REQUIRED');
  const expectedUid=expectedUser.uid;
  if(typeof request!=='function'||typeof readToken!=='function'||typeof makeId!=='function'||
    !Number.isSafeInteger(writeTimeoutMs)||writeTimeoutMs<1||writeTimeoutMs>120000)fail('ROUTE_CLIENT_UNAVAILABLE');
  const expectedToken=await readToken();
  if(typeof expectedToken!=='string'||!expectedToken)fail('ROUTE_SESSION_CHANGED');
  let ended=false;
  const latest=new Map(),sequences=new Map(),intents=new WeakMap();
  const invalidate=()=>{ended=true;latest.clear();sequences.clear();};
  const guard=async()=>{let observed;try{observed=await readToken();}catch{}if(ended||observed!==expectedToken){invalidate();fail('ROUTE_SESSION_CHANGED');}};
  const bound=async(path,options={})=>{
    await guard();
    let result;
    try{result=await request(path,{...options,expectedToken,headers:{'Cache-Control':'no-store'}});}
    catch(e){await guard();if(authFailure(e)){invalidate();fail('ROUTE_SESSION_CHANGED');}throw e;}
    await guard();return result;
  };
  const me=(await bound('/me',{timeoutMs:15000}))?.user;
  if(!verifiedAdmin(me)||me.uid!==expectedUid){invalidate();fail('ROUTE_ADMIN_REQUIRED');}
  const tick=()=>{const wall=wallNow(),mono=monoNow();if(!Number.isFinite(wall)||!Number.isFinite(mono))fail('ROUTE_PREVIEW_EXPIRED');return {wall,mono};};
  const live=(issued,ttl)=>{const now=tick(),wall=now.wall-issued.wall,mono=now.mono-issued.mono;
    if(wall<0||mono<0||Math.max(wall,mono)>=ttl)fail('ROUTE_PREVIEW_EXPIRED');};
  async function readList(input){
    const scope=scopeOf(input),key=scopeKey(scope),sequence=(sequences.get(key)||0)+1;
    sequences.set(key,sequence);
    // New load invalidates old authorization until the latest server result.
    latest.delete(key);
    try{
      const data=await bound(base(scope)+'/trips?range='+scope.range,{timeoutMs:20000});
      if(sequences.get(key)!==sequence)fail('ROUTE_CLIENT_STALE');
      const parsed=parseList(data,scope);latest.set(key,parsed);return parsed.snapshot;
    }catch(e){if(sequences.get(key)===sequence)latest.delete(key);throw e;}
  }
  function requireCurrent(scope,revision){
    const current=latest.get(scopeKey(scope));
    if(!current||current.snapshot.suppressionRevision!==revision)fail('ROUTE_PROJECTION_STALE');
    return current;
  }
  async function readDetail(input,tripId,{suppressionRevision,matched=false}={}){
    const scope=scopeOf(input),current=latest.get(scopeKey(scope));
    const revision=suppressionRevision??current?.snapshot.suppressionRevision;
    if(!validHash(revision))fail('ROUTE_PROJECTION_STALE');
    const chosen=requireCurrent(scope,revision).trips.get(tripId);
    if(!chosen)fail('ROUTE_NOT_VISIBLE');
    const data=await bound(tripPath(scope,tripId)+'?range='+scope.range+'&suppressionRevision='+revision+(matched?'&matched=1':''),{timeoutMs:20000});
    const still=requireCurrent(scope,revision).trips.get(tripId);
    if(data?.vehicleId!==scope.vehicleId||data.suppressionRevision!==revision||!sameSelection(chosen,still)||
      !sameSelection(chosen,selectedTrip(data.trip,scope.vehicleId))||!Array.isArray(data.trip.points)||data.trip.points.length!==chosen.pointCount)fail('ROUTE_PREVIEW_MISMATCH');
    return data;
  }
  function remember(publicFields,record){
    const intent=Object.freeze(publicFields);intents.set(intent,{...record,phase:'ready',result:null});return intent;
  }
  async function prepareHide(input,tripId){
    const scope=scopeOf(input);if(!validTripId(tripId))fail('ROUTE_SCOPE_INVALID');
    const snapshot=await readList(scope),revision=snapshot.suppressionRevision,current=requireCurrent(scope,revision);
    if(current.snapshot.suppressionReviewRequired)fail('ROUTE_REVIEW_REQUIRED');
    const selected=current.trips.get(tripId);
    if(!selected)fail('ROUTE_NOT_VISIBLE');
    if(!selected.completed||selected.activityStatus!=='completed')fail('ROUTE_NOT_CONFIRMED_COMPLETE');
    await readDetail(scope,tripId,{suppressionRevision:revision});
    const issued=tick(),preview=await bound(tripPath(scope,tripId)+'/suppression-preview?range='+scope.range,{timeoutMs:20000});
    const still=requireCurrent(scope,revision);
    if(still.snapshot.suppressionReviewRequired||!sameSelection(selected,still.trips.get(tripId)))fail('ROUTE_PROJECTION_STALE');
    if(preview?.ok!==true||preview.eligibility!=='CONFIRMABLE'||preview.mutationEnabled!==true||
      preview.vehicleId!==scope.vehicleId||preview.tripId!==tripId||preview.range!==scope.range||
      preview.startedAt!==selected.startedAt||preview.endedAt!==selected.endedAt||preview.pointCount!==selected.pointCount||
      preview.activityStatus!=='completed'||!validHash(preview.proofRevision)||!validTime(preview.snapshotAt)||!validTime(preview.expiresAt))fail('ROUTE_PREVIEW_MISMATCH');
    const ttl=Date.parse(preview.expiresAt)-Date.parse(preview.snapshotAt);
    if(ttl<=0||ttl>300000)fail('ROUTE_PREVIEW_MISMATCH');
    live(issued,ttl);
    const id=makeId();if(!validUuid(id))fail('ROUTE_CLIENT_UNAVAILABLE');
    return remember({kind:'hide',vehicleId:scope.vehicleId,range:scope.range,tripId,startedAt:selected.startedAt,endedAt:selected.endedAt,
      pointCount:selected.pointCount,expiresAt:preview.expiresAt,suppressionRevision:revision},
      {kind:'hide',scope,tripId,selection:selected,revision,issued,ttl,id,path:tripPath(scope,tripId)+'/suppress',
       body:Object.freeze({range:scope.range,proofRevision:preview.proofRevision,idempotencyKey:id,confirmation:'SUPPRESS_ONE_ROUTE'})});
  }
  async function prepareRestore(input,suppressionId){
    const scope=scopeOf(input);if(!validUuid(suppressionId))fail('ROUTE_SCOPE_INVALID');
    const issued=tick(),snapshot=await readList(scope),revision=snapshot.suppressionRevision,current=requireCurrent(scope,revision);
    const item=current.entries.get(suppressionId);if(!item)fail('ROUTE_SUPPRESSION_NOT_FOUND');
    if(item.revision!=='1')fail('ROUTE_REVISION_CONFLICT');
    const ttl=60000;live(issued,ttl);
    return remember({kind:'restore',vehicleId:scope.vehicleId,range:scope.range,tripId:item.tripId,startedAt:item.startedAt,endedAt:item.endedAt,suppressionId,
      suppressionRevision:revision},{kind:'restore',scope,tripId:item.tripId,selection:item,revision,issued,ttl,id:suppressionId,
      path:base(scope)+'/trip-suppressions/'+encodeURIComponent(suppressionId)+'/restore',
      body:Object.freeze({expectedRevision:item.revision,confirmation:'RESTORE_ONE_ROUTE'})});
  }
  const lookup=intent=>{const record=intents.get(intent);if(!record)fail('ROUTE_INTENT_INVALID');return record;};
  function verifyFresh(record){
    live(record.issued,record.ttl);
    const current=requireCurrent(record.scope,record.revision);
    if(record.kind==='hide'){
      if(current.snapshot.suppressionReviewRequired||!sameSelection(record.selection,current.trips.get(record.tripId)))fail('ROUTE_PROJECTION_STALE');
    }else{
      const item=current.entries.get(record.id);
      if(!item||item.revision!==record.selection.revision||item.tripId!==record.tripId||
        item.startedAt!==record.selection.startedAt||item.endedAt!==record.selection.endedAt)fail('ROUTE_REVISION_CONFLICT');
    }
  }
  function parseAck(value,record){
    if(value?.ok!==true||value.id!==record.id||value.vehicleId!==record.scope.vehicleId||value.tripId!==record.tripId||
      typeof value.restored!=='boolean'||(value.restored?value.revision!=='2':value.revision!=='1')||
      (record.kind==='restore'&&!value.restored))fail('ROUTE_INVALID_RESPONSE');
    return Object.freeze({id:value.id,vehicleId:value.vehicleId,tripId:value.tripId,revision:value.revision,restored:value.restored,replayed:value.replayed===true});
  }
  async function refreshResult(record){
    let snapshot;
    try{snapshot=await readList(record.scope);}catch(e){
      if(authFailure(e))throw e;
      return {status:'confirmed_refresh_required',result:record.result,snapshot:null};
    }
    let current;try{current=requireCurrent(record.scope,snapshot.suppressionRevision);}catch{return {status:'confirmed_refresh_required',result:record.result,snapshot:null};}
    const visible=current.trips.has(record.tripId),active=current.entries.get(record.id);
    const another=[...current.entries.values()].some(entry=>entry.tripId===record.tripId);
    const visibility=record.result.restored?(visible&&!another?'restored':'restored_not_visible'):
      active&&!visible&&!snapshot.suppressionReviewRequired?'hidden':active&&snapshot.suppressionReviewRequired?'review':'changed';
    return {status:'confirmed',result:record.result,snapshot,visibility};
  }
  async function writeWithDeadline(record){
    let timer;
    try{
      // Do not abort or assume a POST failed: the server may commit even if
      // the client stops waiting. A later explicit same-key retry reconciles.
      const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(error('ROUTE_WRITE_TIMEOUT')),writeTimeoutMs);});
      return await Promise.race([bound(record.path,{method:'POST',body:record.body}),deadline]);
    }finally{clearTimeout(timer);}
  }
  async function perform(record,{afterUncertain=false}={}){
    record.phase='submitting';
    try{record.result=parseAck(await writeWithDeadline(record),record);}
    catch(e){
      if(authFailure(e)){record.phase='ended';throw e;}
      const code=safeCode(e);
      if(!afterUncertain&&e?.status===409&&['ROUTE_IDEMPOTENCY_CONFLICT','IDEMPOTENCY_CONFLICT'].includes(code)){
        record.phase='reconcile_required';latest.delete(scopeKey(record.scope));return {status:'reconcile_required',code};
      }
      // A retry can race an earlier POST whose result was never observed.
      // A conflict/limit/redirected gateway response is not proof that the
      // original command did not commit. Only exact acknowledgement is terminal
      // after uncertainty, even when a retry reports an idempotency collision.
      if(!afterUncertain&&staleFailure(e)){record.phase='stale';latest.delete(scopeKey(record.scope));return {status:code==='ROUTE_SUPPRESSION_LIMIT'?'limit_reached':'refresh_required',code};}
      record.phase='uncertain';latest.delete(scopeKey(record.scope));
      return {status:'uncertain',code:safeCode(e)};
    }
    record.phase='committed';latest.delete(scopeKey(record.scope));
    return refreshResult(record);
  }
  async function submit(intent,{confirmed=false}={}){
    const record=lookup(intent);if(confirmed!==true)fail('ROUTE_CONFIRMATION_REQUIRED');
    if(record.phase!=='ready')fail('ROUTE_INTENT_USED');
    try{await guard();}catch(e){if(record.phase==='ready')record.phase='stale';if(e&&typeof e==='object')e.notDispatched=true;throw e;}
    if(record.phase!=='ready')fail('ROUTE_INTENT_USED');
    try{verifyFresh(record);}catch(e){record.phase='stale';if(e&&typeof e==='object')e.notDispatched=true;throw e;}
    return perform(record);
  }
  // An ambiguous POST may already have committed. Retry only the original
  // explicitly confirmed command (same key/body, or same restore CAS), even
  // if its preview expired: central idempotency resolves prior commit, or
  // rejects stale/expired proof. Never mint a fresh key automatically.
  async function retry(intent,{confirmed=false}={}){
    const record=lookup(intent);if(confirmed!==true)fail('ROUTE_CONFIRMATION_REQUIRED');
    if(record.phase!=='uncertain')fail('ROUTE_RETRY_NOT_ALLOWED');
    await guard();if(record.phase!=='uncertain')fail('ROUTE_RETRY_NOT_ALLOWED');return perform(record,{afterUncertain:true});
  }
  // A conflict means this identifier is already associated with a different
  // request. Reconcile only the authoritative list/management state; never
  // re-POST it, mint another key, or claim the requested action succeeded.
  async function reconcile(intent){
    const record=lookup(intent),canReconcile=()=>['reconcile_required','reconciled'].includes(record.phase);
    if(!canReconcile())fail('ROUTE_RECONCILE_NOT_ALLOWED');
    await guard();if(!canReconcile())fail('ROUTE_RECONCILE_NOT_ALLOWED');
    record.phase='reconciling';
    try{
      const snapshot=await readList(record.scope);
      requireCurrent(record.scope,snapshot.suppressionRevision);
      record.phase='reconciled';return {status:'reconciled',snapshot};
    }catch(e){if(authFailure(e)){record.phase='ended';throw e;}record.phase='reconcile_required';return {status:'reconcile_required',code:'ROUTE_IDEMPOTENCY_CONFLICT'};}
  }
  async function refreshCommitted(intent){
    const record=lookup(intent);if(record.phase!=='committed')fail('ROUTE_REFRESH_NOT_ALLOWED');
    await guard();return refreshResult(record);
  }
  return Object.freeze({readList,readDetail,prepareHide,prepareRestore,submit,retry,reconcile,refreshCommitted});
}
