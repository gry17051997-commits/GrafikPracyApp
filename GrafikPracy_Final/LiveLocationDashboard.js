import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Alert,Linking,Modal,Platform,ScrollView,Text,TextInput,TouchableOpacity,View} from 'react-native';
import {api,apiGetGps,apiGetMatchedHistory} from './apiClient';
import {WebView} from 'react-native-webview';
import TripHistoryPanel from './TripHistoryPanel';
import {getWarehouseLocations} from './warehouseLocations';
import useSecondTicker from './hooks/useSecondTicker';
import {resolveHistoryVehicles,fleetFailureState,updateHistorySelection,chooseHistoryVehicle} from './historyVehicleSelection.mjs';

const serverMillis=v=>{if(typeof v==='number')return v;if(typeof v==='string')return Date.parse(v)||0;if(typeof v?.toMillis==='function')return v.toMillis();return 0;};
const distanceMeters=(a,b)=>{if(!a||!b)return Infinity;const R=6371000,p1=a.latitude*Math.PI/180,p2=b.latitude*Math.PI/180,dp=(b.latitude-a.latitude)*Math.PI/180,dl=(b.longitude-a.longitude)*Math.PI/180,x=Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;return 2*R*Math.atan2(Math.sqrt(x),Math.sqrt(1-x));};
const ageText=ts=>{const m=Math.max(0,Math.floor((Date.now()-serverMillis(ts))/60000));if(m<1)return 'przed chwilą';if(m<60)return m+' min temu';return Math.floor(m/60)+' h '+m%60+' min temu';};
const geocodeAddress=async point=>{const lat=Number(point?.latitude),lon=Number(point?.longitude);if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;try{const res=await fetch('https://api.bigdatacloud.net/data/reverse-geocode-client?latitude='+encodeURIComponent(lat)+'&longitude='+encodeURIComponent(lon)+'&localityLanguage=pl',{headers:{Accept:'application/json'}});if(res.ok){const d=await res.json(),locality=d.city||d.locality||d.principalSubdivision||'',road=d.localityInfo?.informative?.find(x=>/street|road|ulica|droga/i.test(x.description||''))?.name||'';const address=[locality,road].filter(Boolean).join(', ');if(address)return address;}}catch{}try{const res=await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&accept-language=pl&lat='+encodeURIComponent(lat)+'&lon='+encodeURIComponent(lon),{headers:{Accept:'application/json'}});if(res.ok){const d=await res.json(),a=d?.address||{},locality=a.city||a.town||a.village||a.municipality||a.suburb||a.county||'',road=a.road||a.pedestrian||a.residential||a.highway||'',house=a.house_number||'',ref=a.ref||'';return [locality,ref&&ref!==road?ref:'',road+(house?' '+house:'')].filter(Boolean).join(', ')||d.name||null;}}catch{}return null;};
const mapUrl=loc=>{const lat=Number(loc?.latitude),lon=Number(loc?.longitude);if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;const d=0.006;return 'https://www.openstreetmap.org/export/embed.html?bbox='+(lon-d)+'%2C'+(lat-d)+'%2C'+(lon+d)+'%2C'+(lat+d)+'&layer=mapnik&marker='+lat+'%2C'+lon;};
const getCurrentShiftWindow=(now,times={},weeks={},weekConfigs={},hours=10)=>{
 const parse=value=>{const m=String(value||'').match(/^(\d{1,2}):(\d{2})$/);if(!m)return null;const h=Number(m[1]),min=Number(m[2]);return h<=23&&min<=59?h*60+min:null;};
 const candidates=[];
 for(const offset of [-1,0,1]){
  const day=new Date(now.getFullYear(),now.getMonth(),now.getDate()+offset);
  const monday=new Date(day);const dow=monday.getDay();monday.setDate(monday.getDate()+(dow===0?-6:1-dow));monday.setHours(0,0,0,0);
  const weekKey=monday.getFullYear()+'-'+String(monday.getMonth()+1).padStart(2,'0')+'-'+String(monday.getDate()).padStart(2,'0');
  const week=weeks[weekKey];const dayIndex=(day.getDay()+6)%7;const scheduledDay=Array.isArray(week)?week[dayIndex]:null;
  const config=weekConfigs[weekKey]||{};
  const configuredHours=Number(config.hours||hours);
  const fallbackTimes=config.times||(config.hours?(configuredHours===12?{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}):times);
  for(let index=0;index<2;index++){
   const shift=scheduledDay?.shifts?.[index]||null;
   const startValue=shift?.startTime||(index===0?fallbackTimes.s1:fallbackTimes.s2);
   const endValue=shift?.endTime||(index===0?fallbackTimes.e1:fallbackTimes.e2);
   const startMinute=parse(startValue),endMinute=parse(endValue);
   if(startMinute==null||endMinute==null)continue;
   const start=new Date(day.getFullYear(),day.getMonth(),day.getDate(),Math.floor(startMinute/60),startMinute%60,0,0);
   const endDay=new Date(day);
   if(endMinute<=startMinute)endDay.setDate(endDay.getDate()+1);
   const end=new Date(endDay.getFullYear(),endDay.getMonth(),endDay.getDate(),Math.floor(endMinute/60),endMinute%60,0,0);
   if(now>=start&&now<end)candidates.push({number:index+1,start:start.getTime(),end:end.getTime()});
  }
 }
 return candidates.sort((a,b)=>a.start-b.start).slice(-1)[0]||null;
};

const buildLiveMapData=(current,rows,personColors={},warehouseGeo={})=>{
 const valid=(rows||[]).filter(p=>Number.isFinite(Number(p.latitude))&&Number.isFinite(Number(p.longitude))&&serverMillis(p.updatedAt)>0).sort((a,b)=>serverMillis(a.updatedAt)-serverMillis(b.updatedAt));
 const segments=[];let segment=[],segmentDriverKey=null,previous=null;
 const flush=()=>{if(segment.length>1)segments.push({driverKey:segmentDriverKey,points:segment.slice()});segment=[];segmentDriverKey=null;};
 for(const p of valid){
   const point={latitude:Number(p.latitude),longitude:Number(p.longitude),speed:Number(p.speed||0),time:serverMillis(p.updatedAt),driverKey:String(p.driver_key||p.driverKey||'UNASSIGNED')};
   const moved=previous?distanceMeters(previous,point):0;
   const gap=previous?point.time-previous.time:0;
   const continuous=previous&&gap>0&&gap<=15*60*1000;
   const sameDriver=previous&&point.driverKey===previous.driverKey;
   const isMoving=point.speed*3.6>=5||moved>=25;
   if(previous&&continuous&&!sameDriver)flush();
   if(!continuous)flush();
   if(continuous&&sameDriver&&isMoving){
     if(!segment.length){segmentDriverKey=point.driverKey;segment.push([previous.latitude,previous.longitude]);}
     if(moved>=8)segment.push([point.latitude,point.longitude]);
   }else flush();
   previous=point;
 }
 flush();
 const currentVehicles=(Array.isArray(current)?current:(current?[current]:[])).filter(v=>Number.isFinite(Number(v.latitude))&&Number.isFinite(Number(v.longitude))).map(v=>({lat:Number(v.latitude),lon:Number(v.longitude),speed:Number(v.speed||0),time:serverMillis(v.updatedAt||v.observed_at),id:String(v.vehicle_id||v.vehicleId||v.id||''),registration:String(v.registration||v.name||v.id||'Pojazd')}));
 return {vehicles:currentVehicles,current:currentVehicles[0]||null,vehicleId:currentVehicles.map(v=>v.id).join('|'),segments,warehouses:getWarehouseLocations(warehouseGeo)};
};
const buildLiveMapHtml=(current,rows,liveUpdates=false,personColors={},warehouseGeo={})=>{
 const initialData=JSON.stringify(liveUpdates?{current:null,segments:[],warehouses:getWarehouseLocations(warehouseGeo)}:buildLiveMapData(current,rows,personColors,warehouseGeo)).replace(/</g,'\\u003c');
 const mapTilerKey=String(process.env.EXPO_PUBLIC_MAPTILER_KEY||'').trim();
 const colorsJson=JSON.stringify(personColors||{});
 const tileUrl=mapTilerKey?'https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key='+mapTilerKey:'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
 const tileAttribution=mapTilerKey?'© MapTiler © OpenStreetMap contributors':'© OpenStreetMap';
 return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"><style>html,body,#map{height:100%;width:100%;margin:0;background:#101722}.leaflet-control-attribution{font-size:9px}</style></head><body><div id="map"></div><script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script><script>const personColors=${colorsJson};const map=L.map("map",{zoomControl:true,preferCanvas:true}).setView([51.0,16.8],7);const renderer=L.canvas({padding:0.5});let activeTileUrl=${JSON.stringify(tileUrl)};let tileLayer=L.tileLayer(activeTileUrl,{maxZoom:19,attribution:${JSON.stringify(tileAttribution)}}).addTo(map);let usedOsmFallback=false;tileLayer.on("tileerror",function(){if(!usedOsmFallback&&activeTileUrl.indexOf("api.maptiler.com")>=0){usedOsmFallback=true;map.removeLayer(tileLayer);activeTileUrl="https://tile.openstreetmap.org/{z}/{x}/{y}.png";tileLayer=L.tileLayer(activeTileUrl,{maxZoom:19,attribution:"© OpenStreetMap"}).addTo(map);}});const layerGroup=L.layerGroup().addTo(map);let didInitialFit=false,lastVehicleId=null;function invalidateMap(){requestAnimationFrame(()=>map.invalidateSize(true));}map.whenReady(()=>{invalidateMap();setTimeout(invalidateMap,250);});window.addEventListener("resize",()=>invalidateMap());window.setMapSize=function(width,height){const el=document.getElementById("map");if(el&&width>0&&height>0){el.style.width=Math.round(width)+"px";el.style.height=Math.round(height)+"px";invalidateMap();setTimeout(invalidateMap,100);}};function updateMap(d){layerGroup.clearLayers();let bounds=[];(d.warehouses||[]).forEach(w=>{if(Array.isArray(w.boundary)&&w.boundary.length>=3){const ring=w.boundary.map(p=>[p.latitude,p.longitude]);const boundaryColor=w.name==='GLP B'?'#38bdf8':'#a78bfa';L.polygon(ring,{color:boundaryColor,weight:2,fillColor:boundaryColor,fillOpacity:.14}).addTo(layerGroup);bounds.push(...ring);}const marker=L.circleMarker([w.latitude,w.longitude],{radius:8,color:'#fff',weight:2,fillColor:'#f59e0b',fillOpacity:1}).addTo(layerGroup);marker.bindTooltip(w.name,{permanent:true,direction:'top'});marker.bindPopup('<b>'+w.name+'</b><br><a href=\"'+w.mapUrl+'\" target=\"_blank\">Otwórz w Google Maps</a>');bounds.push([w.latitude,w.longitude]);});(d.segments||[]).forEach(segment=>{const points=Array.isArray(segment)?segment:segment.points;const color=personColors[segment.driverKey]||'#2d7cff';if(points&&points.length>1)L.polyline(points,{color,weight:5,opacity:.9,renderer}).addTo(layerGroup);bounds.push(...(points||[]));});(d.vehicles||(d.current?[d.current]:[])).forEach((vehicle,index)=>{const palette=["#22c55e","#38bdf8","#f59e0b","#e879f9","#fb7185"];const marker=L.circleMarker([vehicle.lat,vehicle.lon],{radius:10,color:"#fff",weight:3,fillColor:palette[index%palette.length],fillOpacity:1}).addTo(layerGroup);marker.bindTooltip(vehicle.registration||("Pojazd "+(index+1)),{permanent:true,direction:"top",className:"vehicle-label"});marker.bindPopup("<b>"+(vehicle.registration||("Pojazd "+(index+1)))+"</b><br>Prędkość: "+Math.round(vehicle.speed*3.6)+" km/h<br>Aktualizacja: "+(vehicle.time?new Date(vehicle.time).toLocaleTimeString("pl-PL"):"brak danych"));bounds.push([vehicle.lat,vehicle.lon]);});const vehicleChanged=!!d.vehicleId&&d.vehicleId!==lastVehicleId;if(!didInitialFit||vehicleChanged){if(bounds.length>1)map.fitBounds(bounds,{padding:[20,20],maxZoom:16});else if(bounds.length===1)map.setView(bounds[0],15);didInitialFit=true;lastVehicleId=d.vehicleId||lastVehicleId;invalidateMap();}}window.updateMapData=function(json){try{updateMap(JSON.parse(json));}catch(e){}};updateMap(${initialData});</script></body></html>`;
};

export default function LiveLocationDashboard(props){
 const user=props.cloudUser;
 // A session/role change must remove the old tree before effects or network polls.
 if(!user?.uid||user.disabled)return <View style={styles.card}><Text style={styles.error}>Brak dostępu do historii tras.</Text></View>;
 return <LiveLocationDashboardSession key={JSON.stringify([user.uid,user.role,user.personKey])} {...props}/>;
}

function LiveLocationDashboardSession({vehicleRegistration='',warehouseGeo={},reportHistory=[],onApplySuggestion,personColors={},times={},weeks={},weekConfigs={},hours=10,cloudUser=null}){
 // Non-secret in-memory unresolved command markers stay with this actor's
 // dashboard across vehicle/range panel remounts, never in exports/storage.
 const unresolvedMutationRef=useRef(new Map());
 const [location,setLocation]=useState(null),[fleet,setFleet]=useState([]),[history,setHistory]=useState([]),[matchedRoute,setMatchedRoute]=useState(null),[locationError,setLocationError]=useState(''),[locationAddress,setLocationAddress]=useState('Ustalanie adresu…'),[selectedPoint,setSelectedPoint]=useState(null);
 const [historySelection,setHistorySelection]=useState({authorized:[],automaticVehicle:null,historyVehicle:null,manualVehicleId:'',revision:0}),[fleetStatus,setFleetStatus]=useState('loading'),[fleetMessage,setFleetMessage]=useState(''),[fleetLoading,setFleetLoading]=useState(false);
 const reloadFleet=useRef(null),selectedVehicleRef=useRef('');
 const {authorized,automaticVehicle,historyVehicle,revision}=historySelection;
 const historyVehicleId=historyVehicle?.vehicle_id||historyVehicle?.id||'';
 const automaticVehicleId=automaticVehicle?.vehicle_id||automaticVehicle?.id||'';
 const liveVehicleId=location?.vehicle_id||location?.id||'';
 const fallbackPosition=!!automaticVehicleId&&!!liveVehicleId&&String(automaticVehicleId)!==String(liveVehicleId);
 const nativeMapRef=useRef(null),nativeMapLoaded=useRef(false);
 const [driverFilter,setDriverFilter]=useState('all');
 const [periodFilter,setPeriodFilter]=useState('week');
 const [dateFilter,setDateFilter]=useState('');
 const [shiftFilter,setShiftFilter]=useState('all');
 const localDateKey=value=>{const d=new Date(value);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');};
 const filteredHistory=useMemo(()=>history.filter(point=>{
   const time=serverMillis(point.updatedAt||point.observed_at);
   if(!time)return false;
   if(driverFilter!=='all'&&String(point.driver_key||point.driverKey||'UNASSIGNED')!==driverFilter)return false;
   const d=new Date(time),now=new Date();
   if(periodFilter==='day'&&d.toDateString()!==now.toDateString())return false;
   if(periodFilter==='week'&&Date.now()-time>7*86400000)return false;
   if(dateFilter&&localDateKey(time)!==dateFilter)return false;
   if(shiftFilter!=='all'&&Number(point.shift_number||point.shiftNumber)!==(shiftFilter==='first'?1:2))return false;
   return true;
 }),[history,driverFilter,periodFilter,dateFilter,shiftFilter]);
 const refreshTick=useSecondTicker(10000);const matchedRefreshTick=useSecondTicker(60000);
 const activeShiftWindow=useMemo(()=>getCurrentShiftWindow(new Date(),times,weeks,weekConfigs,hours),[refreshTick,times,weeks,weekConfigs,hours]);
 const currentShiftHistory=useMemo(()=>activeShiftWindow?filteredHistory.filter(point=>{const timestamp=serverMillis(point.updatedAt||point.observed_at);const declared=Number(point.shift_number||point.shiftNumber||0);return timestamp>=activeShiftWindow.start&&timestamp<activeShiftWindow.end&&(!declared||declared===activeShiftWindow.number);}):[],[filteredHistory,activeShiftWindow]);
 const mapData=useMemo(()=>buildLiveMapData(fleet,currentShiftHistory,personColors,warehouseGeo),[fleet,currentShiftHistory,personColors,warehouseGeo]);
 const syncNativeMap=()=>{if(!nativeMapLoaded.current||!nativeMapRef.current)return;const payload=JSON.stringify(mapData).replace(/</g,'\\u003c');nativeMapRef.current.injectJavaScript('window.updateMapData('+JSON.stringify(payload)+'); true;');};
 useEffect(()=>{syncNativeMap();},[mapData]);

 // The fleet endpoint authorizes the vehicle ID even when its live fix is missing.
 // Poll without overlapping requests; a late response from a previous user/registration is ignored.
 useEffect(()=>{
  let active=true,inFlight=false;
  selectedVehicleRef.current='';setLocation(null);setFleet([]);setHistory([]);setMatchedRoute(null);
  setFleetStatus('loading');setFleetMessage('');setLocationError('');
  const load=async()=>{
   if(!active||inFlight)return;
   inFlight=true;setFleetLoading(true);
   try{
    const rows=await apiGetGps();if(!active)return;
    const resolved=resolveHistoryVehicles(rows,vehicleRegistration,selectedVehicleRef.current);
    const {historyVehicle:vehicle,location:position,fleet:ordered}=resolved;
    selectedVehicleRef.current=vehicle?.vehicle_id||vehicle?.id||'';
    setHistorySelection(previous=>updateHistorySelection(previous,resolved));setFleet(ordered);setLocation(position);
    setFleetStatus(vehicle?'ready':'empty');setFleetMessage('');
    const different=vehicle&&position&&String(vehicle.vehicle_id||vehicle.id)!==String(position.vehicle_id||position.id);
    setLocationError(different?'Brak pozycji GPS wybranego pojazdu '+(vehicle.registration||vehicle.name||vehicle.id)+'. Pokazujemy ostatnią pozycję pojazdu '+(position.registration||position.name||position.id)+'.':position?(ordered.some(x=>Date.now()-serverMillis(x.updatedAt)>180000)?'Co najmniej jeden pojazd ma lokalizację starszą niż 3 minuty.':''):'Brak bieżącej pozycji wybranego pojazdu.');
   }catch(e){if(!active)return;const failure=fleetFailureState(e);
    if(failure.clear){selectedVehicleRef.current='';setHistorySelection(previous=>updateHistorySelection(previous,{authorized:[],historyVehicle:null}));setLocation(null);setFleet([]);setHistory([]);setMatchedRoute(null);}
    setFleetStatus(failure.clear?'denied':'error');setFleetMessage(failure.message);setLocationError(failure.message);
   }finally{inFlight=false;if(active)setFleetLoading(false);}
  };
  reloadFleet.current=load;load();
  return()=>{active=false;if(reloadFleet.current===load)reloadFleet.current=null;};
 },[vehicleRegistration,cloudUser?.uid,cloudUser?.role]);
 useEffect(()=>{reloadFleet.current?.();},[refreshTick]);
 useEffect(()=>{setHistory([]);setMatchedRoute(null);},[liveVehicleId]);
 useEffect(()=>{const vehicleId=liveVehicleId;if(!vehicleId)return;let cancelled=false;const loadMatched=async()=>{try{const data=await apiGetMatchedHistory(vehicleId);if(cancelled)return;setHistory((data.history||[]).map(x=>({...x,updatedAt:x.observed_at})));setMatchedRoute({vehicleId:String(vehicleId),matched:data.matched===true,segments:Array.isArray(data.matchedSegments)?data.matchedSegments:[]});}catch{if(!cancelled)setMatchedRoute({vehicleId:String(vehicleId),matched:false,segments:[]});}};loadMatched();return()=>{cancelled=true;};},[liveVehicleId,matchedRefreshTick]);
 useEffect(()=>{let cancelled=false;if(!location){setLocationAddress('Brak adresu lokalizacji');return;}setLocationAddress('Ustalanie adresu…');const timer=setTimeout(async()=>{const address=await geocodeAddress(location);if(!cancelled)setLocationAddress(address||'Nie udało się ustalić adresu');},350);return()=>{cancelled=true;clearTimeout(timer);};},[location?.latitude?Math.round(Number(location.latitude)*10000):null,location?.longitude?Math.round(Number(location.longitude)*10000):null]);
 const warehouses=getWarehouseLocations(warehouseGeo);
 const nearby=useMemo(()=>{if(!location)return null;return warehouses.filter(w=>w.latitude&&w.longitude).map(w=>({...w,distance:distanceMeters(location,w)})).sort((a,b)=>a.distance-b.distance)[0]||null;},[location,warehouseGeo]);
 const speed=location&&Number(location.speed)>0?Math.round(Number(location.speed)*3.6):0,stale=location?Date.now()-serverMillis(location.updatedAt)>180000:true;
 const currentRegistration=String(location?.registration||vehicleRegistration).trim().toUpperCase();
 const last=reportHistory?.find(r=>currentRegistration&&String(r?.text||'').trim().toUpperCase().startsWith(currentRegistration+' '))||null;
 let suggestion=null;
 if(location&&!stale&&!fallbackPosition){
   let candidate=null;
   if(nearby&&nearby.distance<=220){const previousStatus=String(last?.status||'');const status=previousStatus==='Czekam na rozładunek'||previousStatus==='Czekam na załadunek'?previousStatus:'Zaczynam pracę, jestem na miejscu';candidate={status,warehouse:nearby.name,distance:Math.round(nearby.distance),text:String(location.registration||vehicleRegistration).toUpperCase()+' '+nearby.name+' '+status.toLowerCase()};}
   else if(speed>=8)candidate={status:'W drodze',from:'',to:'',text:String(location.registration||vehicleRegistration).toUpperCase()+' w drodze'};
   const lastStatus=String(last?.status||'');
   const lastCreated=serverMillis(last?.createdAt);
   const sameStatus=!!candidate&&lastStatus===candidate.status;
   const lastText=String(last?.text||'').toUpperCase();
   const sameStop=!!candidate?.warehouse&&(String(last?.warehouse||'').split('->')[0]===candidate.warehouse||lastText.includes(candidate.warehouse.toUpperCase()));
   const recentlyReported=lastCreated>0&&Date.now()-lastCreated<3*60*1000;
   if(candidate&&!(sameStatus&&(!candidate.warehouse||sameStop||recentlyReported)))suggestion=candidate;
 }
 const openMap=async()=>{if(!location)return;try{await Linking.openURL('https://www.openstreetmap.org/?mlat='+location.latitude+'&mlon='+location.longitude+'#map=15/'+location.latitude+'/'+location.longitude);}catch{}};
 const open3gf=async()=>{const vehicleId=location?.vehicle_id||location?.id;if(!vehicleId)return;try{await Linking.openURL('grafikpracy3gf://vehicle/'+encodeURIComponent(vehicleId));}catch{Alert.alert('3gf','Nie wykryto aplikacji 3gf. Zainstaluj osobny APK 3gf, aby otworzyć szczegóły pojazdu.');}};
 const historyRows=useMemo(()=>buildGpsEvents(history).slice(-6).reverse(),[history]);
 return <ScrollView style={{flex:1,padding:12}} contentContainerStyle={{paddingBottom:130}}>
  <View style={styles.header}><Text style={styles.title}>📍 LOKALIZACJA LIVE</Text><Text style={styles.sub}>Telefon → centralny API → aplikacja</Text></View>
  <View style={styles.card}>{location?<Text style={styles.section}>POZYCJA POJAZDU: {location.registration||location.name||liveVehicleId}</Text>:automaticVehicleId?<Text style={styles.section}>WYBRANY POJAZD LIVE: {automaticVehicle.registration||automaticVehicle.name||automaticVehicleId}</Text>:null}<Text style={styles.big}>{location?(stale?'🟠 NIEAKTUALNA':(speed>5?'🚚 ONLINE · W RUCHU':'🅿️ ONLINE · POSTÓJ')):'🔴 BRAK SYGNAŁU'}</Text><Text style={styles.main}>{location?locationAddress:'Czekam na pierwszy punkt GPS…'}</Text>{location&&<Text style={styles.sub}>{Number(location.latitude).toFixed(5)+', '+Number(location.longitude).toFixed(5)}</Text>}{location&&<Text style={styles.sub}>Aktualizacja: {ageText(location.updatedAt)} · ±{Math.round(Number(location.accuracy||0))} m · {speed} km/h · {location.registration}</Text>}{!!locationError&&<Text style={styles.error}>⚠️ {locationError}</Text>}<TouchableOpacity style={styles.button} onPress={openMap}><Text style={styles.buttonText}>🗺️ OTWÓRZ MAPĘ</Text></TouchableOpacity></View>
  <View style={styles.card}><Text style={styles.section}>🤖 SUGESTIA RAPORTU</Text>{suggestion?<><Text style={styles.suggestion}>{suggestion.text}</Text><TouchableOpacity style={styles.button} onPress={()=>onApplySuggestion&&onApplySuggestion(suggestion)}><Text style={styles.buttonText}>📋 UŻYJ TEJ FORMUŁKI</Text></TouchableOpacity></>:<Text style={styles.sub}>{fallbackPosition?'Brak pozycji wybranego pojazdu. Sugestia raportu wstrzymana.':'Brak wystarczających danych.'}</Text>}</View>
  <View style={styles.card}><Text style={styles.section}>🏭 NAJBLIŻSZY MAGAZYN{fallbackPosition?' · '+(location.registration||location.name||liveVehicleId):''}</Text><Text style={styles.main}>{nearby?nearby.name+' · '+Math.round(nearby.distance)+' m':'Brak skonfigurowanych stref GPS.'}</Text></View>
  <View style={styles.card}><Text style={styles.section}>🗺️ LIVE MAPA FLOTY · {fleet.length} POJAZD(Y)</Text>
   {liveVehicleId&&historyVehicleId&&String(liveVehicleId)!==String(historyVehicleId)&&<Text style={styles.sub}>Ślad bieżący: {location.registration||location.name||liveVehicleId}. Historia poniżej: {historyVehicle.registration||historyVehicle.name||historyVehicleId}.</Text>}
   <Text style={styles.sub}>FILTRY TRAS NA MAPIE</Text>
   <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:7,marginTop:7}}>
    {['all',...Array.from(new Set(history.map(point=>String(point.driver_key||point.driverKey||'UNASSIGNED'))))].map(key=><TouchableOpacity key={key} onPress={()=>setDriverFilter(key)} style={{backgroundColor:driverFilter===key?'#315b91':'#303a4a',padding:9,borderRadius:9}}><Text style={{color:'#fff'}}>{key==='all'?'Wszyscy':key==='UNASSIGNED'?'Nieprzypisany':history.find(point=>String(point.driver_key||point.driverKey||'UNASSIGNED')===key)?.driver_name||key}</Text></TouchableOpacity>)}
   </ScrollView>
   <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:7,marginTop:7}}>
    {[['day','Dzisiaj'],['week','7 dni'],['all','Cała pobrana historia']].map(([key,label])=><TouchableOpacity key={key} onPress={()=>setPeriodFilter(key)} style={{backgroundColor:periodFilter===key?'#315b91':'#303a4a',padding:9,borderRadius:9}}><Text style={{color:'#fff'}}>{label}</Text></TouchableOpacity>)}
    {[['all','Każda zmiana'],['first','I zmiana'],['second','II zmiana']].map(([key,label])=><TouchableOpacity key={key} onPress={()=>setShiftFilter(key)} style={{backgroundColor:shiftFilter===key?'#315b91':'#303a4a',padding:9,borderRadius:9}}><Text style={{color:'#fff'}}>{label}</Text></TouchableOpacity>)}
   </ScrollView>
   <TextInput value={dateFilter} onChangeText={setDateFilter} placeholder="Data: RRRR-MM-DD" placeholderTextColor="#8290a4" style={{color:'#fff',borderWidth:1,borderColor:'#39465a',borderRadius:9,padding:10,marginTop:8}}/>
   <Text style={styles.sub}>Mapa pokazuje wyłącznie przejazdy bieżącej zmiany. Każdy kierowca ma osobny kolor. Po rozpoczęciu kolejnej zmiany ślad bieżący zaczyna się od nowa, a poprzednie trasy pozostają w Historii tras.</Text><Text style={styles.sub}>Niebieska linia oznacza przejazdy, znacznik pokazuje aktualną pozycję. Mapa odświeża się co 10 sekund.</Text><View style={styles.mapWrap}>{location?(Platform.OS==='web'?<iframe title="mapa live z trasą" style={{width:'100%',height:'100%',border:0}} srcDoc={buildLiveMapHtml(location,currentShiftHistory,false,personColors,warehouseGeo)}/>:<WebView ref={nativeMapRef} key="gps-live-map" originWhitelist={['*']} mixedContentMode="compatibility" source={{html:buildLiveMapHtml(null,[],true,personColors,warehouseGeo),baseUrl:'https://www.openstreetmap.org/'}} javaScriptEnabled domStorageEnabled setSupportMultipleWindows={false} androidLayerType="hardware" nestedScrollEnabled onLayout={event=>{const {width,height}=event.nativeEvent.layout;if(width>0&&height>0)nativeMapRef.current?.injectJavaScript('window.setMapSize&&window.setMapSize('+Math.round(width)+','+Math.round(height)+'); true;');}} onLoadEnd={()=>{nativeMapLoaded.current=true;nativeMapRef.current?.injectJavaScript('window.setMapSize&&window.setMapSize(window.innerWidth,window.innerHeight); true;');syncNativeMap();}} onError={()=>{nativeMapLoaded.current=false;}} style={{flex:1,width:'100%',alignSelf:'stretch',backgroundColor:'#11151c'}}/>):<Text style={styles.sub}>Mapa pojawi się po odebraniu lokalizacji.</Text>}</View>{location&&<TouchableOpacity style={styles.button} onPress={open3gf}><Text style={styles.buttonText}>{fallbackPosition?'↗ OTWÓRZ '+(location.registration||location.name||liveVehicleId)+' W 3GF':'↗ OTWÓRZ POJAZD W 3GF'}</Text></TouchableOpacity>}</View>



  <View style={styles.card}>
   <Text style={styles.section}>POJAZD HISTORII TRAS</Text>
   {historyVehicleId?<Text style={styles.main}>{historyVehicle.registration||historyVehicle.name||historyVehicleId}</Text>:null}
   {!!authorized.length&&<Text style={styles.sub}>Wybierz pojazd do historii tras (nie zmienia mapy live ani nadajnika GPS).</Text>}
   <View style={{flexDirection:'row',flexWrap:'wrap',gap:7,marginTop:7}}>
    {authorized.map(vehicle=>{
      const id=String(vehicle.vehicle_id??vehicle.id),selected=id===String(historyVehicleId);
      const label=vehicle.registration||vehicle.name||id;
      return <TouchableOpacity key={id} accessibilityRole="button" accessibilityLabel={'Historia tras: '+label} accessibilityState={{selected}} aria-pressed={Platform.OS==='web'?selected:undefined} onPress={()=>setHistorySelection(previous=>chooseHistoryVehicle(previous,id))} style={{backgroundColor:selected?'#315b91':'#303a4a',maxWidth:'100%',padding:10,borderRadius:9,borderWidth:1,borderColor:selected?'#75a1ff':'#39465a'}}><Text style={{color:'#fff',fontWeight:selected?'900':'600'}}>{label}</Text></TouchableOpacity>;
    })}
   </View>
   {fleetStatus==='loading'?<Text style={styles.sub}>Pobieranie listy pojazdów…</Text>:null}
   {fleetStatus==='empty'?<Text style={styles.sub}>Brak dostępnych aktywnych pojazdów.</Text>:null}
   {fleetMessage?<Text style={styles.error}>{fleetMessage}</Text>:null}
   {fleetStatus!=='ready'?<TouchableOpacity style={[styles.button,fleetLoading&&{opacity:.6}]} disabled={fleetLoading} onPress={()=>reloadFleet.current?.()}><Text style={styles.buttonText}>{fleetLoading?'POBIERANIE POJAZDÓW…':'PONÓW POBIERANIE POJAZDÓW'}</Text></TouchableOpacity>:null}
  </View>
  {historyVehicleId ? <TripHistoryPanel key={JSON.stringify([String(historyVehicleId),revision])} vehicleId={historyVehicleId} cloudUser={cloudUser} unresolvedMutationRef={unresolvedMutationRef} personColors={personColors} shiftTimes={{firstStart:(Number(String(times.s1||'06:00').split(':')[0])*60+Number(String(times.s1||'06:00').split(':')[1])),firstEnd:(Number(String(times.e1||'16:00').split(':')[0])*60+Number(String(times.e1||'16:00').split(':')[1]))}} warehouseGeo={warehouseGeo} /> : null}
 </ScrollView>;
}
const buildGpsEvents=rows=>{
 const points=[...(rows||[])].filter(p=>serverMillis(p.updatedAt)>0&&Number.isFinite(Number(p.latitude))&&Number.isFinite(Number(p.longitude))).sort((a,b)=>serverMillis(a.updatedAt)-serverMillis(b.updatedAt));
 const classified=[];let previous=null,lastStable=false;
 for(const point of points){
  const t=serverMillis(point.updatedAt),gap=previous?t-serverMillis(previous.updatedAt):0,moved=previous?distanceMeters(previous,point):0;
  const gpsSpeed=Math.max(0,Number(point.speed||0)*3.6);
  const derivedSpeed=previous&&gap>0&&gap<=180000&&moved>=25?moved/gap*3600:0;
  const speed=Math.max(gpsSpeed,derivedSpeed);
  let moving=speed>=8||moved>=80;
  if(speed>5&&speed<8&&moved<80)moving=lastStable;
  classified.push({point,t,moving,speed,moved,gap});
  if(classified.length>=3){
   const a=classified[classified.length-3],b=classified[classified.length-2],c=classified[classified.length-1];
   if(a.moving===c.moving&&b.moving!==a.moving&&b.gap<=180000&&c.gap<=180000)b.moving=a.moving;
  }
  if(speed>=8||moved>=80)lastStable=true;else if(speed<=5&&moved<40)lastStable=false;
  previous=point;
 }
 const events=[];
 for(const sample of classified){
  const state=sample.moving,prev=events[events.length-1];
  const gap=prev?sample.t-prev.endAt:Infinity;
  const continuous=prev&&gap>=0&&gap<=15*60*1000;
  const sameStop=prev&&!state&&!prev.moving&&gap>=0&&gap<=60*60*1000&&distanceMeters(prev.point,sample.point)<=150;
  if(prev&&prev.moving===state&&(continuous||sameStop)){
   prev.endAt=sample.t;prev.duration=prev.endAt-prev.startAt;prev.points.push(sample.point);prev.point=sample.point;
   prev.speedTotal+=sample.speed;prev.speedCount++;prev.averageSpeed=Math.round(prev.speedTotal/prev.speedCount);
  }else{
   events.push({moving:state,startAt:sample.t,endAt:sample.t,duration:0,points:[sample.point],point:sample.point,averageSpeed:Math.round(sample.speed),speedTotal:sample.speed,speedCount:1});
  }
 }
 return events;
};
const stopDuration=(rows,point)=>{const ordered=[...rows].sort((a,b)=>serverMillis(a.updatedAt)-serverMillis(b.updatedAt));const index=ordered.findIndex(x=>x===point||serverMillis(x.updatedAt)===serverMillis(point.updatedAt));if(index<0)return 0;const isStop=x=>Number(x.speed||0)*3.6<=5&&distanceMeters(x,point)<=100;let start=index,end=index;while(start>0&&isStop(ordered[start-1])&&isStop(ordered[start]))start--;while(end<ordered.length-1&&isStop(ordered[end+1])&&isStop(ordered[end]))end++;return Math.max(0,serverMillis(ordered[end].updatedAt)-serverMillis(ordered[start].updatedAt));};
const formatDuration=ms=>{const min=Math.floor(ms/60000);return min<1?'krócej niż minutę':min<60?min+' min':Math.floor(min/60)+' godz. '+min%60+' min';};
const styles={header:{backgroundColor:'#141922',borderRadius:20,padding:18,marginBottom:10,borderWidth:1,borderColor:'#303a4a'},title:{color:'#fff',fontSize:23,fontWeight:'900'},sub:{color:'#9ba3b3',fontSize:13,marginTop:5},error:{color:'#f0b35a',fontSize:13,marginTop:8,fontWeight:'800'},card:{backgroundColor:'#141922',borderRadius:18,padding:16,marginBottom:10,borderWidth:1,borderColor:'#303a4a'},big:{color:'#fff',fontSize:18,fontWeight:'900'},main:{color:'#fff',fontSize:17,fontWeight:'800',marginTop:8},section:{color:'#fff',fontSize:16,fontWeight:'900',marginBottom:7},suggestion:{color:'#75a1ff',fontSize:18,fontWeight:'900'},button:{backgroundColor:'#3f78ed',borderRadius:13,padding:13,alignItems:'center',marginTop:10},buttonText:{color:'#fff',fontWeight:'900'},history:{color:'#cbd2df',fontSize:12,marginTop:7},historyRow:{paddingVertical:8,borderBottomWidth:1,borderBottomColor:'#303a4a'},historyHint:{color:'#75a1ff',fontSize:12,marginTop:4},mapWrap:{height:300,width:'100%',alignSelf:'stretch',borderRadius:18,overflow:'hidden',backgroundColor:'#0d121b',borderWidth:1,borderColor:'#303a4a'},modalBackdrop:{flex:1,backgroundColor:'rgba(0,0,0,0.78)',justifyContent:'center',padding:16},modalCard:{backgroundColor:'#141922',borderRadius:20,borderWidth:1,borderColor:'#303a4a',padding:16,maxHeight:'90%'},detailMap:{height:260,borderRadius:14,overflow:'hidden',marginTop:12,backgroundColor:'#0d121b'},closeButton:{backgroundColor:'#303a4a',borderRadius:12,padding:12,alignItems:'center',marginTop:10}};
