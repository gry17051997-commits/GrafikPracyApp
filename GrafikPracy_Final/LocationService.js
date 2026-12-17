import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TaskManager from 'expo-task-manager';
import * as Location from 'expo-location';
import {Platform, AppState} from 'react-native';
import {API_BASE_URL, apiPostGps} from './apiClient';
import {appendGpsQueueSegment,createGpsQueuePayload,normalizeGpsQueue,normalizeGpsQueueSegments,removeGpsQueueSegmentItem,shouldUpdateCurrentGps,GPS_QUEUE_MAX_ITEMS} from './gpsQueue';

export const LOCATION_TASK_NAME='grafik-pracy-vehicle-location-v2';
export const LOCATION_CONFIG_KEY='grafik-pracy-location-config-v2';
export const LOCATION_CURRENT_KEY='grafik-pracy-location-current-v2';
export const LOCATION_DEVICE_TOKEN_KEY='grafik-pracy-location-device-token-v1';
export const LOCATION_DIAGNOSTICS_KEY='grafik-pracy-location-diagnostics-v1';
export const LOCATION_QUEUE_KEY='grafik-pracy-location-queue-v1';
export const LOCATION_QUEUE_INDEX_KEY='grafik-pracy-location-queue-index-v2';
const LOCATION_QUEUE_SEGMENT_PREFIX='grafik-pracy-location-queue-segment-v2-';
const LOCATION_QUEUE_RECOVERY_PREFIX='grafik-pracy-location-queue-recovery-v2-';
const LOCATION_OPTIONS_VERSION=3;

export const normalizeVehicleId=value=>String(value||'').trim().toUpperCase().replace(/[^A-Z0-9ĄĆĘŁŃÓŚŹŻ]+/gi,'_').slice(0,40)||'SLUZBOWY';

const getConfig=async()=>{try{const raw=await AsyncStorage.getItem(LOCATION_CONFIG_KEY);return raw?JSON.parse(raw):{};}catch{return{};}};
export const getLocationDeviceToken=()=>AsyncStorage.getItem(LOCATION_DEVICE_TOKEN_KEY);
export const getLocationDiagnostics=async()=>{try{const raw=await AsyncStorage.getItem(LOCATION_DIAGNOSTICS_KEY);return raw?JSON.parse(raw):{};}catch{return{};}};
const patchDiagnostics=async patch=>{try{const old=await getLocationDiagnostics();await AsyncStorage.setItem(LOCATION_DIAGNOSTICS_KEY,JSON.stringify({...old,...patch}));}catch(error){console.log('LOCATION_DIAGNOSTICS_WRITE_ERROR',error?.message||error);}};
export const setLocationDeviceToken=async token=>{const value=String(token||'').trim();if(value)await AsyncStorage.setItem(LOCATION_DEVICE_TOKEN_KEY,value);else await AsyncStorage.removeItem(LOCATION_DEVICE_TOKEN_KEY);return value;};

const distanceMeters=(a,b)=>{if(!a||!b)return Infinity;const R=6371000,p1=a.latitude*Math.PI/180,p2=b.latitude*Math.PI/180,dp=(b.latitude-a.latitude)*Math.PI/180,dl=(b.longitude-a.longitude)*Math.PI/180,x=Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;return 2*R*Math.atan2(Math.sqrt(x),Math.sqrt(1-x));};

const getDeviceAssignment=async token=>{
  if(!API_BASE_URL||!token)throw new Error('GPS_DEVICE_CONFIGURATION_MISSING');
  let response;
  try{
    response=await fetch(API_BASE_URL+'/gps/device',{headers:{'X-Device-Token':token}});
  }catch(error){
    // Błąd sieci/API nie jest dowodem, że urządzenie utraciło przypisanie.
    // Nie wolno z jego powodu zatrzymywać działającego foreground service.
    throw new Error('GPS_ASSIGNMENT_NETWORK_ERROR: '+String(error?.message||error));
  }
  if(response.status===401||response.status===404)return null;
  if(!response.ok)throw new Error('GPS_ASSIGNMENT_HTTP_'+response.status);
  let assignment;
  try{assignment=await response.json();}catch{throw new Error('GPS_ASSIGNMENT_INVALID_RESPONSE');}
  if(!assignment?.vehicleId)return null;
  return assignment;
};

