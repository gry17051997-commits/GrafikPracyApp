import {activityClock,captureActivityEvidence,activityStatusLabel} from './tripActivityStatus.mjs';
import {readTripTiming,formatTimingMs,formatTripPeriod,aggregateTripTiming,formatRecognizedDistance} from './tripTimingEvidence.mjs';
import {validTripStops} from './validTripStops.js';
import {tripGoogleMapsUrl} from './tripGoogleMapsUrl.js';
import TripStops from './TripStops';
import React, {useEffect, useRef, useState} from 'react';
import {AppState, Linking, Modal, Platform, ScrollView, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {WebView} from 'react-native-webview';
import * as FileSystem from 'expo-file-system/legacy';
import {formatVisibleTripHistoryCsv,saveVisibleTripHistoryFile} from './visibleTripHistoryExport.mjs';
import {apiGetGpsTripHistoryView,assertCurrentRouteProjection,acceptHiddenRouteProjection,apiGetGpsTrip,apiPatchGpsPoint} from './apiClient';
import {isProjectionFailure,isAuthoritativeHiddenRouteError,projectionErrorMessage,projectionNotices} from './routeProjectionContract.mjs';

import {getTripWarehouseRoute, getWarehouseLocations} from './warehouseLocations';

const MAPTILER_KEY = process.env.EXPO_PUBLIC_MAPTILER_KEY || '';
// Two normal 30s refresh intervals at most; charge request time and picker suspension.
const EXPORT_FRESH_MS=60000;
const exportEvidenceFresh=(started,now=activityClock())=>{
  const wall=now.wall-started?.wall,mono=now.mono-started?.mono;
  return Number.isFinite(started?.wall)&&Number.isFinite(started?.mono)&&Number.isFinite(now.wall)&&Number.isFinite(now.mono)&&
    wall>=0&&mono>=0&&Math.max(wall,mono)<EXPORT_FRESH_MS;
};

const paletteTripColor = id => ['#2d7cff','#f97316','#a855f7','#14b8a6','#eab308','#ec4899','#22c55e','#ef4444'][[...String(id)].reduce((sum,ch)=>sum+ch.charCodeAt(0),0)%8];
const formatDistanceKm=value=>Number.isFinite(value)&&value>=0?value.toFixed(1)+' km':'brak danych';
const formatAverage=value=>Number.isFinite(value)?value.toFixed(1)+' km/h':'brak danych';
const tripMapHtml = (points, routeId = '', matchedSegments = [], assignedColor = '#2d7cff', warehouseGeo = {}, stops = []) => {
  const cleanPoints = (points || []).filter(p => {
    const lat=Number(p.latitude),lon=Number(p.longitude);
    const stamp=p.observedAt||p.observed_at;
    return Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180
      && Number.isFinite(Date.parse(stamp))
      && !(p.accuracy!=null&&Number.isFinite(Number(p.accuracy))&&Number(p.accuracy)>100);
  }).slice().sort((a,b)=>Date.parse(a.observedAt||a.observed_at)-Date.parse(b.observedAt||b.observed_at));
  const coords=cleanPoints.map(p=>[Number(p.latitude),Number(p.longitude)]);
  const matched=(Array.isArray(matchedSegments)?matchedSegments:[]).map(segment=>
    (Array.isArray(segment)?segment:segment?.points||[])
      .filter(p=>Array.isArray(p)&&Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1]))&&Math.abs(Number(p[0]))<=90&&Math.abs(Number(p[1]))<=180)
      .map(p=>[Number(p[0]),Number(p[1])])
  ).filter(segment=>segment.length>1);
  const segments=matched.length?matched:(coords.length>1?[coords]:[]);
  const warehouses=getWarehouseLocations(warehouseGeo).map(w=>({name:w.name,latitude:Number(w.latitude),longitude:Number(w.longitude)}))
    .filter(w=>Number.isFinite(w.latitude)&&Number.isFinite(w.longitude));
  const markers=validTripStops(stops).map((s,i)=>[s.latitude,s.longitude,i+1]);
  const payload=JSON.stringify({segments,warehouses,markers,color:assignedColor}).replace(/</g,'\\u003c');
  const script=[
    '(()=>{const data=',payload,';const root=document.getElementById("map");',
    'const W=Math.max(280,root.clientWidth||320),H=Math.max(220,root.clientHeight||260),tile=256;',
    'const all=data.segments.flat().concat(data.markers);const bounds=all.length?all:data.warehouses.map(w=>[w.latitude,w.longitude]);',
    'const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));',
    'const project=(lat,lon,z)=>{const n=Math.pow(2,z);const x=(lon+180)/360*n*tile;const s=Math.sin(clamp(lat,-85.05112878,85.05112878)*Math.PI/180);const y=(0.5-Math.log((1+s)/(1-s))/(4*Math.PI))*n*tile;return [x,y];};',
    'let z=7,cx=51,cy=16.8;',
    'if(bounds.length){const lats=bounds.map(p=>p[0]),lons=bounds.map(p=>p[1]);cx=(Math.min(...lats)+Math.max(...lats))/2;cy=(Math.min(...lons)+Math.max(...lons))/2;',
    'for(let test=18;test>=3;test--){const pts=bounds.map(p=>project(p[0],p[1],test));const dx=Math.max(...pts.map(p=>p[0]))-Math.min(...pts.map(p=>p[0]));const dy=Math.max(...pts.map(p=>p[1]))-Math.min(...pts.map(p=>p[1]));if(dx<=W-72&&dy<=H-72){z=test;break;}}}',
    'const center=project(cx,cy,z),left=center[0]-W/2,top=center[1]-H/2;',
    'const minX=Math.floor(left/tile),maxX=Math.floor((left+W)/tile),minY=Math.floor(top/tile),maxY=Math.floor((top+H)/tile),n=Math.pow(2,z);',
    'root.innerHTML="";root.style.position="relative";root.style.overflow="hidden";root.style.background="#182333";',
    'const tiles=document.createElement("div");tiles.style.cssText="position:absolute;inset:0;overflow:hidden";root.appendChild(tiles);',
    'const sources=["https://tile.openstreetmap.org/{z}/{x}/{y}.png","https://tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png"];',
    'for(let x=minX;x<=maxX;x++)for(let y=minY;y<=maxY;y++){if(y<0||y>=n)continue;const img=document.createElement("img");img.alt="";img.draggable=false;img.style.cssText="position:absolute;width:256px;height:256px;max-width:none;left:"+(x*tile-left)+"px;top:"+(y*tile-top)+"px";let source=0;const setSource=()=>{img.src=sources[source].replace("{z}",z).replace("{x}",((x%n)+n)%n).replace("{y}",y)};img.onerror=()=>{if(source<sources.length-1){source++;setSource()}else img.style.display="none"};setSource();tiles.appendChild(img)}',
    'const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("viewBox","0 0 "+W+" "+H);svg.setAttribute("width","100%");svg.setAttribute("height","100%");svg.style.cssText="position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none";root.appendChild(svg);',
    'const xy=p=>{const q=project(p[0],p[1],z);return [q[0]-left,q[1]-top]};',
    'data.segments.forEach(segment=>{if(segment.length<2)return;const points=segment.map(p=>xy(p).join(",")).join(" ");const casing=document.createElementNS(svg.namespaceURI,"polyline");casing.setAttribute("points",points);casing.setAttribute("fill","none");casing.setAttribute("stroke","#ffffff");casing.setAttribute("stroke-opacity","0.72");casing.setAttribute("stroke-width","4.2");casing.setAttribute("stroke-linecap","round");casing.setAttribute("stroke-linejoin","round");casing.setAttribute("vector-effect","non-scaling-stroke");svg.appendChild(casing);const path=document.createElementNS(svg.namespaceURI,"polyline");path.setAttribute("points",points);path.setAttribute("fill","none");path.setAttribute("stroke",data.color||"#64748b");path.setAttribute("stroke-width","2.4");path.setAttribute("stroke-linecap","round");path.setAttribute("stroke-linejoin","round");path.setAttribute("vector-effect","non-scaling-stroke");svg.appendChild(path);});',
    'if(data.segments.length){const first=data.segments[0][0],last=data.segments[data.segments.length-1].slice(-1)[0];[[first,"#22c55e"],[last,"#ef4444"]].forEach(item=>{const p=xy(item[0]),dot=document.createElementNS(svg.namespaceURI,"circle");dot.setAttribute("cx",p[0]);dot.setAttribute("cy",p[1]);dot.setAttribute("r","5.5");dot.setAttribute("fill",item[1]);dot.setAttribute("stroke","#fff");dot.setAttribute("stroke-width","2");svg.appendChild(dot)});}',
    'data.warehouses.forEach(w=>{const p=xy([w.latitude,w.longitude]),dot=document.createElementNS(svg.namespaceURI,"circle");dot.setAttribute("cx",p[0]);dot.setAttribute("cy",p[1]);dot.setAttribute("r","4");dot.setAttribute("fill","#f59e0b");dot.setAttribute("stroke","#fff");dot.setAttribute("stroke-width","2");svg.appendChild(dot)});',
    'data.markers.forEach(m=>{const p=xy(m),badge=document.createElement("div");badge.textContent=String(m[2]);badge.title="Postój "+m[2];badge.style.cssText="position:absolute;transform:translate(-50%,-50%);background:#fcd34d;color:#0f172a;border:2px solid #0f172a;border-radius:20px;min-width:22px;text-align:center;font:bold 14px/22px sans-serif;left:"+p[0]+"px;top:"+p[1]+"px";root.appendChild(badge)});',
    'const attribution=document.createElement("div");attribution.textContent="© OpenStreetMap contributors";attribution.style.cssText="position:absolute;right:3px;bottom:2px;padding:2px 4px;background:rgba(255,255,255,.82);color:#222;font:10px sans-serif;border-radius:3px";root.appendChild(attribution);',
    'if(!data.segments.length){const note=document.createElement("div");note.textContent="Brak poprawnych punktów GPS dla tego przejazdu";note.style.cssText="position:absolute;left:8px;top:8px;padding:6px 8px;background:rgba(15,23,42,.86);color:#fff;font:12px sans-serif;border-radius:5px";root.appendChild(note)}',
    '})();'
  ].join('');
  return '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=3,user-scalable=yes"><style>html,body,#map{height:100%;width:100%;min-height:100%;margin:0;padding:0;overflow:hidden;background:#182333}*{box-sizing:border-box}</style></head><body><div id="map"></div><script>'+script+'</script></body></html>';
};

