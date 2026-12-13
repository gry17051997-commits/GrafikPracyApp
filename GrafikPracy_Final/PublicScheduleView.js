import React, {useCallback, useEffect, useMemo, useState} from 'react';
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
const weekLabel=d=>`${dateLabel(d)} – ${dateLabel(addDays(d,6))} ${d.getFullYear()}`;

export default function PublicScheduleView({personKey}) {
  const [weekStart,setWeekStart]=useState(()=>monday(new Date()));
  const [showAll,setShowAll]=useState(false);
  const [payload,setPayload]=useState(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const load=useCallback(async()=>{
    if(!API_BASE_URL){setError('Brak konfiguracji centralnego API.');setLoading(false);return;}
    try{
      const response=await fetch(API_BASE_URL+'/public/schedule?weekId='+encodeURIComponent(iso(weekStart)));
      const data=await response.json();
      if(!response.ok)throw new Error(data?.error||'Nie udało się pobrać grafiku.');
      setPayload(data);setError('');
    }catch(e){setError(e?.message||'Błąd połączenia z serwerem.');}
    finally{setLoading(false);}
  },[weekStart]);
  useEffect(()=>{setLoading(true);load();const timer=setInterval(load,15000);return()=>clearInterval(timer);},[load]);
  const people=useMemo(()=>{const merged={...DEFAULT_PEOPLE,...(payload?.people||{})};for(const [key,color] of Object.entries(payload?.personColors||{})){if(merged[key])merged[key]={...merged[key],color};}return merged;},[payload]);
  const shifts=payload?.schedule?.shifts||{};
  const config=payload?.schedule?.config||{};
  const times=config.times||((Number(config.hours)||10)===12?{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'});
  const selected=people[personKey]||DEFAULT_PEOPLE[personKey];
  const visibleKeys=showAll?Object.keys(people).filter(k=>!people[k]?.archived):[personKey];
  const rows=Array.from({length:7},(_,di)=>{
    const date=iso(addDays(weekStart,di));
    const slots=[1,2].map(slot=>shifts['shift_'+date+'_'+slot]).filter(s=>s&&s.person&&visibleKeys.includes(s.person));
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
      {loading&&!payload?<View style={styles.center}><ActivityIndicator size="large" color="#69a2ff"/><Text style={styles.muted}>Ładowanie grafiku…</Text></View>:null}
      {error?<View style={styles.error}><Text style={styles.errorText}>{error}</Text><TouchableOpacity onPress={()=>{setLoading(true);load();}}><Text style={styles.retry}>SPRÓBUJ PONOWNIE</Text></TouchableOpacity></View>:null}
      {!loading&&payload&&rows.map(({di,date,slots})=><View key={date} style={styles.day}>
        <View style={styles.dayHead}><Text style={styles.dayName}>{DAYS[di]}</Text><Text style={styles.dayDate}>{dateLabel(addDays(weekStart,di))}</Text></View>
        {slots.length?slots.map((shift,index)=>{
          const person=people[shift.person]||{name:shift.person,color:'#64748b'};
          const start=shift.startTime||(shift.shift===1?times.s1:times.s2);
          const end=shift.endTime||(shift.shift===1?times.e1:times.e2);
          return <View key={shift.id||shift.shift||index} style={[styles.shift,{borderLeftColor:person.color||'#64748b'}]}>
            <View style={{flex:1}}><Text style={styles.person}>{showAll?person.name:'Zmiana '+(shift.shift||index+1)}</Text><Text style={styles.details}>{start||'--:--'} – {end||'--:--'} · {shift.warehouse||config.warehouse||'Magazyn nieokreślony'}</Text></View>
            {showAll?<Text style={[styles.shiftTag,{color:person.color||'#fff'}]}>ZMIANA {shift.shift||index+1}</Text>:null}
          </View>;
        }):<View style={styles.off}><Text style={styles.offText}>{showAll?'Brak obsadzonych zmian':'Wolne'}</Text></View>}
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
  error:{backgroundColor:'#451a1a',padding:14,borderRadius:12,marginBottom:12},
  errorText:{color:'#fecaca',fontWeight:'700'},
  retry:{color:'#fff',fontWeight:'900',marginTop:10}
});
