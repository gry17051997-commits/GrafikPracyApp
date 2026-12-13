import React, {useEffect, useRef, useState} from 'react';
import {Modal, Platform, ScrollView, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {WebView} from 'react-native-webview';
import {apiGetGpsTrips, apiGetGpsTrip, apiPatchGpsPoint} from './apiClient';

import {getTripWarehouseRoute, getWarehouseLocations} from './warehouseLocations';

const MAPTILER_KEY = process.env.EXPO_PUBLIC_MAPTILER_KEY || '';

const paletteTripColor = id => ['#2d7cff','#f97316','#a855f7','#14b8a6','#eab308','#ec4899','#22c55e','#ef4444'][[...String(id)].reduce((sum,ch)=>sum+ch.charCodeAt(0),0)%8];
const fmtDuration = seconds => {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? h + ' godz. ' + m + ' min' : m + ' min';
};
const tripMapHtml = (points, routeId = '', matchedSegments = [], assignedColor = '#2d7cff', warehouseGeo = {}) => {
  const cleanPoints = (points || []).filter(p => Number.isFinite(Number(p.latitude))
    && Number.isFinite(Number(p.longitude))
    && Math.abs(Number(p.latitude)) <= 90
    && Math.abs(Number(p.longitude)) <= 180
    && Number.isFinite(Date.parse(p.observedAt))
    && !(p.accuracy != null && Number.isFinite(Number(p.accuracy)) && Number(p.accuracy) > 100)
  ).slice().sort((a,b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  const data = JSON.stringify(cleanPoints).replace(/</g, '\\u003c');
  const matched = JSON.stringify(matchedSegments || []);
  const warehouses = JSON.stringify(getWarehouseLocations(warehouseGeo)).replace(/</g, '\\u003c');
  const tileUrl = MAPTILER_KEY ? 'https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key=' + MAPTILER_KEY : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  return '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=3,user-scalable=yes"><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css" onerror="this.onerror=null;this.href=\'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css\'"><style>html,body,#map{height:100%;width:100%;min-height:100%;margin:0;padding:0;overflow:hidden;background:#101722} .leaflet-container{height:100%;width:100%;background:#101722;outline:0}.warehouse-label{background:#1e293b;color:#fff;border:1px solid #f59e0b;border-radius:6px;font-weight:800;box-shadow:none}</style></head><body><div id="map"></div><script>window.__startTripMap=function(){try{' +
    'const points=' + data + ';const matched=' + matched + ';const warehouses=' + warehouses + ';const routeColor=' + JSON.stringify(assignedColor) + ';' +
    'const map=L.map("map",{zoomControl:true,preferCanvas:true,zoomSnap:0.5,zoomDelta:0.5}).setView([51,16.8],7);const renderer=L.canvas({padding:0.5});' +
    'let tileSources=' + JSON.stringify(MAPTILER_KEY?[tileUrl,"https://tile.openstreetmap.org/{z}/{x}/{y}.png","https://tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png"]:[tileUrl,"https://tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png"]) + ';let tileIndex=0;let tileSwitching=false;let tiles=L.tileLayer(tileSources[tileIndex],{maxZoom:19,attribution:"© OpenStreetMap contributors"}).addTo(map);' +
    'tiles.on("tileerror",()=>{if(tileSwitching||tileIndex>=tileSources.length-1)return;tileSwitching=true;tileIndex++;map.removeLayer(tiles);tiles=L.tileLayer(tileSources[tileIndex],{maxZoom:19,attribution:"© OpenStreetMap contributors"}).addTo(map);tileSwitching=false;});' +
    'const distance=(a,b)=>{const r=v=>v*Math.PI/180,dl=r(b[1]-a[1]),dp=r(b[0]-a[0]),h=Math.sin(dp/2)**2+Math.cos(r(a[0]))*Math.cos(r(b[0]))*Math.sin(dl/2)**2;return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));};' +
    'const rawSegments=[];let current=[],previous=null;const flush=()=>{if(current.length>1)rawSegments.push(current);current=[];};' +
    'points.forEach(p=>{const coord=[Number(p.latitude),Number(p.longitude)],time=Date.parse(p.observedAt),speed=Math.max(0,Number(p.speedKmh)||0),driver=String(p.driverKey||p.driver_key||"");if(!Number.isFinite(time))return;const moved=previous?distance(previous.coord,coord):0,gap=previous?time-previous.time:0,continuous=!!previous&&gap>0&&gap<=15*60*1000,sameDriver=!previous||driver===previous.driver,plausible=!previous||(gap>0&&moved<=2500&&moved/(gap/1000)*3.6<=200);if(previous&&continuous&&!sameDriver)flush();if(previous&&(!continuous||!plausible))flush();const moving=speed>=5||(plausible&&moved>=25);if(continuous&&sameDriver&&plausible&&moving){if(!current.length){current.push(previous.coord);}if(moved>=8)current.push(coord);}else flush();previous={coord,time,driver};});flush();' +
    'const roadSegments=Array.isArray(matched)?matched.map(s=>Array.isArray(s)?s.filter(p=>Array.isArray(p)&&Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1]))&&Math.abs(Number(p[0]))<=90&&Math.abs(Number(p[1]))<=180).map(p=>[Number(p[0]),Number(p[1])]):[]).filter(s=>s.length>1):[];' +
    'const drawSegments=roadSegments.length?roadSegments:rawSegments;const layers=[];const warehouseLayers=[];warehouses.forEach(w=>{const marker=L.circleMarker([w.latitude,w.longitude],{radius:8,color:"#fff",weight:2,fillColor:"#f59e0b",fillOpacity:1}).addTo(map);marker.bindTooltip(w.name,{permanent:true,direction:"top",className:"warehouse-label"});marker.bindPopup("<b>"+w.name+"</b><br><a href=\""+w.mapUrl+"\" target=\"_blank\">Otwórz w Google Maps</a>");warehouseLayers.push(marker);});drawSegments.forEach(segment=>{const line=L.polyline(segment,{color:routeColor,weight:6,opacity:.96,lineCap:"round",lineJoin:"round",renderer}).addTo(map);layers.push(line);});' +
    'if(drawSegments.length){const first=drawSegments[0][0],last=drawSegments[drawSegments.length-1].slice(-1)[0];L.circleMarker(first,{radius:7,color:"#fff",weight:2,fillColor:"#22c55e",fillOpacity:1}).bindPopup("START").addTo(map);L.circleMarker(last,{radius:7,color:"#fff",weight:2,fillColor:"#ef4444",fillOpacity:1}).bindPopup("KONIEC").addTo(map);const bounds=L.featureGroup([...layers,...warehouseLayers]).getBounds();if(bounds.isValid()){const fit=()=>map.fitBounds(bounds,{padding:[22,22],maxZoom:16,animate:false});map.whenReady(()=>{fit();requestAnimationFrame(()=>{map.invalidateSize(true);fit();});setTimeout(()=>{map.invalidateSize(true);fit();},350);});}}' +
    'if(!drawSegments.length&&warehouseLayers.length){const b=L.featureGroup(warehouseLayers).getBounds();if(b.isValid())map.fitBounds(b,{padding:[22,22],maxZoom:13});}' +
    'window.setTripMapSize=function(width,height){const el=document.getElementById("map");if(el&&width>0&&height>0){el.style.width=Math.round(width)+"px";el.style.height=Math.round(height)+"px";map.invalidateSize(true);}};window.addEventListener("resize",()=>map.invalidateSize(true));map.whenReady(()=>{setTimeout(()=>map.invalidateSize(true),100);});' +
    '}catch(error){const mapElement=document.getElementById("map");if(mapElement){mapElement.innerHTML="<div style=\'padding:16px;color:#fff;font:14px sans-serif\'>Nie udało się załadować mapy. Sprawdź połączenie internetowe i otwórz szczegóły ponownie.</div>";}console.error("Trip map initialization failed",error);}};' +
    'const leafletScript=document.createElement("script");leafletScript.src="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js";leafletScript.onload=()=>window.__startTripMap();leafletScript.onerror=()=>{leafletScript.onerror=()=>{const el=document.getElementById("map");if(el)el.textContent="Nie udało się pobrać biblioteki mapy.";};leafletScript.src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";};document.head.appendChild(leafletScript);' +
    '</script></body></html>';
};

export default function TripHistoryPanel({vehicleId,initialTripId='',personColors={P:'#4f8cff',M:'#8f6cff',L:'#35c98a'},shiftTimes={},warehouseGeo={}}) {
  const [trips, setTrips] = useState([]);
  const detailMapRef=useRef(null);
  const [historyRange,setHistoryRange] = useState('recent');
  const [selected, setSelected] = useState(null);
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [editPoint,setEditPoint]=useState(null);
  const [editError,setEditError]=useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [matchedSegments, setMatchedSegments] = useState([]);
  const [matchingStatus, setMatchingStatus] = useState('');
  const [driverFilter,setDriverFilter]=useState('all');
  const [periodFilter,setPeriodFilter]=useState('all');
  const [dateFilter,setDateFilter]=useState('');
  const [shiftFilter,setShiftFilter]=useState('all');
  const routeForTrip=trip=>getTripWarehouseRoute(trip,warehouseGeo);
  useEffect(() => {
    let active = true;
    let inFlight = false;
    const loadTrips = async (manual = false) => {
      if (!vehicleId || inFlight) return;
      inFlight = true;
      if (manual && active) setRefreshing(true);
      try {
        const rows = await apiGetGpsTrips(vehicleId,{range:historyRange});
        if (active) { setTrips(rows || []); setError(''); }
      } catch (e) {
        if (active) setError(String(e?.message || 'Nie udało się pobrać historii tras'));
      } finally {
        inFlight = false;
        if (manual && active) setRefreshing(false);
      }
    };
    if (!vehicleId) { setTrips([]); return () => { active = false; }; }
    loadTrips();
    const timer = setInterval(() => loadTrips(), 30000);
    return () => { active = false; clearInterval(timer); };
  }, [vehicleId,historyRange]);
  const refreshTrips = async () => {
    if (refreshing || !vehicleId) return;
    setRefreshing(true);
    try { const rows = await apiGetGpsTrips(vehicleId); setTrips(rows || []); setError(''); }
    catch (e) { setError(String(e?.message || 'Nie udało się odświeżyć historii tras')); }
    finally { setRefreshing(false); }
  };
  const openTrip = async trip => {
    try {
      setLoading(true); setError(''); setMatchedSegments([]);
      setMatchingStatus('Dopasowywanie śladu do dróg…');
      const result = await apiGetGpsTrip(vehicleId, trip.id, {matched:true,range:historyRange});
      const detail = result?.trip || result;
      setSelected(detail);
      const segments = result?.matched === true && Array.isArray(result?.matchedSegments) ? result.matchedSegments : [];
      setMatchedSegments(segments);
      setMatchingStatus(result?.matched ? 'Ślad dopasowany do przebiegu dróg' : 'Pokazano oczyszczony ślad GPS, dopasowanie drogowe niedostępne');
    } catch (e) { setError(String(e?.message || 'Nie udało się otworzyć trasy')); }
    finally { setLoading(false); }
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
  const colorForTrip=trip=>trip.driverColor||personColors[trip.driverKey]||'#94a3b8';
  const tripsByDriver = filteredTrips.reduce((groups,trip)=>{const key=trip.driverKey||'UNASSIGNED';let group=groups.find(item=>item.key===key);if(!group){group={key,label:trip.driverName||'Nieprzypisany kierowca',trips:[]};groups.push(group);}group.trips.push(trip);return groups;},[]);
  const shiftSummary=filteredTrips.reduce((groups,trip)=>{const d=new Date(trip.startedAt);const shiftDate=trip.shiftDate||d.toLocaleDateString('sv-SE');const shiftNumber=Number(trip.shiftNumber)||(()=>{const minute=d.getHours()*60+d.getMinutes(),firstStart=Number(shiftTimes.firstStart??360),firstEnd=Number(shiftTimes.firstEnd??1080);return firstEnd>firstStart?(minute>=firstStart&&minute<firstEnd?1:2):(minute>=firstStart||minute<firstEnd?1:2);})();const first=shiftNumber===1;const key=(trip.driverKey||'UNASSIGNED')+'_'+shiftDate+'_'+shiftNumber;let g=groups.find(x=>x.key===key);if(!g){g={key,driver:trip.driverName||'Nieprzypisany',date:new Date(shiftDate+'T12:00:00').toLocaleDateString('pl-PL'),shift:first?'I':'II',count:0,distance:0,driving:0,stops:0,max:0};groups.push(g);}g.count++;g.distance+=Number(trip.distanceKm)||0;g.driving+=Number(trip.drivingSeconds)||0;g.stops+=Number(trip.stopSeconds)||0;g.max=Math.max(g.max,Number(trip.maxSpeedKmh)||0);return groups;},[]);
  const savePointEdit=async()=>{try{setEditError('');await apiPatchGpsPoint(vehicleId,editPoint.id,{latitude:Number(editPoint.latitude),longitude:Number(editPoint.longitude),speedKmh:editPoint.speedKmh===''?null:Number(editPoint.speedKmh),accuracy:editPoint.accuracy===''?null:Number(editPoint.accuracy)});const detail=await apiGetGpsTrip(vehicleId,selected.id,{range:historyRange});setSelected(detail);setSelectedPoint(null);setEditPoint(null);const rows=await apiGetGpsTrips(vehicleId);setTrips(rows||[]);}catch(e){setEditError(String(e?.message||'Nie udało się zapisać korekty'));}};
  const historyStats = filteredTrips.reduce((a,t)=>({km:a.km+(Number(t.distanceKm)||0),seconds:a.seconds+(Number(t.durationSeconds)||0),count:a.count+1}),{km:0,seconds:0,count:0});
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
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:14,marginBottom:12}}>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:22,fontWeight:'900'}}>{historyStats.km.toFixed(1)}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Kilometry</Text></View>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:22,fontWeight:'900'}}>{historyStats.count}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Trasy</Text></View>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:18,fontWeight:'900'}}>{fmtDuration(historyStats.seconds)}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Czas przejazdów</Text></View>
    </View>
    {filteredTrips.length ? filteredTrips.map(trip => <TouchableOpacity key={trip.id} style={[row,{paddingVertical:14}]} disabled={loading} onPress={() => openTrip(trip)}>
      <Text style={{color:'#aeb8c8',fontSize:13}}>{new Date(trip.startedAt).toLocaleDateString('pl-PL',{day:'numeric',month:'long',year:'numeric'})}</Text>
      <Text style={{color:'#fff',fontSize:17,fontWeight:'900',marginTop:5}}>{Number(trip.distanceKm).toFixed(1)} km · {fmtDuration(trip.durationSeconds)}</Text>
      <Text style={sub}>{new Date(trip.startedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})} do {new Date(trip.endedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})} · {trip.averageSpeedKmh} km/h śr. ›</Text>{routeForTrip(trip).label ? <Text style={{color:'#fbbf24',fontSize:13,fontWeight:'800',marginTop:5}}>🏭 {routeForTrip(trip).label}</Text> : null}
    </TouchableOpacity>) : <Text style={sub}>Brak zapisanych przejazdów w tym zakresie.</Text>}
    <Modal visible={!!selected} transparent animationType="slide" onRequestClose={() => setSelected(null)}>
      <View style={{flex:1,backgroundColor:'rgba(0,0,0,0.78)',justifyContent:'center',padding:12}}>
        <View style={{backgroundColor:'#141922',borderRadius:18,padding:14,maxHeight:'94%',borderWidth:1,borderColor:'#303a4a'}}>
          <ScrollView>
            <Text style={title}>📍 SZCZEGÓŁY PRZEJAZDU</Text>
            {selected ? <>
              <Text style={sub}>{new Date(selected.startedAt).toLocaleString('pl-PL')} do {new Date(selected.endedAt).toLocaleString('pl-PL')}</Text>
              <Text style={sub}>Dystans: {selected.distanceKm} km · czas całkowity: {fmtDuration(selected.durationSeconds)}</Text>{routeForTrip(selected).label ? <Text style={{color:'#fbbf24',fontSize:14,fontWeight:'900',marginTop:5}}>🏭 {routeForTrip(selected).label}</Text> : <Text style={sub}>Nie rozpoznano magazynu początkowego lub końcowego. Sprawdź kalibrację stref GPS.</Text>}
              <Text style={sub}>{matchingStatus || 'Mapa przejazdu'}</Text>
              <Text style={sub}>Czas jazdy: {fmtDuration(selected.drivingSeconds)} · postoje: {selected.stops?.length || 0}</Text>
              <Text style={sub}>Średnia podczas jazdy: {selected.averageSpeedKmh} km/h</Text>
              <Text style={sub}>Średnia z postojami: {selected.averageIncludingStopsKmh} km/h · maksymalna: {selected.maxSpeedKmh} km/h</Text>
              <View style={{height:260,marginTop:12,borderRadius:12,overflow:'hidden',backgroundColor:'#101722'}}>
                {Platform.OS === 'web' ? <iframe title="Mapa wybranego przejazdu" srcDoc={tripMapHtml(selected.points, selected.id, matchedSegments, colorForTrip(selected), warehouseGeo)} style={{width:'100%',height:'100%',border:0}} /> : <WebView ref={detailMapRef} key={selected.id} originWhitelist={['*']} mixedContentMode="compatibility" setSupportMultipleWindows={false} scrollEnabled={false} source={{html:tripMapHtml(selected.points, selected.id, matchedSegments, colorForTrip(selected), warehouseGeo),baseUrl:'https://www.openstreetmap.org/'}} javaScriptEnabled domStorageEnabled androidLayerType="hardware" onLayout={event=>{const {width,height}=event.nativeEvent.layout;if(width>0&&height>0)detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize('+Math.round(width)+','+Math.round(height)+'); true;');}} onLoadEnd={()=>detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight); setTimeout(()=>window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight),250); true;')} onMessage={event => { try { const message = JSON.parse(event.nativeEvent.data); if (message?.type === "gpsPoint" && message.point) setSelectedPoint(message.point); } catch {} }} style={{flex:1,width:"100%",alignSelf:"stretch"}} />}
              </View>

            </> : null}
          </ScrollView>
          <TouchableOpacity style={button} onPress={() => setSelected(null)}><Text style={buttonText}>ZAMKNIJ PRZEJAZD</Text></TouchableOpacity>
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