function ActivityStatusText({trip,allowRecent=true,listTrip,style}){
  const [,tick]=useState(0);
  useEffect(()=>{
    if(trip?.activityStatus!=='recent_open')return;
    const update=()=>tick(value=>value+1);
    const timer=setInterval(update,1000);
    const subscription=AppState?.addEventListener?.('change',state=>{if(state==='active')update();});
    return ()=>{clearInterval(timer);subscription?.remove?.();};
  },[trip]);
  return <Text style={style}>{activityStatusLabel(trip,activityClock(),allowRecent,listTrip)}</Text>;
}

export default function TripHistoryPanel({vehicleId,initialTripId='',personColors={P:'#4f8cff',M:'#8f6cff',L:'#35c98a'},shiftTimes={},warehouseGeo={}}) {
  const [tripRows, setTrips] = useState([]);
  const tripContextRef = useRef(0);
  const detailMapRef=useRef(null);
  const [historyRange,setHistoryRange] = useState('recent');
  const contextKey=JSON.stringify([vehicleId,historyRange]);
  const currentKeyRef=useRef(contextKey);
  currentKeyRef.current=contextKey;
  const [loadedKey,setLoadedKey]=useState(contextKey);
  const [historyErrorRow,setHistoryError]=useState('');
  const [projectionRow,setProjection]=useState(null);
  let cachedProjectionRetired=false;
  if(loadedKey===contextKey&&projectionRow?.contextKey===contextKey){
    try{assertCurrentRouteProjection(projectionRow.view);}catch{cachedProjectionRetired=true;}
  }
  const hasHistory=loadedKey===contextKey&&!cachedProjectionRetired;
  const trips=hasHistory?tripRows:[];
  const historyError=historyErrorRow||(cachedProjectionRetired?'Potwierdzono nowy tryb historii. Odśwież historię, aby pobrać aktualną listę.':'');
  const projection=hasHistory&&!historyError&&projectionRow?.contextKey===contextKey?projectionRow.view:null;
  const routeProjectionNotices=projectionNotices(projection);
  const visibleProjectionRef=useRef(null);
  const requestedDetailIdRef=useRef(null);
  const detailProjectionRef=useRef(null);
  const loaderRef=useRef(null);
  const detailSequenceRef=useRef(0);
  const authorizationEpochRef=useRef(0);
  const accessDeniedRef=useRef(false);
  const exportRevisionRef=useRef(0);
  const exportEvidenceRef=useRef(null);
  const [,setExportPending]=useState(false);
  const exportViewRef=useRef(null);
  const exportBusyRef=useRef(false);
  const exportAliveRef=useRef(true);
  const [exportBusy,setExportBusy]=useState(false);
  const [exportNotice,setExportNotice]=useState(null);
  useEffect(()=>{exportAliveRef.current=true;return()=>{exportAliveRef.current=false;};},[]);
  const [selectedRow, setSelected] = useState(null);
  const [detailKey,setDetailKey]=useState(contextKey);
  let selected=detailKey===contextKey?selectedRow:null;
  if(selected){try{assertCurrentRouteProjection(detailProjectionRef.current);}catch{selected=null;}}
  const [pointRow, setSelectedPoint] = useState(null);
  const selectedPoint=selected?pointRow:null;
  const [editRow,setEditRow]=useState(null);
  const editRowRef=useRef(null);
  const setEditPoint=value=>{
    const next=typeof value==='function'?value(editRowRef.current):value;
    editRowRef.current=next;setEditRow(next);
  };
  const editPoint=selected?editRow:null;
  const [editError,setEditError]=useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [matchedSegments, setMatchedSegments] = useState([]);
  const [matchingStatus, setMatchingStatus] = useState('');
  const [routeLinkError,setRouteLinkError]=useState('');
  const [driverFilter,setDriverFilter]=useState('all');
  const [periodFilter,setPeriodFilter]=useState('all');
  const [dateFilter,setDateFilter]=useState('');
  const [shiftFilter,setShiftFilter]=useState('all');
  const routeForTrip=trip=>getTripWarehouseRoute(trip,warehouseGeo);
  const closeDetail=()=>{
    detailSequenceRef.current++;requestedDetailIdRef.current=null;detailProjectionRef.current=null;
    setLoading(false);setSelected(null);setSelectedPoint(null);setEditPoint(null);
    setEditError('');setMatchedSegments([]);setMatchingStatus('');setRouteLinkError('');
  };
  const isAccessDenied=e=>e?.status===401||e?.status===403;
  // Invalidate every response started under the revoked authorization, not just the detail request.
  const invalidateAccess=()=>{
    authorizationEpochRef.current++;
    accessDeniedRef.current=true;
    exportEvidenceRef.current=null;exportRevisionRef.current++;setExportPending(false);
    visibleProjectionRef.current=null;setProjection(null);
    setTrips([]);setLoadedKey(null);setRefreshing(false);closeDetail();setError('');
    setHistoryError('Brak dostępu do historii tras.');
  };
  const invalidateProjection=e=>{
    authorizationEpochRef.current++;accessDeniedRef.current=false;
    exportEvidenceRef.current=null;exportRevisionRef.current++;setExportPending(false);
    visibleProjectionRef.current=null;setProjection(null);setTrips([]);setLoadedKey(null);setRefreshing(false);closeDetail();setError('');
    setHistoryError(projectionErrorMessage(e));
  };
  const isHiddenDetail=e=>isAuthoritativeHiddenRouteError(e);
  const isMalformedHidden=e=>e?.status===410&&(e.code??e.message)==='TRIP_HIDDEN'&&!isHiddenDetail(e);
  const invalidateHiddenHistory=async e=>{
    // A genuine current hidden response is authoritative suppression proof,
    // even when the previous list was legacy. Memory becomes sticky before
    // storage I/O; no cached export survives while proof is being persisted.
    const recording=acceptHiddenRouteProjection(e);
    const epoch=++authorizationEpochRef.current;
    const context=tripContextRef.current;
    exportEvidenceRef.current=null;exportRevisionRef.current++;setExportPending(false);
    setRefreshing(false);closeDetail();setError('Trasa nie jest już widoczna w historii.');
    setHistoryError('Widoczność trasy uległa zmianie. Odśwież historię, aby pobrać aktualną listę.');
    try{await recording;}catch(error){
      if(epoch===authorizationEpochRef.current&&context===tripContextRef.current&&contextKey===currentKeyRef.current)
        setHistoryError(projectionErrorMessage(error));
    }
  };
  const acceptVerifiedDetailProjection=result=>{
    const verified={routeProjectionContract:result?.routeProjectionContract??'unverified'};
    assertCurrentRouteProjection(verified);
    detailProjectionRef.current=verified;
    if(verified.routeProjectionContract==='suppression-v1'&&visibleProjectionRef.current?.contextKey!==contextKey){
      // A detail is exact, but a prior legacy list is not. Retire only the
      // list/export generation; the verified selected detail may still open.
      authorizationEpochRef.current++;
      exportEvidenceRef.current=null;exportRevisionRef.current++;setExportPending(false);
      visibleProjectionRef.current=null;setProjection(null);setTrips([]);setLoadedKey(null);
      setRefreshing(false);setLoading(false);
      setHistoryError('Potwierdzono nowy tryb historii. Odśwież historię, aby pobrać aktualną listę.');
    }
  };
  const deniedOrInvalid=e=>isAccessDenied(e)||isProjectionFailure(e)||['HISTORY_VEHICLE_MISMATCH','HISTORY_TRIP_MISMATCH','HISTORY_INVALID_RESPONSE'].includes(e?.message);
  const validateDetail=(value,tripId)=>{
    if(!value||String(value.vehicleId??'')!==String(vehicleId))throw new Error('HISTORY_VEHICLE_MISMATCH');
    if(String(value.id??'')!==String(tripId))throw new Error('HISTORY_TRIP_MISMATCH');
    return value;
  };
  useEffect(() => {
    let active=true;
    let inFlightEpoch=null,inFlightPromise=null,queuedManualEpoch=null,queuedManualPromise=null;
    const contextId=++tripContextRef.current;
    const isCurrentContext=()=>active&&contextId===tripContextRef.current&&contextKey===currentKeyRef.current;
    accessDeniedRef.current=false;
    exportEvidenceRef.current=null;exportRevisionRef.current++;
    visibleProjectionRef.current=null;setProjection(null);
    setTrips([]);setLoadedKey(null);setHistoryError('');setRefreshing(false);closeDetail();setError('');
    const loadTrips=(manual=false)=>{
      if(!isCurrentContext()||!vehicleId)return;
      const epoch=authorizationEpochRef.current;
      if(inFlightEpoch===epoch){
        if(!manual)return inFlightPromise;
        // A queued manual refresh still means the earlier response is not the latest check.
        exportEvidenceRef.current=null;exportRevisionRef.current++;setExportPending(true);
        setRefreshing(true);
        if(queuedManualEpoch===epoch)return queuedManualPromise;
        queuedManualEpoch=epoch;
        queuedManualPromise=inFlightPromise.then(()=>{
          if(queuedManualEpoch!==epoch)return;
          queuedManualEpoch=null;queuedManualPromise=null;
          if(!isCurrentContext()||epoch!==authorizationEpochRef.current)return;
          return loadTrips(true);
        });
        return queuedManualPromise;
      }
      inFlightEpoch=epoch;
      const revision=++exportRevisionRef.current;
      exportEvidenceRef.current=null;setExportPending(true);
      const isCurrent=()=>isCurrentContext()&&epoch===authorizationEpochRef.current;
      if(manual)setRefreshing(true);
      const operation=(async()=>{
        try{
          const activityStarted=activityClock();
          const view=await apiGetGpsTripHistoryView(vehicleId,{range:historyRange});
          if(!isCurrent())return;
          assertCurrentRouteProjection(view);
          if(String(view?.vehicleId??'')!==String(vehicleId))throw new Error('HISTORY_VEHICLE_MISMATCH');
          if(view.range!==historyRange||!['unverified','legacy-v1','suppression-v1'].includes(view.routeProjectionContract)||
             typeof view.routeCommandPending!=='boolean'||typeof view.routeReviewRequired!=='boolean'||
             (view.routeProjectionContract!=='suppression-v1'&&(view.routeCommandPending||view.routeReviewRequired)))throw new Error('HISTORY_PROJECTION_INVALID');
          const rows=view.trips;
          if(!Array.isArray(rows))throw new Error('HISTORY_INVALID_RESPONSE');
          if(rows.some(row=>String(row?.vehicleId??'')!==String(vehicleId)))throw new Error('HISTORY_VEHICLE_MISMATCH');
          accessDeniedRef.current=false;
          const nextRows=rows.map(row=>captureActivityEvidence(row,activityStarted));
          const currentProjection={routeProjectionContract:view.routeProjectionContract,routeCommandPending:view.routeCommandPending,routeReviewRequired:view.routeReviewRequired};
          if(revision===exportRevisionRef.current&&queuedManualEpoch!==epoch)
            exportEvidenceRef.current={contextKey,contextId,epoch,revision,rows:nextRows,started:activityStarted,projection:currentProjection};
          if(currentProjection.routeProjectionContract==='suppression-v1'){
            const ids=new Set(nextRows.map(row=>String(row.id??'')));
            visibleProjectionRef.current={contextKey,ids};
            if(requestedDetailIdRef.current&&!ids.has(requestedDetailIdRef.current)){
              closeDetail();setError('Wybrana trasa nie jest już widoczna w aktualnej historii.');
            }
          }else visibleProjectionRef.current=null;
          setProjection({contextKey,view:currentProjection});setTrips(nextRows);setLoadedKey(contextKey);setHistoryError('');
        }catch(e){
          if(!isCurrent())return;
          exportEvidenceRef.current=null;exportRevisionRef.current++;
          if(isAccessDenied(e)){invalidateAccess();return;}
          if(isProjectionFailure(e)){invalidateProjection(e);return;}
          if(deniedOrInvalid(e)){visibleProjectionRef.current=null;setProjection(null);setTrips([]);setLoadedKey(null);closeDetail();}
          setHistoryError(String(e?.message||'Nie udało się pobrać historii tras'));
        }finally{
          if(inFlightEpoch===epoch){inFlightEpoch=null;inFlightPromise=null;}
          if(isCurrent()&&queuedManualEpoch!==epoch){setExportPending(false);if(manual)setRefreshing(false);}
        }
      })();
      inFlightPromise=operation;
      return operation;
    };
    loaderRef.current=loadTrips;
    loadTrips();
    const timer=setInterval(()=>loadTrips(),30000);
    return ()=>{active=false;tripContextRef.current++;detailSequenceRef.current++;if(loaderRef.current===loadTrips)loaderRef.current=null;clearInterval(timer);};
  },[vehicleId,historyRange]);
  const refreshTrips=()=>loaderRef.current?.(true);
  const openTrip=async trip=>{
    const tripId=String(trip?.id??'');
    if(!tripId||!vehicleId||accessDeniedRef.current||contextKey!==currentKeyRef.current)return;
    if(projectionRow?.contextKey===contextKey){try{assertCurrentRouteProjection(projectionRow.view);}catch(e){invalidateProjection(e);return;}}
    const currentProjection=visibleProjectionRef.current;
    if(currentProjection?.contextKey===contextKey&&!currentProjection.ids.has(tripId)){closeDetail();setError('Wybrana trasa nie jest już widoczna w aktualnej historii.');return;}
    const contextId=tripContextRef.current;
    closeDetail();requestedDetailIdRef.current=tripId;
    const requestId=++detailSequenceRef.current,epoch=authorizationEpochRef.current;
    const isCurrentAuthorization=()=>contextId===tripContextRef.current&&contextKey===currentKeyRef.current&&epoch===authorizationEpochRef.current;
    const isCurrent=()=>contextId===tripContextRef.current&&requestId===detailSequenceRef.current&&contextKey===currentKeyRef.current&&epoch===authorizationEpochRef.current;
    try{
      if(String(trip?.vehicleId??'')!==String(vehicleId))throw new Error('HISTORY_VEHICLE_MISMATCH');
      setLoading(true);setError('');setMatchingStatus('Dopasowywanie śladu do dróg…');
      const activityStarted=activityClock();
      const result=await apiGetGpsTrip(vehicleId,tripId,{matched:true,range:historyRange});
      if(!isCurrent())return;
      assertCurrentRouteProjection(result);
      if(String(result?.vehicleId??'')!==String(vehicleId))throw new Error('HISTORY_VEHICLE_MISMATCH');
      const detail=validateDetail(result?.trip,tripId);
      acceptVerifiedDetailProjection(result);
      setSelected({...captureActivityEvidence(detail,activityStarted),stops:validTripStops(detail.stops),stopListAvailable:Array.isArray(detail.stops)});setDetailKey(contextKey);
      const segments=result?.matched===true&&Array.isArray(result?.matchedSegments)?result.matchedSegments:[];
      setMatchedSegments(segments);
      setMatchingStatus(result?.matched?'Ślad dopasowany do przebiegu dróg':'Pokazano oczyszczony ślad GPS, dopasowanie drogowe niedostępne');
    }catch(e){
      if(isAccessDenied(e)&&isCurrentAuthorization()){invalidateAccess();return;}
      if(isProjectionFailure(e)&&isCurrentAuthorization()){invalidateProjection(e);return;}
      if(isCurrent()){
        if(isHiddenDetail(e)){await invalidateHiddenHistory(e);return;}
        if(isMalformedHidden(e)){invalidateProjection(new Error('HISTORY_PROJECTION_INVALID'));return;}
        closeDetail();setError(String(e?.message||'Nie udało się otworzyć trasy'));
      }
    }finally{if(isCurrent())setLoading(false);}
  };
  const openedInitialTrip=useRef('');
  useEffect(()=>{
    if(!initialTripId||!vehicleId||!trips.length||openedInitialTrip.current===String(initialTripId))return;
    const trip=trips.find(item=>String(item.id)===String(initialTripId));
    if(!trip)return;
    openedInitialTrip.current=String(initialTripId);
    openTrip(trip);
  },[initialTripId,vehicleId,trips]);
  const filteredTrips=trips.filter(trip=>{
    if(driverFilter!=='all'&&(trip.driverKey||'UNASSIGNED')!==driverFilter)return false;
    const d=new Date(trip.startedAt),now=new Date();
    if(periodFilter==='day'&&d.toDateString()!==now.toDateString())return false;
    if(periodFilter==='week'&&(now-d)>7*86400000)return false;
    if(dateFilter&&d.toISOString().slice(0,10)!==dateFilter)return false;
    if(shiftFilter!=='all'){
      const minutes=d.getHours()*60+d.getMinutes();
      const firstStart=Number(shiftTimes.firstStart??360),firstEnd=Number(shiftTimes.firstEnd??1080);
      const isFirst=firstEnd>firstStart?(minutes>=firstStart&&minutes<firstEnd):(minutes>=firstStart||minutes<firstEnd);
      const assignedFirst=trip.shiftNumber!=null?Number(trip.shiftNumber)===1:isFirst;
      if((shiftFilter==='first')!==assignedFirst)return false;
    }
    return true;
  });
  // Export only the confirmed visible list. A stale handler, context switch,
  // refresh result, known access revocation or unmount invalidates the guard.
  const exportFilters={historyRange,periodFilter,dateFilter,driverFiltered:driverFilter!=='all',shiftFilter};
  const exportFilterKey=JSON.stringify([historyRange,periodFilter,dateFilter,driverFilter,shiftFilter]);
  const exportEvidence=exportEvidenceRef.current;
  const exportEvidenceCurrent=()=>{
    if(!exportEvidence||exportEvidenceRef.current!==exportEvidence||exportEvidence.contextKey!==currentKeyRef.current||
       exportEvidence.contextId!==tripContextRef.current||exportEvidence.epoch!==authorizationEpochRef.current||
       exportEvidence.revision!==exportRevisionRef.current||exportEvidence.rows!==tripRows)return false;
    try{assertCurrentRouteProjection(exportEvidence.projection);}catch{return false;}
    if(!exportEvidenceFresh(exportEvidence.started)){exportEvidenceRef.current=null;return false;}
    return true;
  };
  const exportAvailable=hasHistory&&!historyError&&!refreshing&&!accessDeniedRef.current&&filteredTrips.length>0&&exportEvidenceCurrent();
  let exportView=exportViewRef.current;
  if(!exportView||exportView.contextKey!==contextKey||exportView.contextId!==tripContextRef.current||
    exportView.epoch!==authorizationEpochRef.current||exportView.revision!==exportRevisionRef.current||exportView.evidence!==exportEvidence||
    exportView.filterKey!==exportFilterKey||exportView.available!==exportAvailable||
    exportView.rows.length!==filteredTrips.length||exportView.rows.some((row,i)=>row!==filteredTrips[i])){
    exportView={contextKey,contextId:tripContextRef.current,epoch:authorizationEpochRef.current,
      revision:exportRevisionRef.current,evidence:exportEvidence,filterKey:exportFilterKey,available:exportAvailable,rows:filteredTrips};
    exportViewRef.current=exportView;
  }
  const exportNoticeKey=JSON.stringify([contextKey,exportFilterKey]);
  const saveVisibleHistory=async()=>{
    const authorize=()=>exportAliveRef.current&&exportView.available&&exportViewRef.current===exportView&&
      exportView.contextKey===currentKeyRef.current&&exportView.contextId===tripContextRef.current&&
      exportView.epoch===authorizationEpochRef.current&&exportView.revision===exportRevisionRef.current&&!accessDeniedRef.current&&exportEvidenceCurrent();
    if(exportBusyRef.current||!authorize())return;
    exportBusyRef.current=true;setExportBusy(true);setExportNotice(null);
    try{
      const file=formatVisibleTripHistoryCsv({rows:exportView.rows,vehicleId:String(vehicleId??''),filters:exportFilters,exportedAtMs:Date.now()});
      if(!file.ok){if(authorize())setExportNotice({key:exportNoticeKey,text:'Nie można utworzyć CSV z widocznej historii. Odśwież dane.'});return;}
      const result=await saveVisibleTripHistoryFile({file,platform:Platform.OS,authorize,fileSystem:FileSystem,
        web:Platform.OS==='web'?{document:globalThis.document,URL:globalThis.URL,Blob:globalThis.Blob,setTimeout:(fn,delay)=>setTimeout(fn,delay)}:undefined});
      if(!exportAliveRef.current)return;
      if(!authorize()){
        if(result.fileCreated)setExportNotice({key:null,text:result.status==='saved-context-changed'?'Widok zmienił się podczas zapisu. Plik został zapisany z wcześniejszego widoku.':'Widok zmienił się podczas eksportu; mógł powstać niepełny plik.'});
        return;
      }
      const messages={saved:'Zapisano plik CSV w wybranym folderze.','download-requested':'Rozpoczęto pobieranie CSV.',cancelled:'Anulowano zapis.',
        unsupported:'Zapis CSV jest dostępny na Androidzie i w przeglądarce.',stale:'Widok zmienił się. Ponów zapis.'};
      setExportNotice({key:exportNoticeKey,text:messages[result.status]||(result.fileCreated?'Nie udało się dokończyć zapisu CSV; mógł powstać niepełny plik.':'Nie udało się zapisać CSV.')});
    }catch{if(authorize())setExportNotice({key:exportNoticeKey,text:'Nie udało się zapisać CSV.'});}
    finally{exportBusyRef.current=false;if(exportAliveRef.current)setExportBusy(false);}
  };
  const colorForTrip=trip=>trip.driverColor||personColors[trip.driverKey]||'#94a3b8';
  const tripsByDriver = filteredTrips.reduce((groups,trip)=>{const key=trip.driverKey||'UNASSIGNED';let group=groups.find(item=>item.key===key);if(!group){group={key,label:trip.driverName||'Nieprzypisany kierowca',trips:[]};groups.push(group);}group.trips.push(trip);return groups;},[]);
  const shiftSummary=filteredTrips.reduce((groups,trip)=>{const d=new Date(trip.startedAt);const shiftDate=trip.shiftDate||d.toLocaleDateString('sv-SE');const shiftNumber=Number(trip.shiftNumber)||(()=>{const minute=d.getHours()*60+d.getMinutes(),firstStart=Number(shiftTimes.firstStart??360),firstEnd=Number(shiftTimes.firstEnd??1080);return firstEnd>firstStart?(minute>=firstStart&&minute<firstEnd?1:2):(minute>=firstStart||minute<firstEnd?1:2);})();const first=shiftNumber===1;const key=(trip.driverKey||'UNASSIGNED')+'_'+shiftDate+'_'+shiftNumber;let g=groups.find(x=>x.key===key);if(!g){g={key,driver:trip.driverName||'Nieprzypisany',date:new Date(shiftDate+'T12:00:00').toLocaleDateString('pl-PL'),shift:first?'I':'II',count:0,distance:0,driving:0,stops:0,max:0};groups.push(g);}g.count++;g.distance+=Number(trip.distanceKm)||0;g.driving+=Number(trip.drivingSeconds)||0;g.stops+=Number(trip.stopSeconds)||0;g.max=Math.max(g.max,Number(trip.maxSpeedKmh)||0);return groups;},[]);
  const routeSelectionRef=useRef(selected);
  routeSelectionRef.current=selected;
  const routeSequence=detailSequenceRef.current,routeContext=tripContextRef.current;
  const routeEpoch=authorizationEpochRef.current;
  const isCurrentRoute=()=>{
    if(!selected||routeSelectionRef.current!==selected||routeSequence!==detailSequenceRef.current||
       routeContext!==tripContextRef.current||routeEpoch!==authorizationEpochRef.current||
       accessDeniedRef.current||contextKey!==currentKeyRef.current||String(selected.vehicleId??'')!==String(vehicleId))return false;
    try{assertCurrentRouteProjection(detailProjectionRef.current);return true;}catch{return false;}
  };
  // Bind the Save callback to the render that owns this exact detail/edit.
  // Closing a hidden or superseded detail revokes it synchronously, including
  // handlers retained before React rerenders and requests awaiting token I/O.
  const isCurrentSave=()=>{
    if(!isCurrentRoute()||!editPoint||editRowRef.current!==editPoint||
       requestedDetailIdRef.current!==String(selected.id??'')||
       !selected.points?.some(point=>String(point.id)===String(editPoint.id)))return false;
    const visible=visibleProjectionRef.current;
    return !visible||visible.contextKey===contextKey&&visible.ids.has(String(selected.id??''));
  };
  const savePointEdit=async()=>{
    if(!isCurrentSave())return;
    const contextId=routeContext,requestId=routeSequence,tripId=selected.id,epoch=routeEpoch;
    const isCurrentAuthorization=()=>contextId===tripContextRef.current&&contextKey===currentKeyRef.current&&epoch===authorizationEpochRef.current;
    const isCurrent=()=>contextId===tripContextRef.current&&requestId===detailSequenceRef.current&&contextKey===currentKeyRef.current&&epoch===authorizationEpochRef.current;
    try{
      setEditError('');
      await apiPatchGpsPoint(vehicleId,editPoint.id,{latitude:Number(editPoint.latitude),longitude:Number(editPoint.longitude),speedKmh:editPoint.speedKmh===''?null:Number(editPoint.speedKmh),accuracy:editPoint.accuracy===''?null:Number(editPoint.accuracy)},{authorize:isCurrentSave});
      if(!isCurrent())return;
      const activityStarted=activityClock();
      const result=await apiGetGpsTrip(vehicleId,tripId,{range:historyRange,withProjection:true});
      if(!isCurrent())return;
      const detail=validateDetail(result?.trip,tripId);acceptVerifiedDetailProjection(result);
      setSelected({...captureActivityEvidence(detail,activityStarted),stops:validTripStops(detail.stops),stopListAvailable:Array.isArray(detail.stops)});setSelectedPoint(null);setEditPoint(null);
      setMatchedSegments([]);setMatchingStatus('Pokazano oczyszczony ślad GPS');
      await refreshTrips();
    }catch(e){
      if(isAccessDenied(e)&&isCurrentAuthorization()){invalidateAccess();return;}
      if(!isCurrent()||e?.code==='GPS_POINT_EDIT_STALE'||e?.message==='GPS_POINT_EDIT_STALE')return;
      if(isHiddenDetail(e)){await invalidateHiddenHistory(e);return;}
      if(isMalformedHidden(e)){invalidateProjection(new Error('HISTORY_PROJECTION_INVALID'));return;}
      if(isProjectionFailure(e)){invalidateProjection(e);return;}
      if(deniedOrInvalid(e)){visibleProjectionRef.current=null;setProjection(null);setTrips([]);setLoadedKey(null);closeDetail();setHistoryError(String(e?.message||'Nie udało się odczytać historii po korekcie'));}
      else setEditError(String(e?.message||'Nie udało się zapisać korekty'));
    }
  };
  const historyStats = aggregateTripTiming(filteredTrips);
  const googleRouteUrl=isCurrentRoute()?tripGoogleMapsUrl(selected.points):null;
  const openTripInGoogleMaps=async()=>{
    if(!googleRouteUrl||!isCurrentRoute())return;
    try{setRouteLinkError('');await Linking.openURL(googleRouteUrl);}
    catch{if(isCurrentRoute())setRouteLinkError('Nie udało się otworzyć Map Google.');}
  };
  const selectedTiming=selected?readTripTiming(selected):null;
  const card = {backgroundColor:'#141922',borderRadius:18,padding:14,marginBottom:10,borderWidth:1,borderColor:'#303a4a'};
  const title = {color:'#fff',fontSize:16,fontWeight:'900',marginBottom:7};
  const sub = {color:'#aeb8c8',fontSize:12,marginTop:4};
  const row = {paddingVertical:10,borderBottomWidth:1,borderBottomColor:'#303a4a'};
  const button = {backgroundColor:'#303a4a',borderRadius:10,padding:11,alignItems:'center',marginTop:10};
  const buttonText = {color:'#fff',fontWeight:'800'};
  return <View style={card}>
    <Text style={title}>HISTORIA TRAS</Text>
    <Text style={sub}>Podsumowanie zapisanych przejazdów. Wybierz trasę, aby zobaczyć jej przebieg na mapie.</Text>
    <View style={{flexDirection:'row',backgroundColor:'#202a38',borderRadius:12,padding:3,marginTop:12,marginBottom:8}}>
      {[["recent","30 dni"],["older","Powyżej 30 dni"]].map(([key,label])=><TouchableOpacity key={key} onPress={()=>setHistoryRange(key)} style={{flex:1,padding:11,borderRadius:10,backgroundColor:historyRange===key?'#344152':'transparent',alignItems:'center'}}><Text style={{color:'#fff',fontWeight:'800'}}>{label}</Text></TouchableOpacity>)}
    </View>
    <TouchableOpacity style={button} onPress={refreshTrips} disabled={refreshing}>
      <Text style={buttonText}>{refreshing ? 'ODŚWIEŻANIE…' : 'ODŚWIEŻ HISTORIĘ'}</Text>
    </TouchableOpacity>
    {error ? <Text style={[sub,{color:'#f0b35a'}]}>{error}</Text> : null}
    {historyError ? <Text style={[sub,{color:'#f0b35a'}]}>{hasHistory?'Dane nieaktualne. ':'Historia niedostępna. '}{historyError}</Text> : !hasHistory ? <Text style={sub}>Pobieranie historii…</Text> : null}
    {routeProjectionNotices.map(notice=><Text key={notice} style={[sub,{color:'#f0b35a'}]}>{notice}</Text>)}
    {hasHistory ? <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:14,marginBottom:12}}>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:22,fontWeight:'900'}}>{historyStats.km===null?'brak danych':historyStats.km.toFixed(1)}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Dystans tras ({historyStats.distanceCount}/{historyStats.count})</Text></View>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:22,fontWeight:'900'}}>{historyStats.count}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Trasy</Text></View>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:18,fontWeight:'900'}}>{formatTimingMs(historyStats.recognizedDrivingMs)}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Rozpoznana jazda ({historyStats.timingCount}/{historyStats.count} tras)</Text></View>
    </View> : null}
    <TouchableOpacity style={[button,{opacity:exportAvailable&&!exportBusy?1:0.5}]} disabled={!exportAvailable||exportBusy} accessibilityRole="button" onPress={saveVisibleHistory}>
      <Text style={buttonText}>{exportBusy?'ZAPISYWANIE…':'ZAPISZ WIDOCZNĄ HISTORIĘ CSV'}</Text>
    </TouchableOpacity>
    <Text style={sub}>Tylko widoczne trasy wybranego pojazdu i bieżące filtry ({filteredTrips.length}). Nie jest to pełna historia ani kopia zapasowa.</Text>
    {exportNotice&&(exportNotice.key===null||exportNotice.key===exportNoticeKey)?<Text style={sub}>{exportNotice.text}</Text>:null}
    {filteredTrips.length ? filteredTrips.map(trip => {const timing=readTripTiming(trip);return <TouchableOpacity key={trip.id} style={[row,{paddingVertical:14}]} disabled={loading} onPress={() => openTrip(trip)}>
      <Text style={{color:'#aeb8c8',fontSize:13}}>{formatTripPeriod(trip)}</Text>
      <Text style={{color:'#fff',fontSize:17,fontWeight:'900',marginTop:5}}>{formatDistanceKm(trip.distanceKm)} · jazda: {formatTimingMs(timing.evidence?.recognizedDrivingMs)}</Text>
      <ActivityStatusText trip={trip} allowRecent={!historyError&&historyRange==='recent'} style={sub}/>
      <Text style={sub}>Szacowana średnia rozpoznanej jazdy: {formatAverage(timing.averageKmh)} ›</Text>{routeForTrip(trip).label ? <Text style={{color:'#fbbf24',fontSize:13,fontWeight:'800',marginTop:5}}>🏭 {routeForTrip(trip).label}</Text> : null}
    </TouchableOpacity>}) : hasHistory&&!historyError ? <Text style={sub}>Brak zapisanych przejazdów w tym zakresie.</Text> : null}
    <Modal visible={!!selected} transparent animationType="slide" onRequestClose={closeDetail}>
      <View style={{flex:1,backgroundColor:'rgba(0,0,0,0.78)',justifyContent:'center',padding:12}}>
        <View style={{backgroundColor:'#141922',borderRadius:18,padding:14,maxHeight:'94%',borderWidth:1,borderColor:'#303a4a'}}>
          <ScrollView>
            <Text style={title}>📍 SZCZEGÓŁY PRZEJAZDU</Text>
            {selected ? <>
              <Text style={sub}>{formatTripPeriod(selected)}</Text>
              <Text style={sub}>Dystans trasy: {Number.isFinite(selected.distanceKm)&&selected.distanceKm>=0?selected.distanceKm+' km':'brak danych'}</Text>
              <Text style={sub}>Okres pierwszego–ostatniego pomiaru: {formatTimingMs(selectedTiming.wallMs)}</Text>
              <Text style={sub}>Czas uwzględniony w trasie (dotychczasowe reguły): {formatTimingMs(selectedTiming.legacyIncludedSeconds===null?null:selectedTiming.legacyIncludedSeconds*1000)}</Text>{routeForTrip(selected).label ? <Text style={{color:'#fbbf24',fontSize:14,fontWeight:'900',marginTop:5}}>🏭 {routeForTrip(selected).label}</Text> : <Text style={sub}>Nie rozpoznano magazynu początkowego lub końcowego. Sprawdź kalibrację stref GPS.</Text>}
              <ActivityStatusText trip={selected} allowRecent={!historyError&&historyRange==='recent'} listTrip={trips.find(trip=>trip.id===selected.id)||null} style={sub}/>
              <Text style={sub}>{matchingStatus || 'Mapa przejazdu'}</Text>
              <Text style={sub}>Czas rozpoznanej jazdy: {formatTimingMs(selectedTiming.evidence?.recognizedDrivingMs)}</Text>
              <Text style={sub}>Potwierdzony czas postoju (≥10 min): {formatTimingMs(selectedTiming.evidence?.verifiedStationaryMs)}</Text>
              <Text style={sub}>Odstępy ponad 2 min między pomiarami: {formatTimingMs(selectedTiming.evidence?.longSampleGapMs)}</Text>
              <Text style={sub}>Czas nierozpoznany: {formatTimingMs(selectedTiming.evidence?.unclassifiedMs)}</Text>
              <Text style={sub}>Odstępy między pomiarami nie dowodzą utraty sygnału ani postoju.</Text>
              <Text style={sub}>Dystans rozpoznanej jazdy: {formatRecognizedDistance(selectedTiming.evidence?.recognizedDrivingDistanceMeters)}</Text>
              <Text style={sub}>Szacowana średnia rozpoznanej jazdy: {formatAverage(selectedTiming.averageKmh)}</Text>
              <Text style={sub}>Średnia z całego okresu i maksymalna prędkość: brak niezależnie zweryfikowanych danych.</Text>
              <Text style={sub}>Znaczniki postojów ≥10 min: {selected.stopListAvailable?selected.stops.length:'brak danych'} · szacowane wg API: {selected.stopListAvailable?selected.stops.filter(stop=>stop.estimated===true).length:'brak danych'}</Text>
              <View style={{height:260,marginTop:12,borderRadius:12,overflow:'hidden',backgroundColor:'#101722'}}>
                {Platform.OS === 'web' ? <iframe title="Mapa wybranego przejazdu" srcDoc={tripMapHtml(selected.points, selected.id, matchedSegments, colorForTrip(selected), warehouseGeo, selected.stops)} style={{width:'100%',height:'100%',border:0}} /> : <WebView ref={detailMapRef} key={selected.id} originWhitelist={['*']} mixedContentMode="compatibility" setSupportMultipleWindows={false} scrollEnabled={false} source={{html:tripMapHtml(selected.points, selected.id, matchedSegments, colorForTrip(selected), warehouseGeo, selected.stops),baseUrl:'https://www.openstreetmap.org/'}} javaScriptEnabled domStorageEnabled androidLayerType="hardware" onLayout={event=>{const {width,height}=event.nativeEvent.layout;if(width>0&&height>0)detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize('+Math.round(width)+','+Math.round(height)+'); true;');}} onLoadEnd={()=>detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight); setTimeout(()=>window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight),250); true;')} onMessage={event => { try { const message = JSON.parse(event.nativeEvent.data); if (message?.type === "gpsPoint" && message.point) setSelectedPoint(message.point); } catch {} }} style={{flex:1,width:"100%",alignSelf:"stretch"}} />}
              </View>
              <TouchableOpacity style={[button,!googleRouteUrl?{opacity:0.5}:null]} accessibilityRole="button" disabled={!googleRouteUrl} onPress={openTripInGoogleMaps}>
                <Text style={buttonText}>Otwórz całą trasę w Mapach Google</Text>
              </TouchableOpacity>
              <Text style={sub}>{googleRouteUrl?'Przybliżony przebieg przez punkty GPS. Mapy Google mogą wyznaczyć inną trasę.':'Brak wystarczających poprawnych punktów GPS.'}</Text>
              {routeLinkError?<Text style={[sub,{color:'#f59e0b'}]}>{routeLinkError}</Text>:null}
              <TripStops stops={selected.stops}/>

            </> : null}
          </ScrollView>
          <TouchableOpacity style={button} onPress={closeDetail}><Text style={buttonText}>ZAMKNIJ PRZEJAZD</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
    <Modal visible={!!selectedPoint} transparent animationType="fade" onRequestClose={() => setSelectedPoint(null)}>
      <View style={{flex:1,backgroundColor:'rgba(0,0,0,0.78)',justifyContent:'center',padding:20}}>
        <View style={{backgroundColor:'#141922',borderRadius:16,padding:16}}>
          <Text style={title}>KONKRETNY POMIAR GPS</Text>
          {selectedPoint ? <>
            <Text style={sub}>Godzina: {new Date(selectedPoint.observedAt).toLocaleString('pl-PL')}</Text>
            <Text style={{color:'#fff',fontSize:24,fontWeight:'900',marginTop:8}}>{selectedPoint.speedKmh == null ? 'Brak pomiaru prędkości' : Math.round(selectedPoint.speedKmh) + ' km/h'}</Text>
            <Text style={sub}>Dokładność GPS: ±{Math.round(selectedPoint.accuracy || 0)} m</Text>
            <Text style={sub}>Współrzędne: {Number(selectedPoint.latitude).toFixed(6)}, {Number(selectedPoint.longitude).toFixed(6)}</Text>
            <TouchableOpacity style={button} onPress={()=>{setEditError('');setEditPoint({...selectedPoint, speedKmh:selectedPoint.speedKmh==null?'':String(selectedPoint.speedKmh),latitude:String(selectedPoint.latitude),longitude:String(selectedPoint.longitude),accuracy:String(selectedPoint.accuracy??'')});}}><Text style={buttonText}>EDYTUJ BŁĘDNY POMIAR</Text></TouchableOpacity>
          </> : null}
          <TouchableOpacity style={button} onPress={() => setSelectedPoint(null)}><Text style={buttonText}>WRÓĆ DO PRZEJAZDU</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
    <Modal visible={!!editPoint} transparent animationType="slide" onRequestClose={()=>setEditPoint(null)}><View style={{flex:1,backgroundColor:'rgba(0,0,0,0.8)',justifyContent:'center',padding:20}}><View style={{backgroundColor:'#141922',padding:16,borderRadius:16}}><Text style={title}>KOREKTA POMIARU GPS</Text>{[['latitude','Szerokość geograficzna'],['longitude','Długość geograficzna'],['speedKmh','Prędkość km/h'],['accuracy','Dokładność GPS m']].map(([key,label])=><View key={key} style={{marginTop:9}}><Text style={sub}>{label}</Text><TextInput value={editPoint?.[key]??''} onChangeText={value=>setEditPoint(old=>({...old,[key]:value}))} keyboardType="decimal-pad" placeholderTextColor="#8290a4" style={{color:'#fff',borderWidth:1,borderColor:'#39465a',borderRadius:8,padding:10}} /></View>)}{editError?<Text style={{color:'#f59e0b',marginTop:8}}>{editError}</Text>:null}<TouchableOpacity style={button} onPress={savePointEdit}><Text style={buttonText}>ZAPISZ KOREKTĘ</Text></TouchableOpacity><TouchableOpacity style={button} onPress={()=>setEditPoint(null)}><Text style={buttonText}>ANULUJ</Text></TouchableOpacity></View></View></Modal>
  </View>;
}
