import React,{createContext,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {AppState,Platform,Text,TouchableOpacity,View,StyleSheet} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {openAvailabilitySession,openKamagSession} from './apiClient';
import {layerPresentation,layerProjectionMessage,layerScopeKey,readLayer,makeLayerSnapshot,layerBadges,projectEffectiveKamagTiles} from './scheduleLayers.mjs';
import {plusDays,localIso} from './kamagViewModel.mjs';

const Layers=createContext(null);
const DelegatedKamag=createContext(null);
const empty={};
// Shared local preference ordering across the weekly and range views. Only
// raw layer switches are kept, never a schedule, grant, or token.
const layerPreferenceWrites=new Map();
export async function readScheduleLayerPreference(key){
  for(;;){
    const pending=layerPreferenceWrites.get(key);
    if(pending){
      try{await pending.promise;}catch{}
      if(layerPreferenceWrites.get(key)!==pending)continue;
      if(pending.failed)return {value:'0',error:true};
    }
    const value=await AsyncStorage.getItem(key);
    if(layerPreferenceWrites.get(key)!==pending)continue;
    if(![null,'0','1'].includes(value))throw Error('LAYER_PREFERENCE');
    return {value,error:false};
  }
}
export function writeScheduleLayerPreference(key,value){
  if(!['0','1'].includes(value))throw Error('LAYER_PREFERENCE');
  const previous=layerPreferenceWrites.get(key),next={failed:false};
  next.promise=(previous?.promise.catch(()=>{})??Promise.resolve()).then(()=>AsyncStorage.setItem(key,value));
  layerPreferenceWrites.set(key,next);
  next.promise.catch(()=>{next.failed=true;});
  return next.promise;
}
function useLayer(kind,scope,allowed,days,times){
  const {uid,admin,personKey,week}=scope;
  const key=kind+'-overlay-v1:'+uid,scopeKey=layerScopeKey(scope);
  const [preference,setPreference]=useState(null),preferenceGeneration=useRef(0);
  const enabled=preference?.key===key?preference.enabled:null;
  const [data,setData]=useState(null);
  const [saveError,setSaveError]=useState(false);
  useEffect(()=>{
    if(!allowed)return;
    const generation=++preferenceGeneration.current;
    let live=true;
    readScheduleLayerPreference(key).then(({value,error})=>{
      if(live&&generation===preferenceGeneration.current){setPreference({key,enabled:value==='1'||kind==='availability'&&value===null});setSaveError(error);}
    }).catch(()=>{if(live&&generation===preferenceGeneration.current){setPreference({key,enabled:false});setSaveError(true);}});
    return ()=>{live=false;preferenceGeneration.current++;};
  },[allowed,key]);
  useEffect(()=>{
    if(!enabled||!allowed)return;
    let generation=0,nativeState=AppState.currentState;
    const visible=()=>(typeof document==='undefined'||!document.hidden)&&(Platform.OS==='web'?(!nativeState||nativeState==='active'):nativeState==='active');
    let foreground=visible();
    async function refresh(){
      if(!foreground||!visible())return;
      const request=++generation;
      setData(null);
      try{
        const rows=await readLayer(kind,{uid,admin,personKey,week},openKamagSession,openAvailabilitySession);
        if(request===generation&&foreground&&visible())setData({scopeKey,rows});
      }catch{
        if(request===generation&&foreground&&visible())setData({scopeKey,error:true});
      }
    }
    if(foreground)refresh();
    const timer=setInterval(()=>{if(foreground)refresh();},30000);
    const visibility=()=>{
      const next=visible();
      if(next===foreground)return;
      generation++;setData(null);foreground=next;
      if(foreground)refresh();
    };
    const sub=AppState.addEventListener('change',state=>{nativeState=state;visibility();});
    if(typeof document!=='undefined')document.addEventListener('visibilitychange',visibility);
    return ()=>{generation++;clearInterval(timer);sub?.remove();if(typeof document!=='undefined')document.removeEventListener('visibilitychange',visibility);};
  },[enabled,allowed,kind,uid,admin,personKey,week]);
  const current=allowed&&enabled&&data?.scopeKey===scopeKey?data:null;
  const presentation=useMemo(()=>current?.rows?layerPresentation(kind,scope,days,times,current.rows):{marks:empty,reason:null,intervals:[]},[current,kind,scopeKey,days,times]);
  const {marks,reason,intervals}=presentation;
  const selectedKamag=useMemo(()=>{
    if(kind!=='kamag'||!scope.admin||!current?.rows)return null;
    try{return projectEffectiveKamagTiles(week,current.rows);}
    catch{return null;}
  },[current,kind,scope.admin,week]);
  function toggle(){
    if(!allowed||enabled===null)return;
    setData(null);
    setSaveError(false);
    const generation=++preferenceGeneration.current;
    setPreference({key,enabled:!enabled});
    writeScheduleLayerPreference(key,enabled?'0':'1').catch(()=>{
      if(generation===preferenceGeneration.current){setData(null);setPreference({key,enabled:false});setSaveError(true);}
    });
  }
  const sourceReady=kind!=='kamag'||!!selectedKamag;
  const hasMarks=kind==='kamag'&&selectedKamag?Object.values(selectedKamag).some(day=>day.slots.some(list=>list.length)||day.outside.length):!!marks&&Object.keys(marks).length>0;
  const status=enabled&&reason?layerProjectionMessage(reason):enabled&&(current?.error||current?.rows&&!sourceReady)?'Nie udało się potwierdzić danych':
    enabled&&!current?'Pobieranie…':enabled&&!hasMarks?'Brak oznaczeń w tygodniu':'';
  return {kind,enabled,ready:!!current?.rows&&!!marks&&!current.error&&sourceReady,marks:marks||empty,toggle,status,saveError,intervals,...(kind==='kamag'?{selectedKamag}:{})};
}

const durationLabel=minutes=>Math.floor(minutes/60)+' h'+(minutes%60?' '+minutes%60+' min':'');
function Control({layer,label,legend}){
  const {kind,enabled,toggle,status,saveError,intervals}=layer;
  return <View style={styles.control}>
    <TouchableOpacity testID={kind+'-overlay-toggle'} accessibilityRole="switch"
      accessibilityLabel={label} accessibilityState={{checked:!!enabled,disabled:enabled===null}}
      disabled={enabled===null} onPress={toggle} style={styles.button}>
      <Text style={[styles.label,styles[kind]]}>{label}</Text>
      <Text style={styles.title}>{enabled===null?'…':enabled?'WŁ.':'WYŁ.'}</Text>
    </TouchableOpacity>
    <Text style={styles.hint}>{legend}</Text>
    {!!status&&<Text accessibilityLiveRegion="polite" style={styles.hint}>{status}</Text>}
    {enabled&&kind==='kamag'&&intervals?.length>0&&<View testID="kamag-confirmed-intervals-dst" style={styles.intervalCard}>
      <Text style={styles.title}>KAMAG · potwierdzone własne przedziały (tylko odczyt)</Text>
      <Text style={styles.hint}>Przedziały z serwera, bez przypisywania do komórek grafiku i bez zmiany rozliczeń.</Text>
      {intervals.map((row,i)=><View key={row.startDate+row.startTime+i} style={styles.intervalRow}>
        <Text style={styles.title}>{row.kind==='D'?'D · dzienna':row.kind==='N'?'N · nocna':'Plan nietypowy'}</Text>
        <Text style={styles.hint}>{row.startDate} {row.startTime} → {row.endDate} {row.endTime} (Europe/Warsaw)</Text>
        {row.nominalWallMinutes!==null&&<Text style={styles.hint}>Nominalny plan zegarowy: {durationLabel(row.nominalWallMinutes)}</Text>}
        <Text style={styles.hint}>Upływ czasu między godzinami planu: {durationLabel(row.elapsedMinutes)} (nie czas wykonania)</Text>
      </View>)}
    </View>}
    {saveError&&<Text style={styles.hint}>Nie udało się zapamiętać ustawienia.</Text>}
  </View>;
}

// The delegated grant is view-only. This provider never publishes to the
// ordinary layer snapshot or any explicit export renderer.
export function OwnerKamagDisplay({week,days,times,rows,geometryConfirmed,children}){
  const projection=useMemo(()=>{
    if(!rows||!geometryConfirmed)return null;
    try{
      if(!Array.isArray(rows)||!Array.isArray(days)||days.length!==7||days.some(day=>day?.shifts?.length!==2))throw Error('INVALID_SLOT');
      const dates=days.map((day,i)=>plusDays(week,i)),marks={};
      // Retain the previous geometry admission without using its time slices
      // for delegated display. Each already-redacted tile stays on its start date.
      if(rows.length)days.forEach((day,i)=>day.shifts.forEach((shift,j)=>{
        const a=shift.startTime||times['s'+(j+1)],b=shift.endTime||times['e'+(j+1)];
        if(!a||!b||a===b)throw Error('INVALID_SLOT');
        localIso(dates[i],a);localIso(b<a?plusDays(dates[i],1):dates[i],b);
      }));
      for(const row of rows){
        const index=dates.indexOf(row?.date);
        if(index<0||![0,1,'gap'].includes(row.slot)||typeof row.label!=='string'||typeof row.time!=='string'||
          (row.planText!=null&&typeof row.planText!=='string'))throw Error('INVALID_SLOT');
        (marks[index+':'+row.slot]??=[]).push({kind:'kamag',label:row.label,time:row.time,
          ...(row.planText?{planText:row.planText}:{}),delegated:true,...(row.slot==='gap'?{delegatedNeutral:true}:{})});
      }
      return marks;
    }catch{return null;}
  },[week,days,times,rows,geometryConfirmed]);
  return <DelegatedKamag.Provider value={projection}>
    {rows&&rows.length>0&&!projection&&<Text accessibilityRole="alert" style={styles.hint}>Nie można potwierdzić godzin głównego grafiku. Oznaczenia KAMAG nie zostały rozmieszczone.</Text>}
    {children}
  </DelegatedKamag.Provider>;
}

export function SlotMarks({day,slot='gap',snapshot,people,personFilter='all',fullKamag=false}){
  const context=useContext(Layers);
  const current=snapshot===undefined?context?.snapshot:snapshot;
  const delegated=useContext(DelegatedKamag);
   const labels=[...layerBadges(current,day,slot,people||context?.people||{},personFilter),
     ...(snapshot===undefined&&personFilter==='all'?(delegated?.[day+':'+slot]||[]):[])];
  if(!labels.length)return null;
  const selectedCell=fullKamag&&snapshot!==undefined&&personFilter!=='all'&&(slot===0||slot===1);
  return <View style={[styles.badges,selectedCell&&{flexGrow:1,justifyContent:'center'}]}>
    {slot==='gap'&&<Text style={styles.gap}>{labels.every(b=>b.delegatedNeutral)?'KAMAG · bez przypisania do I/II':labels.every(b=>b.legacy)?'Dawny wpis · bez przypisania do I/II':'Poza zmianami'}</Text>}
    {labels.map((badge,i)=>{
      const continuation=badge.continuation?'Kontynuacja '+(badge.kind==='kamag'?'zmiany ':'niedostępności ')+badge.continuation+'\n':'';
      if(selectedCell&&badge.kind==='kamag')return <View key={badge.kind+i} testID={'selected-kamag-cell-'+day+'-'+slot+'-'+i} style={{alignSelf:'stretch',flexGrow:1,minHeight:44,justifyContent:'center',padding:5,backgroundColor:badge.label.startsWith('KAMAG · fakt')?'#1e3a8a':'#5b21b6',borderRadius:3}}><Text style={{color:'#ffffff',fontSize:12,fontWeight:'900',textAlign:'center'}}>{badge.label}</Text><Text style={{color:'#ffffff',fontSize:13,fontWeight:'900',textAlign:'center'}} accessibilityLabel={continuation+badge.label+' '+badge.time} >{badge.time}</Text>{!!badge.planText&&<Text style={{color:'#ffffff',fontSize:10,fontWeight:'700',textAlign:'center'}}>{badge.planText}</Text>}</View>;
      return <Text key={badge.kind+i} style={[styles.label,styles[badge.kind]]}
        accessibilityLabel={continuation+badge.label+' '+badge.time+(badge.delegated&&badge.planText?' '+badge.planText:'')}>{continuation+badge.label+'\n'+badge.time+(badge.planText?'\n'+badge.planText:'')}</Text>;
    })}
  </View>;
}

// Identity/role/week are keyed by the parent. Publish only the sanitized,
// current presentation snapshot for the sibling export modal, not the API data.
export default function ScheduleLayers({scope,days,times,people,graphicRef,onSnapshot,children}){
  const kamag=useLayer('kamag',scope,scope.admin,days,times);
  const availability=useLayer('availability',scope,true,days,times);
  const layers=scope.admin?[kamag,availability]:[availability];
  const serialized=JSON.stringify(makeLayerSnapshot(scope,days,times,layers));
  const snapshot=useMemo(()=>JSON.parse(serialized),[serialized]);
  useLayoutEffect(()=>{onSnapshot?.(serialized);},[serialized,onSnapshot]);
  useLayoutEffect(()=>()=>onSnapshot?.(null),[onSnapshot]);
  return <>
    <View style={styles.panel}>
      <Text style={styles.title}>Widoczność w grafiku</Text>
      {scope.admin&&<Control layer={kamag} label="KAMAG" legend="KAMAG · plan, fakt · czas wykonania"/>}
      <Control layer={availability} label="Niedostępność" legend={scope.admin?'N · zajętość pracownika ze wszystkich źródeł':'N · moja niedostępność'}/>
      <Text style={styles.hint}>+1 oznacza następny dzień. Ukrycie oznaczeń nie wyłącza blokady kolizji.</Text>
    </View>
    <Layers.Provider value={{snapshot,people}}>
      <View collapsable={false} ref={graphicRef}>{children}</View>
    </Layers.Provider>
  </>;
}

const styles=StyleSheet.create({
  panel:{backgroundColor:'#191d26',borderColor:'#303745',borderWidth:1,borderRadius:13,padding:12,marginBottom:10,gap:6},
  title:{fontSize:15,fontWeight:'800',color:'#f8fafc'},
  control:{borderTopColor:'#475569',borderTopWidth:1,paddingBottom:4},
  button:{minHeight:46,flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:6},
  hint:{color:'#cbd5e1',fontSize:12},
  intervalCard:{borderWidth:1,borderColor:'#9a6c22',backgroundColor:'#29231a',borderRadius:10,padding:8,marginTop:8,gap:5},
  intervalRow:{borderTopWidth:1,borderColor:'#66522d',paddingTop:5,marginTop:4},
  badges:{alignSelf:'stretch',minWidth:0,gap:3,marginTop:4},
  label:{fontSize:11,fontWeight:'700',textAlign:'center',flexShrink:1,borderRadius:5,padding:3},
  kamag:{backgroundColor:'#fef3c7',color:'#78350f'},
  availability:{backgroundColor:'#dbeafe',color:'#1e3a8a'},
  gap:{backgroundColor:'#334155',color:'#fff',textAlign:'center',fontSize:12}
});