const LOCATION_OPTIONS={
  accuracy:Location.Accuracy.High,
  timeInterval:10000,
  distanceInterval:0,
  deferredUpdatesInterval:0,
  deferredUpdatesDistance:0,
  pausesUpdatesAutomatically:false,
  showsBackgroundLocationIndicator:true,
  foregroundService:{
    notificationTitle:'Grafik Pracy • GPS aktywny',
    notificationBody:'Lokalizacja auta jest udostępniana również przy zablokowanym ekranie.',
    notificationColor:'#467ff1',
    killServiceOnDestroy:false
  }
};

const segmentStorageKey=id=>LOCATION_QUEUE_SEGMENT_PREFIX+id;
const recoveryStorageKey=()=>LOCATION_QUEUE_RECOVERY_PREFIX+Date.now()+'-'+Math.random().toString(36).slice(2,8);

async function preserveQueueRaw(raw,reason){
  if(typeof raw!=='string')return;
  const key=recoveryStorageKey();
  await AsyncStorage.setItem(key,raw);
  await patchDiagnostics({gpsQueueRecoveryBackupKey:key,gpsQueueRecoveryReason:reason,gpsQueueRecoveryAt:Date.now()});
}

async function getLocationQueueSegments(){
  const keys=await AsyncStorage.getAllKeys();
  const segmentKeys=keys.filter(key=>key.startsWith(LOCATION_QUEUE_SEGMENT_PREFIX)).sort();
  const indexRaw=await AsyncStorage.getItem(LOCATION_QUEUE_INDEX_KEY);
  let indexedIds=[];
  let indexValid=false;
  if(indexRaw){
    try{
      const index=JSON.parse(indexRaw);
      if(index?.version!==2||!Array.isArray(index.segmentIds)||index.segmentIds.some(id=>typeof id!=='string'))throw new Error('GPS_QUEUE_INDEX_INVALID');
      indexedIds=index.segmentIds;
      indexValid=true;
    }catch(error){
      await preserveQueueRaw(indexRaw,String(error?.message||error));
    }
  }

  const allIds=[...new Set([...indexedIds,...segmentKeys.map(key=>key.slice(LOCATION_QUEUE_SEGMENT_PREFIX.length))])].sort();
  let segments=[];
  for(const id of allIds){
    const raw=await AsyncStorage.getItem(segmentStorageKey(id));
    if(raw===null)continue;
    let items;
    try{items=normalizeGpsQueue(JSON.parse(raw));}
    catch(error){
      await preserveQueueRaw(raw,'GPS_QUEUE_SEGMENT_INVALID_'+id);
      throw new Error('GPS_QUEUE_SEGMENT_RECOVERY_REQUIRED_'+id);
    }
    if(items.length)segments.push({id,items});
  }

  const legacyRaw=await AsyncStorage.getItem(LOCATION_QUEUE_KEY);
  const indexedSegmentsMissing=indexValid&&indexedIds.some(id=>!segments.some(segment=>segment.id===id));
  if(indexedSegmentsMissing&&legacyRaw===null){
    const missingIds=indexedIds.filter(id=>!segments.some(segment=>segment.id===id));
    await patchDiagnostics({gpsQueueMissingSegments:missingIds,gpsQueueMissingSegmentsAt:Date.now()});
    throw new Error('GPS_QUEUE_INDEX_REFERENCES_MISSING_SEGMENTS');
  }
  if(legacyRaw!==null&&(!indexValid||indexedSegmentsMissing)){
    let legacyItems;
    try{legacyItems=normalizeGpsQueue(JSON.parse(legacyRaw));}
    catch(error){
      await preserveQueueRaw(legacyRaw,'GPS_QUEUE_LEGACY_INVALID');
      throw new Error('GPS_QUEUE_LEGACY_RECOVERY_REQUIRED');
    }
    const existingIds=new Set(segments.flatMap(segment=>segment.items.map(item=>item.pointId)));
    const existingSegmentIds=new Set(segments.map(segment=>segment.id));
    const missingItems=legacyItems.filter(item=>!existingIds.has(item.pointId));
    let next=segments;
    if(missingItems.length&&indexValid&&indexedSegmentsMissing){
      let offset=0;
      for(const missingId of indexedIds.filter(id=>!existingSegmentIds.has(id))){
        if(offset>=missingItems.length)break;
        const chunk=missingItems.slice(offset,offset+GPS_QUEUE_MAX_ITEMS);
        next.push({id:missingId,items:chunk});
        offset+=chunk.length;
      }
      const remaining=missingItems.slice(offset);
      if(remaining.length){
        const nextNumber=next.reduce((max,segment)=>{
          const match=/^(\\d+)$/.exec(segment.id);
          return match?Math.max(max,Number(match[1])):max;
        },0)+1;
        next.push({id:String(nextNumber).padStart(8,'0'),items:remaining});
      }
    }else if(missingItems.length){
      next.push({id:'00000000',items:missingItems});
    }
    next.sort((a,b)=>a.id.localeCompare(b.id));
    for(const segment of next){
      await AsyncStorage.setItem(segmentStorageKey(segment.id),JSON.stringify(segment.items));
    }
    await AsyncStorage.setItem(LOCATION_QUEUE_INDEX_KEY,JSON.stringify({version:2,segmentIds:next.map(segment=>segment.id)}));
    await AsyncStorage.removeItem(LOCATION_QUEUE_KEY);
    segments=next;
  }else if(legacyRaw!==null&&indexValid){
    await AsyncStorage.removeItem(LOCATION_QUEUE_KEY);
  }
  const actualIds=segments.map(segment=>segment.id);
  if(!indexValid||JSON.stringify(indexedIds)!==JSON.stringify(actualIds)){
    await AsyncStorage.setItem(LOCATION_QUEUE_INDEX_KEY,JSON.stringify({version:2,segmentIds:actualIds}));
  }

  const total=segments.reduce((sum,segment)=>sum+segment.items.length,0);
  return {segments,total};
}

