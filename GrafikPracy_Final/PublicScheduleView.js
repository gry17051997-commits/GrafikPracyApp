import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {SafeAreaView, ScrollView, View, Text, TouchableOpacity, ActivityIndicator, StyleSheet} from 'react-native';
import {API_BASE_URL} from './apiClient';

const DEFAULT_PEOPLE = {
  P:{name:'Paweł Błoński',color:'#4f8cff'},
  M:{name:'Mateusz Liber',color:'#8f6cff'},
  L:{name:'Łukasz Kołodziej',color:'#35c98a'}
};
const DAYS=['Poniedziałek','Wtorek','Środa','Czwartek','Piątek','Sobota','Niedziela'];
const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const monday=d=>{const x=new Date(d);const n=x.getDay();x.setDate(x.getDate()+(n===0?-6:1-n));x.setHours(0,0,0,0);return x;};
const addDays=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x;};
const dateLabel=d=>d.toLocaleDateString('pl-PL',{day:'2-digit',month:'2-digit'});
const weekLabel=d=>{
  const end=addDays(d,6);
  return d.getFullYear()===end.getFullYear()?`${dateLabel(d)} – ${dateLabel(end)} ${end.getFullYear()}`:
    `${dateLabel(d)}.${d.getFullYear()} – ${dateLabel(end)}.${end.getFullYear()}`;
};
const objectMap=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const optionalString=value=>value==null||typeof value==='string';
const PUBLIC_READ_DEADLINE_MS=20000;
const viewerVisible=()=>typeof document==='undefined'||document.visibilityState!=='hidden';
function checkedSchedule(data,weekStart,weekId){
  // The public API returns both identities, including for a verified empty week.
  if(!objectMap(data)||data.weekId!==weekId||!objectMap(data.schedule)||data.schedule.weekId!==weekId||
    !objectMap(data.schedule.shifts)||!objectMap(data.schedule.config)||!objectMap(data.people)||!objectMap(data.personColors))
    throw new Error('Nie można potwierdzić grafiku wybranego tygodnia.');
  const dates=new Set(Array.from({length:7},(_,i)=>iso(addDays(weekStart,i))));
  for(const [key,row] of Object.entries(data.schedule.shifts)){
    const parts=/^shift_(\d{4}-\d{2}-\d{2})_([12])$/.exec(key);
    if(!parts||!dates.has(parts[1])||!objectMap(row)||row.shift!==Number(parts[2])||
      (row.person!==null&&(typeof row.person!=='string'||!row.person.trim()))||
      !optionalString(row.id)||!optionalString(row.warehouse)||!optionalString(row.startTime)||!optionalString(row.endTime))
      throw new Error('Nie można potwierdzić grafiku wybranego tygodnia.');
  }
  const config=data.schedule.config;
  if((config.hours!=null&&![8,10,12,'8','10','12'].includes(config.hours))||
    !optionalString(config.warehouse)||(config.times!=null&&(!objectMap(config.times)||
    ['s1','e1','s2','e2'].some(key=>!optionalString(config.times[key]))))||
    Object.values(data.people).some(person=>!objectMap(person)||typeof person.name!=='string')||
    Object.values(data.personColors).some(color=>typeof color!=='string'))
    throw new Error('Nie można potwierdzić grafiku wybranego tygodnia.');
  return data;
}

