import React, {useEffect, useMemo, useRef, useState} from 'react';
import useSecondTicker from './hooks/useSecondTicker';
import {View, Text, StyleSheet, ScrollView, Platform, Linking, TouchableOpacity, AppState} from 'react-native';
import {apiGetGpsSingleFlight} from './apiClient';
import {WebView} from 'react-native-webview';

import {visibleWebMapTiles, webMapPosition} from './webMiniMap';

const DEFAULT_PEOPLE={P:'Paweł Błoński',M:'Mateusz Liber',L:'Łukasz Kołodziej'};
const DAYS=['Poniedziałek','Wtorek','Środa','Czwartek','Piątek','Sobota','Niedziela'];

const monday=d=>{const x=new Date(d),n=x.getDay();x.setDate(x.getDate()+(n===0?-6:1-n));x.setHours(0,0,0,0);return x;};
const addDays=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x;};
const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const parseTime=v=>{const m=String(v||'00:00').match(/^(\d{1,2}):(\d{2})$/);return m?[Number(m[1]),Number(m[2])]:[0,0];};
const dateTime=(base,v)=>{const x=new Date(base),[h,m]=parseTime(v);x.setHours(h,m,0,0);return x;};
const fallbackWeek=(rotation,warehouse)=>{const a=rotation==='P'?'P':'M',b=a==='P'?'M':'P';return DAYS.map((_,i)=>({warehouse,shifts:[{person:i===6?'L':i%2?a:b},{person:i===6?'L':i%2?b:a}]}));};
const fmt=d=>d.toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'});
const countdown=end=>{const sec=Math.max(0,Math.floor((end-Date.now())/1000));return `${String(Math.floor(sec/3600)).padStart(2,'0')}:${String(Math.floor(sec%3600/60)).padStart(2,'0')}:${String(sec%60).padStart(2,'0')}`;};
const dateLabel=d=>d.toLocaleDateString('pl-PL',{day:'2-digit',month:'2-digit'});
const serverMillis=ts=>{if(typeof ts?.toMillis==='function')return ts.toMillis();const n=Number(ts);if(Number.isFinite(n))return n;const d=Date.parse(String(ts||''));return Number.isFinite(d)?d:0;};
const idFor=v=>String(v||'').trim().toUpperCase().replace(/[^A-Z0-9ĄĆĘŁŃÓŚŹŻ]+/gi,'_').slice(0,40);
const reverseGeocode=async loc=>{const lat=Number(loc?.latitude),lon=Number(loc?.longitude);if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;try{const res=await fetch('https://api.bigdatacloud.net/data/reverse-geocode-client?latitude='+encodeURIComponent(lat)+'&longitude='+encodeURIComponent(lon)+'&localityLanguage=pl',{headers:{Accept:'application/json'}});if(res.ok){const d=await res.json(),locality=d.city||d.locality||d.principalSubdivision||'',road=d.localityInfo?.informative?.find(x=>/street|road|ulica|droga/i.test(x.description||''))?.name||'';const address=[locality,road].filter(Boolean).join(', ');if(address)return address;}}catch{}try{const res=await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&accept-language=pl&lat='+encodeURIComponent(lat)+'&lon='+encodeURIComponent(lon),{headers:{Accept:'application/json'}});if(res.ok){const d=await res.json(),a=d?.address||{},locality=a.city||a.town||a.village||a.municipality||a.suburb||a.county||'',road=a.road||a.pedestrian||a.residential||a.highway||'',house=a.house_number||'',ref=a.ref||'';return [locality,ref&&ref!==road?ref:'',road+(house?' '+house:'')].filter(Boolean).join(', ')||d.name||null;}}catch{}return null;};
const MINI_MAP_HTML=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"><style>html,body,#map{height:100%;width:100%;min-height:100%;margin:0;padding:0;background:#101722;overflow:hidden}.leaflet-control-attribution{font-size:8px}</style></head><body><div id="map"></div><script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script><script>const map=L.map("map",{zoomControl:false,attributionControl:true,preferCanvas:true}).setView([51,16.8],15);let tileUrl="https://tile.openstreetmap.org/{z}/{x}/{y}.png";let tiles=L.tileLayer(tileUrl,{maxZoom:19,attribution:"© OpenStreetMap"}).addTo(map);let fallback=false;tiles.on("tileerror",function(){if(!fallback){fallback=true;map.removeLayer(tiles);tileUrl="https://a.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png";tiles=L.tileLayer(tileUrl,{maxZoom:20,attribution:"© OpenStreetMap"}).addTo(map)}});let marker=null;function resize(){requestAnimationFrame(()=>map.invalidateSize(true))}window.setMiniMapSize=function(w,h){const el=document.getElementById("map");if(el&&w>0&&h>0){el.style.width=Math.round(w)+"px";el.style.height=Math.round(h)+"px";resize();setTimeout(resize,150)}};window.updateMiniMapPoint=function(lat,lon){lat=Number(lat);lon=Number(lon);if(!Number.isFinite(lat)||!Number.isFinite(lon))return;if(marker)marker.setLatLng([lat,lon]);else marker=L.circleMarker([lat,lon],{radius:8,color:"#fff",weight:3,fillColor:"#2878ff",fillOpacity:1}).addTo(map);map.setView([lat,lon],map.getZoom()||15,{animate:false});resize()};map.whenReady(()=>{resize();setTimeout(resize,250)});window.addEventListener("resize",resize);</script></body></html>`;

function WebMiniMap({lat, lon, title}) {
 const [size,setSize]=useState({width:0,height:0});
 const [outcomes,setOutcomes]=useState({}),[timedOut,setTimedOut]=useState(false);
 const tiles=useMemo(()=>visibleWebMapTiles(lat,lon,size.width,size.height),[lat,lon,size.width,size.height]);
 const signature=tiles.map(tile=>tile.key).join('|');
 const storeOutcome=(key,attempt,outcome)=>setOutcomes(previous=>{
   const current=previous[key];
   if((current?.attempt||0)!==attempt||current?.outcome===outcome)return previous;
   return {...previous,[key]:{attempt,outcome}};
 });
 useEffect(()=>{
   const keys=new Set(signature.split('|'));
   setOutcomes(previous=>Object.fromEntries(Object.entries(previous).filter(([key])=>keys.has(key))));
   setTimedOut(false);
   const timer=setTimeout(()=>setTimedOut(true),12000);
   return()=>clearTimeout(timer);
 },[signature]);
 const failed=tiles.filter(tile=>outcomes[tile.key]?.outcome==='error').length;
 const loaded=tiles.filter(tile=>outcomes[tile.key]?.outcome==='loaded').length;
 const canRetry=failed>0;
 const retryFailedTiles=()=>{
   setOutcomes(previous=>{
     const next={...previous};
     for(const tile of tiles){
       const current=previous[tile.key];
       // Only terminal failures are retried: the browser can coalesce a still-pending image request.
       if(current?.outcome!=='error')continue;
       next[tile.key]={attempt:(current?.attempt||0)+1,outcome:'loading'};
     }
     return next;
   });
 };
 const status=failed===tiles.length&&failed>0?'Podgląd mapy niedostępny. Otwórz mapę osobno.':failed?'Niektóre kafle mapy niedostępne. Otwórz mapę osobno.':timedOut&&loaded<tiles.length&&tiles.length?'Kafle mapy nadal oczekują na odpowiedź. Otwórz mapę osobno.':loaded<tiles.length||!tiles.length?'Ładowanie mapy…':'';
 return <View style={{flex:1,width:'100%',maxWidth:1024,alignSelf:'center',position:'relative',overflow:'hidden'}} onLayout={event=>{const {width,height}=event.nativeEvent.layout;setSize(previous=>previous.width===Math.round(width)&&previous.height===Math.round(height)?previous:{width:Math.round(width),height:Math.round(height)});}}>
   <div role="group" aria-label={title} style={{position:'absolute',inset:0,overflow:'hidden',background:'#101722'}}>
    {tiles.map(tile=>{
      const attempt=outcomes[tile.key]?.attempt||0;
      return <img key={tile.key+':'+attempt} data-map-tile="true" alt="" draggable={false} src={tile.url} referrerPolicy="strict-origin-when-cross-origin" onLoad={()=>storeOutcome(tile.key,attempt,'loaded')} onError={()=>storeOutcome(tile.key,attempt,'error')} style={{position:'absolute',left:tile.left,top:tile.top,width:256,height:256,pointerEvents:'none',visibility:outcomes[tile.key]?.outcome==='error'?'hidden':'visible'}}/>;
    })}
    <div data-map-marker="true" aria-hidden="true" style={{position:'absolute',left:'50%',top:'50%',width:16,height:16,transform:'translate(-50%,-50%)',border:'3px solid white',borderRadius:'50%',background:'#2878ff',boxSizing:'border-box',boxShadow:'0 0 4px #101722'}}/>
    {status?<div style={{position:'absolute',left:6,right:6,top:6,background:'#101722',color:'#e5edff',font:'12px sans-serif',padding:5,borderRadius:4}}><span role="status">{status}</span>{canRetry?<button type="button" onClick={retryFailedTiles} style={{display:'block',marginTop:4,font:'12px sans-serif',padding:'4px 8px',borderRadius:4,border:'1px solid #71819b',background:'#243550',color:'#fff',cursor:'pointer'}}>Ponów mapę</button>:null}</div>:null}
    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" style={{position:'absolute',bottom:0,right:0,background:'rgba(255,255,255,.92)',color:'#164e8a',font:'11px sans-serif',padding:'2px 4px'}}>© OpenStreetMap contributors</a>
   </div>
 </View>;
}

function FleetVehicleCard({vehicle}) {
 const [address,setAddress]=useState('Ustalanie adresu…');
 const mapRef=useRef(null),loaded=useRef(false);
 const lat=Number(vehicle.latitude),lon=Number(vehicle.longitude);
 const valid=Platform.OS==='web'?webMapPosition(vehicle)!==null:vehicle.latitude!=null&&vehicle.longitude!=null&&vehicle.latitude!==''&&vehicle.longitude!==''&&Number.isFinite(lat)&&Number.isFinite(lon);
 const observed=serverMillis(vehicle.observed_at||vehicle.updatedAt);
 const stale=observed>0&&Date.now()-observed>180000;
 useEffect(()=>{
   let cancelled=false;
   if(!valid){setAddress('Brak odebranej pozycji GPS');return;}
   setAddress('Ustalanie adresu…');
   const timer=setTimeout(async()=>{const result=await reverseGeocode({latitude:lat,longitude:lon});if(!cancelled)setAddress(result||'Nie udało się ustalić adresu');},250);
   return()=>{cancelled=true;clearTimeout(timer);};
 },[valid,vehicle.latitude,vehicle.longitude]);
 const updatePoint=()=>{if(!loaded.current||!mapRef.current||!valid)return;mapRef.current.injectJavaScript('window.updateMiniMapPoint&&window.updateMiniMapPoint('+lat+','+lon+'); true;');};
 const openMap=async()=>{if(!valid)return;try{await Linking.openURL('https://www.openstreetmap.org/?mlat='+encodeURIComponent(lat)+'&mlon='+encodeURIComponent(lon)+'#map=16/'+encodeURIComponent(lat)+'/'+encodeURIComponent(lon));}catch{}};
 return <View style={S.locationCard}>
   <Text style={S.vehicleTitle}>{vehicle.registration||vehicle.name||'Pojazd '+vehicle.id}</Text>
   <Text style={S.locationStatus}>{!valid?'🔴 BRAK LOKALIZACJI':stale?'🟠 LOKALIZACJA NIEAKTUALNA':Number(vehicle.speed||0)*3.6>5?'🚚 AUTO W RUCHU':'🅿️ AUTO NA POSTOJU'}</Text>
   <Text style={S.locationCoords}>{address}</Text>
   {valid&&<Text style={S.locationMeta}>{lat.toFixed(5)}, {lon.toFixed(5)} · Aktualizacja {observed?new Date(observed).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'}):'brak danych'} · ±{Math.round(Number(vehicle.accuracy||0))} m</Text>}
   <View style={S.miniMap}>
    {valid?(Platform.OS==='web'?<WebMiniMap lat={lat} lon={lon} title={'Mapa '+(vehicle.registration||vehicle.id)}/>:<WebView key={'fleet-map-'+String(vehicle.id)} ref={mapRef} originWhitelist={['https://*']} mixedContentMode="compatibility" source={{html:MINI_MAP_HTML,baseUrl:'https://www.openstreetmap.org/'}} javaScriptEnabled domStorageEnabled setSupportMultipleWindows={false} androidLayerType="hardware" nestedScrollEnabled scrollEnabled onLayout={event=>{const {width,height}=event.nativeEvent.layout;if(width>0&&height>0)mapRef.current?.injectJavaScript('window.setMiniMapSize&&window.setMiniMapSize('+Math.round(width)+','+Math.round(height)+'); true;');}} onLoadStart={()=>{loaded.current=false;}} onLoadEnd={()=>{loaded.current=true;mapRef.current?.injectJavaScript('window.setMiniMapSize&&window.setMiniMapSize(window.innerWidth,window.innerHeight); true;');updatePoint();}} onError={()=>{loaded.current=false;}} style={{flex:1,width:'100%',alignSelf:'stretch',backgroundColor:'#0d121b'}}/>):<Text style={S.locationEmpty}>Mapa pojawi się po odebraniu pozycji GPS.</Text>}
   </View>
   {valid&&<TouchableOpacity accessibilityRole="button" onPress={openMap} style={S.openMapButton}><Text style={S.openMapButtonText}>🗺️ OTWÓRZ MAPĘ NA ŻYWO</Text></TouchableOpacity>}
 </View>;
}

const fleetVisible=()=>(typeof document==='undefined'||!document.hidden)&&
 (Platform.OS==='web'?(!AppState.currentState||AppState.currentState==='active'):AppState.currentState==='active');
const noFleetAccess=()=>false;
export default function NowDashboard({weeks,rotation,warehouse,times,personColors,weekConfigs,cloudUser,vehicleRegistration,people,fleetEnabled=false,fleetCurrent=noFleetAccess,fleetSlotRef}) {
 const personName=key=>people?.[key]?.name||people?.[key]||DEFAULT_PEOPLE[key]||key||'Nieznany pracownik';
 const [fleet,setFleet]=useState([]);
 const [fleetError,setFleetError]=useState('');
 const pollScope=useRef(null);
 useSecondTicker(1000);
 const gpsRefreshTick=useSecondTicker(10000);
 // A tick no longer retires a slow successful response. Only actual scope,
 // foreground or lifetime changes do; the parent slot outlives tab remounts.
 useEffect(()=>{
   const scope={active:true,visible:fleetVisible(),generation:0,request:null,latest:null};
   pollScope.current=scope;
   setFleet([]);setFleetError(fleetEnabled?'':'Zaloguj się, aby zobaczyć lokalizację floty.');
   const retire=()=>{
     scope.generation++;
     const pending=scope.request;
     if(pending){pending.expired=true;if(!pending.dispatched)pending.release();}
   };
   const visibility=()=>{
     const next=fleetVisible();
     if(next===scope.visible)return;
     scope.visible=next;retire();
   };
   const sub=AppState.addEventListener('change',visibility);
   if(typeof document!=='undefined')document.addEventListener('visibilitychange',visibility);
   return ()=>{
     scope.active=false;retire();
     if(pollScope.current===scope)pollScope.current=null;
     sub?.remove?.();
     if(typeof document!=='undefined')document.removeEventListener('visibilitychange',visibility);
   };
 },[fleetEnabled,fleetSlotRef]);
 useEffect(()=>{
   const scope=pollScope.current;
   if(!scope?.active||!scope.visible||!fleetVisible()||!fleetEnabled||!fleetCurrent()||!fleetSlotRef||fleetSlotRef.current)return;
   const request={generation:scope.generation,dispatched:false,expired:false};
   const release=()=>{
     if(fleetSlotRef.current===request)fleetSlotRef.current=null;
     if(scope.request===request)scope.request=null;
   };
   request.release=release;scope.request=request;scope.latest=request;fleetSlotRef.current=request;
   const current=()=>pollScope.current===scope&&scope.active&&scope.visible&&fleetVisible()&&
     scope.generation===request.generation&&scope.latest===request&&!request.expired&&fleetCurrent();
   async function load(){
     try{
       const rows=await apiGetGpsSingleFlight({authorize:()=>current()&&fleetSlotRef.current===request,
         transport:{onDispatch:()=>{request.dispatched=true;},onSettled:release}});
       if(!current())return;
       const ordered=(Array.isArray(rows)?rows:[]).slice().sort((a,b)=>String(a.registration||a.name||a.id).localeCompare(String(b.registration||b.name||b.id),'pl'));
       setFleet(ordered);
       setFleetError(ordered.length?'':'Brak aktywnych pojazdów w bazie floty.');
     }catch(e){
       if(current())setFleetError('Nie udało się pobrać lokalizacji floty: '+String(e?.message||'błąd połączenia'));
       request.expired=true;
     }finally{
       // A deadline before dispatch prevents a late token read from fetching.
       // Once handed to fetch, only the underlying headers+JSON settlement
       // may release this slot, even if AbortSignal is ignored.
       if(!request.dispatched)release();
     }
   }
   load();
 },[gpsRefreshTick,fleetEnabled,fleetSlotRef]);
 const info=useMemo(()=>{
   const now=new Date(),base=monday(now),all=[];
   for(let wo=0;wo<3;wo++){
     const ws=addDays(base,wo*7),key=iso(ws),w=weeks?.[key]||[],cfg=weekConfigs?.[key]||{};
     (w||[]).forEach((d,di)=>(d.shifts||[]).forEach((s,si)=>{
       if(!s.person)return;
       const day=addDays(ws,di);
       const wt=cfg.times||times||{}; const start=dateTime(day,si===0?wt.s1:wt.s2);
       const end=dateTime(day,si===0?wt.e1:wt.e2);
       if(end<=start)end.setDate(end.getDate()+1);
       all.push({person:s.person,warehouse:s.warehouse||d.warehouse||warehouse,start,end,day,dayIndex:di,shift:si+1});
     }));
   }
   const active=all.filter(x=>now>=x.start&&now<x.end).sort((a,b)=>a.end-b.end)[0]||null;
   const upcoming=all.filter(x=>x.start>now).sort((a,b)=>a.start-b.start);
   return {active,next:upcoming[0]||null,later:upcoming.slice(1,4)};
 },[weeks,rotation,warehouse,times,weekConfigs]);

 const {active,next,later}=info;
 const color=k=>personColors?.[k]||'#467ff1';
 const openMap=async()=>{if(!location)return;const lat=Number(location.latitude),lon=Number(location.longitude);if(!Number.isFinite(lat)||!Number.isFinite(lon))return;try{await Linking.openURL('https://www.openstreetmap.org/?mlat='+encodeURIComponent(lat)+'&mlon='+encodeURIComponent(lon)+'#map=16/'+encodeURIComponent(lat)+'/'+encodeURIComponent(lon));}catch{setLocationError('Nie udało się otworzyć mapy. Sprawdź połączenie z internetem.');}};

 return <ScrollView style={S.scroll} contentContainerStyle={S.content}>
   <View style={S.hero}>
     <View style={S.liveRow}><View style={S.liveDot}/><Text style={S.eyebrow}>TERAZ</Text></View>
     {active ? <>
       <Text style={S.heroName}>{personName(active.person)}</Text>
       <Text style={S.heroMeta}>📦 {active.warehouse}  ·  Zmiana {active.shift}</Text>
       <Text style={S.heroTime}>{fmt(active.start)} – {fmt(active.end)}</Text>
       <View style={S.timer}><Text style={S.timerLabel}>DO KOŃCA ZMIANY</Text><Text style={S.timerValue}>{countdown(active.end)}</Text></View>
     </> : <>
       <Text style={S.heroName}>Nikt teraz nie pracuje</Text>
       <Text style={S.heroMeta}>Brak aktywnej zmiany w tej chwili.</Text>
     </>}
   </View>

   <View style={S.sectionHeader}><Text style={S.sectionTitle}>⏭️ Następna zmiana</Text></View>
   {next ? <View style={[S.nextCard,{borderLeftColor:color(next.person)}]}>
      <View style={S.nextTop}><Text style={S.nextName}>{personName(next.person)}</Text><Text style={[S.personDot,{color:color(next.person)}]}>●</Text></View>
      <Text style={S.nextMeta}>📅 {DAYS[next.dayIndex]}, {dateLabel(next.day)}</Text>
      <Text style={S.nextMeta}>🕐 {fmt(next.start)} – {fmt(next.end)}</Text>
      <Text style={S.nextMeta}>📦 {next.warehouse}  ·  Zmiana {next.shift}</Text>
      <Text style={S.startsIn}>Start za {countdown(next.start)}</Text>
   </View> : <View style={S.empty}><Text style={S.emptyText}>Brak zaplanowanej kolejnej zmiany.</Text></View>}

   {later.length>0 && <>
     <View style={S.sectionHeader}><Text style={S.sectionTitle}>📋 Kolejne</Text></View>
     {later.map((x,i)=><View key={x.start.toISOString()+i} style={S.smallCard}>
       <View style={{flex:1}}><Text style={S.smallName}>{personName(x.person)}</Text><Text style={S.smallMeta}>{DAYS[x.dayIndex]}, {dateLabel(x.day)} · {fmt(x.start)} · {x.warehouse}</Text></View>
       <Text style={S.smallShift}>ZM. {x.shift}</Text>
     </View>)}
   </>}

   <View style={S.sectionHeader}><Text style={S.sectionTitle}>📍 Lokalizacja floty</Text></View>
   {fleetError&&!fleet.length?<View style={S.empty}><Text style={S.emptyText}>{fleetError}</Text></View>:null}
   {fleet.map(vehicle=><FleetVehicleCard key={String(vehicle.id)} vehicle={vehicle}/>)}
 </ScrollView>;
}

const S=StyleSheet.create({
 scroll:{flex:1},content:{padding:12,paddingBottom:130},
 hero:{backgroundColor:'#315fb8',borderRadius:22,padding:20,marginBottom:14,borderWidth:1,borderColor:'#5480d0',shadowColor:'#000',shadowOpacity:0.2,shadowRadius:10,shadowOffset:{width:0,height:4},elevation:4},
 liveRow:{flexDirection:'row',alignItems:'center',gap:8},liveDot:{width:9,height:9,borderRadius:5,backgroundColor:'#fff'},eyebrow:{color:'#eaf0ff',fontSize:13,fontWeight:'900',letterSpacing:1},
 heroName:{color:'#fff',fontSize:30,fontWeight:'900',marginTop:7,letterSpacing:0.2},heroMeta:{color:'#e5edff',fontSize:14,marginTop:6},heroTime:{color:'#fff',fontSize:18,fontWeight:'800',marginTop:4},
 timer:{backgroundColor:'rgba(7,12,22,.24)',borderRadius:16,padding:14,marginTop:14,alignItems:'center',borderWidth:1,borderColor:'rgba(255,255,255,.14)'},timerLabel:{color:'#dce7ff',fontSize:11,fontWeight:'900',letterSpacing:1},timerValue:{color:'#fff',fontSize:30,fontWeight:'900',marginTop:2,letterSpacing:1},
 sectionHeader:{marginTop:4,marginBottom:8},sectionTitle:{color:'#fff',fontSize:18,fontWeight:'900'},
 nextCard:{backgroundColor:'rgba(20,25,34,.97)',borderRadius:18,padding:16,borderWidth:1,borderColor:'#303a4a',borderLeftWidth:5,marginBottom:12},
 nextTop:{flexDirection:'row',justifyContent:'space-between',alignItems:'center'},nextName:{color:'#fff',fontSize:23,fontWeight:'900'},personDot:{fontSize:20},
 nextMeta:{color:'#c7cfdd',fontSize:14,marginTop:6},startsIn:{color:'#8fb0ff',fontSize:14,fontWeight:'900',marginTop:12},
 smallCard:{backgroundColor:'rgba(20,25,34,.97)',borderRadius:14,padding:13,marginBottom:8,borderWidth:1,borderColor:'#2b313d',flexDirection:'row',alignItems:'center'},smallName:{color:'#fff',fontSize:16,fontWeight:'900'},smallMeta:{color:'#9fa8b8',fontSize:12,marginTop:4},smallShift:{color:'#8fb0ff',fontSize:11,fontWeight:'900'},
 empty:{backgroundColor:'rgba(20,25,34,.97)',borderRadius:16,padding:18,borderWidth:1,borderColor:'#2b313d'},emptyText:{color:'#aeb6c4',fontSize:14},vehicleTitle:{color:'#fff',fontSize:18,fontWeight:'900',marginBottom:6},locationCard:{backgroundColor:'rgba(20,25,34,.97)',borderRadius:18,padding:12,borderWidth:1,borderColor:'#303a4a',marginBottom:12},locationStatus:{color:'#fff',fontSize:16,fontWeight:'900'},locationCoords:{color:'#c7cfdd',fontSize:14,fontWeight:'800',marginTop:5},locationMeta:{color:'#8f99aa',fontSize:12,marginTop:4},miniMap:{height:180,width:'100%',alignSelf:'stretch',borderRadius:14,overflow:'hidden',backgroundColor:'#0d121b',borderWidth:1,borderColor:'#2b313d',marginTop:10},openMapButton:{backgroundColor:'#3f78ed',borderRadius:12,padding:13,alignItems:'center',marginTop:10},openMapButtonText:{color:'#fff',fontWeight:'900',fontSize:14},mapUnavailable:{position:'absolute',top:6,left:8,right:8,color:'#e5edff',backgroundColor:'#101722',borderRadius:4,padding:6,fontSize:12},locationEmpty:{color:'#8f99aa',fontSize:13,textAlign:'center',padding:18}
});