async function persistLocationQueueSegments(segments,previousSegments=[]){
  const normalized=normalizeGpsQueueSegments(segments);
  const previous=normalizeGpsQueueSegments(previousSegments);
  const previousById=new Map(previous.map(segment=>[segment.id,segment]));
  const activeIds=new Set(normalized.map(segment=>segment.id));
  for(const segment of normalized){
    const old=previousById.get(segment.id);
    if(!old||JSON.stringify(old.items)!==JSON.stringify(segment.items)){
      await AsyncStorage.setItem(segmentStorageKey(segment.id),JSON.stringify(segment.items));
    }
  }
  const previousIds=previous.map(segment=>segment.id);
  const nextIds=normalized.map(segment=>segment.id);
  if(JSON.stringify(previousIds)!==JSON.stringify(nextIds)){
    await AsyncStorage.setItem(LOCATION_QUEUE_INDEX_KEY,JSON.stringify({version:2,segmentIds:nextIds}));
  }
  for(const segment of previous){
    if(!activeIds.has(segment.id))await AsyncStorage.removeItem(segmentStorageKey(segment.id));
  }
  await patchDiagnostics({
    gpsQueueLength:normalized.reduce((sum,segment)=>sum+segment.items.length,0),
    gpsQueueSegmentCount:normalized.length,
    gpsQueueOldestAt:Number(normalized[0]?.items[0]?.observedAt)||null,
    gpsQueueActiveSegmentItems:normalized[normalized.length-1]?.items.length||0
  });
}

async function updateLocalCurrentLocation(payload,result,cfg){
  const assignedVehicleId=normalizeVehicleId(result.vehicleId||result.registration||cfg.vehicleId);
  let previous=null;
  try{const raw=await AsyncStorage.getItem(LOCATION_CURRENT_KEY);previous=raw?JSON.parse(raw):null;}catch{}
  if(!shouldUpdateCurrentGps(previous,payload))return;
  const now=Date.now();
  const local={...payload,vehicleId:assignedVehicleId,registration:result.registration||cfg.registration||'',receivedAt:now};
  const moved=previous?distanceMeters(previous,payload):Infinity;
  const historyAt=Number(previous?.historyAt||0);
  local.historyAt=!previous||moved>=80||now-historyAt>=120000?now:historyAt;
  await AsyncStorage.setItem(LOCATION_CURRENT_KEY,JSON.stringify(local));
  await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...cfg,enabled:true,vehicleId:assignedVehicleId,registration:local.registration}));
}