export default function PublicScheduleView({personKey}) {
  const [weekStart,setWeekStart]=useState(()=>monday(new Date()));
  const [showAll,setShowAll]=useState(false);
  const [result,setResult]=useState(null);
  const scopeRef=useRef(null),sequence=useRef(0),active=useRef(false),pendingRef=useRef(null),loaderRef=useRef(null);
  const weekId=iso(weekStart);
  // A→B→A gets a new identity, not merely the same week string.
  if(scopeRef.current?.weekId!==weekId)scopeRef.current={weekId};
  const scope=scopeRef.current;
  const scoped=result?.scope===scope?result:null;
  const payload=scoped?.payload??null;
  const loading=!scoped||scoped.phase==='loading';
  const error=scoped?.phase==='error'?scoped.error:'';
  const waiting=scoped?.phase==='waiting'||(scoped?.phase==='error'&&scoped.waiting===true);
  const current=scoped?.phase==='current';
  const stale=!!payload&&!current;
  const load=useCallback(async()=>{
    if(!active.current||scopeRef.current!==scope||!viewerVisible())return;
    // One physical transport per mounted viewer, including across week
    // changes. Neither an expired UI epoch nor abort() proves it settled.
    const pending=pendingRef.current;
    if(pending){
      if(pending.retired||pending.scope!==scope)setResult(previous=>
        previous?.scope===scope&&(previous.phase==='waiting'||(previous.phase==='error'&&previous.waiting))?previous:
          {scope,phase:'waiting',payload:previous?.scope===scope?previous.payload:null,error:''});
      return;
    }
    const seq=++sequence.current;
    const controller=typeof AbortController==='function'?new AbortController():null;
    let timer;
    const request={scope,retired:false,cancel(){
      if(request.retired)return;
      request.retired=true;clearTimeout(timer);
      try{controller?.abort();}catch{} // The physical latch remains held regardless.
    }};
    const valid=()=>!request.retired&&active.current&&scopeRef.current===scope&&sequence.current===seq&&viewerVisible();
    pendingRef.current=request;
    setResult(previous=>({scope,phase:'loading',payload:previous?.scope===scope?previous.payload:null,error:''}));
    // This deadline invalidates the UI result and asks the transport to stop.
    // It does not release the physical read, even without effective abort.
    timer=setTimeout(()=>{
      if(valid())setResult(previous=>({scope,phase:'error',payload:previous?.scope===scope?previous.payload:null,
        error:'Przekroczono czas pobierania grafiku.',waiting:true}));
      request.cancel();
    },PUBLIC_READ_DEADLINE_MS);
    try{
      if(!API_BASE_URL)throw new Error('Brak konfiguracji centralnego API.');
      const response=await fetch(API_BASE_URL+'/public/schedule?weekId='+encodeURIComponent(scope.weekId),controller?{signal:controller.signal}:undefined);
      // A fetch can resolve at headers. Retain the latch until its body or
      // transport rejection also settles, even for a retired UI epoch.
      const data=await response.json();
      if(!valid())return;
      if(!response.ok)throw new Error(typeof data?.error==='string'?data.error:'Nie udało się pobrać grafiku.');
      const checked=checkedSchedule(data,weekStart,scope.weekId);
      if(valid())setResult({scope,phase:'current',payload:checked,error:''});
    }catch(e){
      if(valid())setResult(previous=>({scope,phase:'error',payload:previous?.scope===scope?previous.payload:null,
        error:typeof e?.message==='string'&&e.message?e.message:'Błąd połączenia z serwerem.'}));
    }finally{
      clearTimeout(timer);
      if(pendingRef.current===request){
        pendingRef.current=null;
        // Only a genuinely settled read opens the next slot. The installed
        // loader checks visibility, active mount and current scope itself.
        if(request.retired)loaderRef.current?.();
      }
    }
  },[scope,weekStart]);
  useEffect(()=>{
    active.current=true;loaderRef.current=load;
    const visibilityDocument=typeof document==='undefined'?null:document;
    let timer=null,wasVisible=viewerVisible();
    const stopPolling=()=>{if(timer!==null){clearInterval(timer);timer=null;}};
    const retire=()=>{
      sequence.current++;
      const request=pendingRef.current;
      if(request?.scope===scope)request.cancel();
    };
    const pause=()=>{
      stopPolling();retire();
      setResult(previous=>({scope,phase:'paused',payload:previous?.scope===scope?previous.payload:null,error:''}));
    };
    const resume=()=>{
      load();
      timer=setInterval(load,15000);
    };
    const visibilityChanged=()=>{
      if(!active.current||scopeRef.current!==scope)return;
      const visible=viewerVisible();
      if(visible===wasVisible)return;
      wasVisible=visible;
      if(visible)resume();else pause();
    };
    if(wasVisible)resume();else pause();
    visibilityDocument?.addEventListener?.('visibilitychange',visibilityChanged);
    return()=>{
      if(loaderRef.current===load)loaderRef.current=null;
      active.current=false;stopPolling();retire();
      visibilityDocument?.removeEventListener?.('visibilitychange',visibilityChanged);
    };
  },[load]);
  const people=useMemo(()=>{const merged={...DEFAULT_PEOPLE,...(payload?.people||{})};for(const [key,color] of Object.entries(payload?.personColors||{})){if(merged[key])merged[key]={...merged[key],color};}return merged;},[payload]);
  const shifts=payload?.schedule?.shifts||{};
  const config=payload?.schedule?.config||{};
  const times=config.times||((Number(config.hours)||10)===12?{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'});
  const selected=people[personKey]||DEFAULT_PEOPLE[personKey];
  const rows=Array.from({length:7},(_,di)=>{
    const date=iso(addDays(weekStart,di));
    const slots=[1,2].map(slot=>shifts['shift_'+date+'_'+slot]).filter(s=>s&&s.person&&(showAll||s.person===personKey));
    return {di,date,slots};
  });
  return <SafeAreaView style={styles.safe}>
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>GRAFIK PRACY</Text>
        <Text style={styles.title}>{showAll?'Grafik wszystkich pracowników':(selected?.name||'Grafik pracownika')}</Text>
        <Text style={styles.sub}>{showAll?'Tygodniowy harmonogram zespołu':'Twój tygodniowy harmonogram'}</Text>
      </View>
      <View style={styles.weekNav}>
        <TouchableOpacity accessibilityLabel="Poprzedni tydzień" style={styles.navBtn} onPress={()=>setWeekStart(d=>addDays(d,-7))}><Text style={styles.navText}>‹</Text></TouchableOpacity>
        <View style={{flex:1,alignItems:'center'}}><Text style={styles.weekTitle}>{weekLabel(weekStart)}</Text><TouchableOpacity onPress={()=>setWeekStart(monday(new Date()))}><Text style={styles.today}>WRÓĆ DO AKTUALNEGO TYGODNIA</Text></TouchableOpacity></View>
        <TouchableOpacity accessibilityLabel="Następny tydzień" style={styles.navBtn} onPress={()=>setWeekStart(d=>addDays(d,7))}><Text style={styles.navText}>›</Text></TouchableOpacity>
      </View>
      <TouchableOpacity style={[styles.toggle,!showAll&&styles.toggleActive]} onPress={()=>setShowAll(v=>!v)}>
        <Text style={styles.toggleText}>{showAll?'Pokaż tylko mój grafik':'Pokaż grafik wszystkich pracowników'}</Text>
      </TouchableOpacity>
      {loading&&!payload?<View style={styles.center}><ActivityIndicator size="large" color="#69a2ff"/><Text accessibilityLiveRegion="polite" style={styles.muted}>Ładowanie grafiku…</Text></View>:null}
      {scoped?.phase==='paused'&&!payload?<Text accessibilityLiveRegion="polite" style={styles.muted}>Odświeżanie wstrzymane do powrotu do widoku.</Text>:null}
      {waiting&&!error&&!payload?<Text accessibilityLiveRegion="polite" style={styles.muted}>Oczekiwanie na zakończenie poprzedniego odczytu.</Text>:null}
      {stale?<Text accessibilityLiveRegion="polite" style={styles.stale}>Poprzednie dane tego tygodnia są nieaktualne. {scoped?.phase==='paused'?'Odświeżanie po powrocie do widoku.':waiting?'Oczekiwanie na zakończenie poprzedniego odczytu.':loading?'Odświeżanie…':'Sprawdź połączenie i ponów odczyt.'}</Text>:null}
      {error?<View style={styles.error}><Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.errorText}>{error}</Text>{waiting?<Text style={styles.muted}>Oczekiwanie na zakończenie poprzedniego odczytu.</Text>:null}<TouchableOpacity accessibilityRole="button" disabled={waiting} accessibilityState={{disabled:waiting}} onPress={load}><Text style={styles.retry}>SPRÓBUJ PONOWNIE</Text></TouchableOpacity></View>:null}
      {payload&&rows.map(({di,date,slots})=><View key={date} style={styles.day}>
        <View style={styles.dayHead}><Text style={styles.dayName}>{DAYS[di]}</Text><Text style={styles.dayDate}>{dateLabel(addDays(weekStart,di))}</Text></View>
        {slots.length?slots.map((shift,index)=>{
          const person=Object.prototype.hasOwnProperty.call(people,shift.person)?people[shift.person]:{name:'Pracownik spoza bieżącej listy',color:'#64748b'};
          const start=shift.startTime||(shift.shift===1?times.s1:times.s2);
          const end=shift.endTime||(shift.shift===1?times.e1:times.e2);
          return <View key={shift.id||shift.shift||index} style={[styles.shift,{borderLeftColor:person.color||'#64748b'}]}>
            <View style={{flex:1}}><Text style={styles.person}>{showAll?person.name+(person.archived===true?' (archiwalny)':''):'Zmiana '+(shift.shift||index+1)}</Text><Text style={styles.details}>{start||'--:--'} – {end||'--:--'} · {shift.warehouse||config.warehouse||'Magazyn nieokreślony'}</Text></View>
            {showAll?<Text style={[styles.shiftTag,{color:person.color||'#fff'}]}>ZMIANA {shift.shift||index+1}</Text>:null}
          </View>;
        }):<View style={styles.off}><Text style={styles.offText}>{stale?'Brak potwierdzenia aktualnej zmiany':showAll?'Brak obsadzonych zmian':'Wolne'}</Text></View>}
      </View>)}
      <Text style={styles.footer}>Grafik aktualizuje się automatycznie po zapisaniu zmian przez administratora.</Text>
    </ScrollView>
  </SafeAreaView>;
}

const styles=StyleSheet.create({
  safe:{flex:1,backgroundColor:'#0b1220'},
  content:{width:'100%',maxWidth:760,alignSelf:'center',padding:16,paddingBottom:36},
  header:{paddingVertical:16},
  eyebrow:{color:'#75a7ff',fontSize:11,fontWeight:'900',letterSpacing:2},
  title:{color:'#f8fafc',fontSize:27,fontWeight:'900',marginTop:5},
  sub:{color:'#94a3b8',fontSize:13,marginTop:4},
  weekNav:{flexDirection:'row',alignItems:'center',backgroundColor:'#151f30',borderRadius:14,padding:8,marginBottom:12},
  navBtn:{width:44,height:44,alignItems:'center',justifyContent:'center',borderRadius:10,backgroundColor:'#26364e'},
  navText:{fontSize:30,color:'#fff',lineHeight:34},
  weekTitle:{fontSize:15,fontWeight:'800',color:'#f8fafc'},
  today:{fontSize:10,fontWeight:'900',color:'#75a7ff',marginTop:5},
  toggle:{minHeight:48,justifyContent:'center',alignItems:'center',padding:12,borderRadius:12,backgroundColor:'#26364e',marginBottom:14},
  toggleActive:{backgroundColor:'#1d4ed8'},
  toggleText:{color:'#fff',fontSize:13,fontWeight:'800'},
  day:{backgroundColor:'#151f30',borderRadius:14,padding:13,marginBottom:10,borderWidth:1,borderColor:'#26364e'},
  dayHead:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:8},
  dayName:{color:'#f8fafc',fontSize:15,fontWeight:'900'},
  dayDate:{color:'#94a3b8',fontSize:12},
  shift:{flexDirection:'row',alignItems:'center',backgroundColor:'#202d40',borderRadius:9,padding:11,marginTop:6,borderLeftWidth:4},
  person:{color:'#fff',fontSize:14,fontWeight:'800'},
  details:{color:'#cbd5e1',fontSize:12,marginTop:4},
  shiftTag:{fontSize:10,fontWeight:'900'},
  off:{padding:12,backgroundColor:'#101827',borderRadius:9},
  offText:{color:'#94a3b8',fontSize:13,fontWeight:'700'},
  footer:{color:'#64748b',fontSize:11,textAlign:'center',marginTop:14},
  center:{padding:30,alignItems:'center',gap:10},
  muted:{color:'#94a3b8',marginTop:8},
  stale:{color:'#fef3c7',backgroundColor:'#78350f',padding:12,borderRadius:12,marginBottom:12},
  error:{backgroundColor:'#451a1a',padding:14,borderRadius:12,marginBottom:12},
  errorText:{color:'#fecaca',fontWeight:'700'},
  retry:{color:'#fff',fontWeight:'900',marginTop:10}
});