async function flushLocationQueueInternal(cfg,deviceToken){
  let state=await getLocationQueueSegments();
  while(state.total){
    const item=state.segments[0].items[0];
    let result=null,lastError=null;
    for(let attempt=0;attempt<3;attempt++){
      try{
        result=await apiPostGps(item,deviceToken);
        lastError=null;
        break;
      }catch(error){
        lastError=error;
        if(attempt<2)await new Promise(resolve=>setTimeout(resolve,750*(attempt+1)));
      }
    }
    if(!result){
      const message=String(lastError?.message||lastError||'unknown');
      await patchDiagnostics({lastUploadError:message.slice(0,240),lastUploadErrorAt:Date.now(),gpsQueueLength:state.total,gpsQueueOldestAt:Number(item?.observedAt)||null});
      console.log('LOCATION_API_WRITE_ERROR_AFTER_RETRIES',message);
      return false;
    }
    const removed=removeGpsQueueSegmentItem(state.segments,item.pointId);
    if(!removed.removed)throw new Error('GPS_QUEUE_ACK_ITEM_NOT_FOUND');
    await persistLocationQueueSegments(removed.segments,state.segments);
    state=await getLocationQueueSegments();
    await patchDiagnostics({lastUploadAt:Date.now(),lastUploadError:null,lastUploadErrorAt:null});
    try{
      await updateLocalCurrentLocation(item,result,cfg);
    }catch(error){
      const message=String(error?.message||error||'unknown');
      await patchDiagnostics({lastLocalSaveError:message.slice(0,240),lastLocalSaveErrorAt:Date.now()});
      console.log('LOCATION_LOCAL_SAVE_ERROR',message);
    }
  }
  return true;
}

let saveQueue=Promise.resolve();
async function saveLocationInternal(location){
  if(!location?.coords||!API_BASE_URL)return;
  const cfg=await getConfig();
  if(cfg.enabled!==true)return;
  const deviceToken=await getLocationDeviceToken();
  if(!deviceToken)return;
  const payload=createGpsQueuePayload(location);
  if(!payload)return;
  try{
    const state=await getLocationQueueSegments();
    const appended=appendGpsQueueSegment(state.segments,payload);
    if(appended.segmentLimitReached){
      await patchDiagnostics({gpsQueueSegmentLimitReached:true,gpsQueueSegmentLimitReachedAt:Date.now(),gpsQueueLength:state.total,gpsQueueSegmentCount:state.segments.length});
      return;
    }
    if(appended.accepted)await persistLocationQueueSegments(appended.segments,state.segments);
    await patchDiagnostics({
      gpsQueueCapacityReached:false,
      gpsQueueSegmentLimitReached:false,
      lastQueuedPointAt:appended.accepted?payload.observedAt:null
    });
  }catch(error){
    const message=String(error?.message||error||'unknown');
    await patchDiagnostics({gpsQueueStorageError:message.slice(0,240),gpsQueueStorageErrorAt:Date.now()});
    console.log('LOCATION_QUEUE_STORAGE_ERROR',message);
    return;
  }
  try{
    await flushLocationQueueInternal(cfg,deviceToken);
  }catch(error){
    const message=String(error?.message||error||'unknown');
    await patchDiagnostics({gpsQueueFlushError:message.slice(0,240),gpsQueueFlushErrorAt:Date.now()});
    return;
  }
}
function saveLocation(location){const run=saveQueue.then(()=>saveLocationInternal(location));saveQueue=run.catch(()=>{});return run;}

// Background tasks are native-only. Avoid calling TaskManager APIs in web builds.
if(Platform.OS!=='web'&&!TaskManager.isTaskDefined(LOCATION_TASK_NAME)){
  TaskManager.defineTask(LOCATION_TASK_NAME,async({data,error})=>{
    if(error){
      await patchDiagnostics({lastTaskError:String(error.message||error).slice(0,240),lastTaskErrorAt:Date.now()});
      return;
    }
    if(!data?.locations?.length)return;
    for(const location of data.locations){
      const coords=location?.coords||{};
      await patchDiagnostics({lastTaskAt:Date.now(),lastTaskError:null,lastTaskErrorAt:null,lastLocalLatitude:Number(coords.latitude)||null,lastLocalLongitude:Number(coords.longitude)||null,lastLocalObservedAt:Number(location.timestamp)||Date.now()});
      await saveLocation(location);
    }
  });
}

export async function saveVehicleLocationAssignment(registration){
  const reg=String(registration||'').trim().toUpperCase();
  if(!reg)throw new Error('Brak numeru rejestracyjnego.');
  const old=await getConfig();
  await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...old,vehicleId:normalizeVehicleId(reg),registration:reg}));
  return {ok:true,vehicleId:normalizeVehicleId(reg),registration:reg};
}

export async function startVehicleLocationTracking({vehicleId,registration}={}){
  if(Platform.OS==='web')return {ok:false,reason:'web'};
  if(AppState.currentState!=='active')return {ok:false,reason:'app-not-active'};
  if(!API_BASE_URL)return {ok:false,reason:'api-not-configured'};
  const token=await getLocationDeviceToken();
  if(!token)return {ok:false,reason:'device-token-missing'};
  const assignment=await getDeviceAssignment(token);
  if(!assignment?.vehicleId)return {ok:false,reason:'device-not-assigned'};
  // Centralne przypisanie z API jest jedynym źródłem prawdy.
  // Lokalnie zapisany numer auta może być nieaktualny po zmianie przypisania
  // przez administratora, dlatego nie blokujemy startu GPS porównaniem z cache.
  const fg=await Location.requestForegroundPermissionsAsync();
  if(fg.status!=='granted')return {ok:false,reason:'foreground-permission'};
  if(!(await Location.hasServicesEnabledAsync()))return {ok:false,reason:'location-services-disabled'};
  const bg=await Location.requestBackgroundPermissionsAsync();
  if(bg.status!=='granted')return {ok:false,reason:'background-permission'};
  const old=await getConfig();
  await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...old,enabled:true,optionsVersion:LOCATION_OPTIONS_VERSION,vehicleId:normalizeVehicleId(assignment.vehicleId),registration:assignment.registration||registration||''}));
  const alreadyRunning=await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  if(alreadyRunning && old.optionsVersion!==LOCATION_OPTIONS_VERSION){
    await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
  }
  if(!alreadyRunning || old.optionsVersion!==LOCATION_OPTIONS_VERSION){
    await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME,LOCATION_OPTIONS);
  }
  try{await saveLocation(await Location.getCurrentPositionAsync({accuracy:Location.Accuracy.Highest,mayShowUserSettingsDialog:true}));}catch(e){console.log('LOCATION_INITIAL_FIX_ERROR',e);}
  return {ok:true,vehicleId:assignment.vehicleId,registration:assignment.registration||''};
}

export async function stopVehicleLocationTracking(){
  if(Platform.OS!=='web'&&await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME))await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
  const old=await getConfig();
  await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...old,enabled:false}));
  await AsyncStorage.removeItem(LOCATION_CURRENT_KEY);
}

export async function ensureVehicleLocationTracking(){
  if(Platform.OS==='web'||!API_BASE_URL)return {ok:false,reason:'unsupported'};
  // Funkcja może być wywołana przy wznowieniu aplikacji. Nie zatrzymuj ani nie
  // uznawaj działającego nadajnika za wyłączony tylko dlatego, że ekran był zablokowany.
  const cfg=await getConfig();
  if(cfg.enabled!==true)return {ok:false,reason:'disabled'};
  const token=await getLocationDeviceToken();
  if(!token)return {ok:false,reason:'device-token-missing'};
  const assignment=await getDeviceAssignment(token);
  if(!assignment?.vehicleId){await stopVehicleLocationTracking();return {ok:false,reason:'device-not-assigned'};}
  const fg=await Location.getForegroundPermissionsAsync(),bg=await Location.getBackgroundPermissionsAsync();
  if(fg.status!=='granted'||bg.status!=='granted')return {ok:false,reason:'permission'};
  if(!(await Location.hasServicesEnabledAsync()))return {ok:false,reason:'location-services-disabled'};
  let running=await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  let restarted=false;
  if(running && Number(cfg.optionsVersion||0)!==LOCATION_OPTIONS_VERSION){
    await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
    running=false;
  }
  if(!running){
    await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME,LOCATION_OPTIONS);
    restarted=true;
  }
  if(!running || Number(cfg.optionsVersion||0)!==LOCATION_OPTIONS_VERSION){
    await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...cfg,enabled:true,optionsVersion:LOCATION_OPTIONS_VERSION,vehicleId:normalizeVehicleId(assignment.vehicleId),registration:assignment.registration||cfg.registration||''}));
  }
  try{await saveLocation(await Location.getCurrentPositionAsync({accuracy:Location.Accuracy.High}));}catch(e){console.log('LOCATION_REFRESH_ERROR',e);}
  return {ok:true,restarted,vehicleId:assignment.vehicleId,registration:assignment.registration||''};
}

export async function getVehicleLocationConfig(){
  const cfg=await getConfig();
  const token=await getLocationDeviceToken();
  if(token&&API_BASE_URL){try{const assignment=await getDeviceAssignment(token);if(assignment)return {...cfg,vehicleId:normalizeVehicleId(assignment.vehicleId),registration:assignment.registration||'',enabled:cfg.enabled===true};}catch{}}
  return cfg;
}
