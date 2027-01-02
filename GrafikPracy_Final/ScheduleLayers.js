import React,{createContext,useContext,useEffect,useLayoutEffect,useMemo,useState} from 'react';
import {AppState,Text,TouchableOpacity,View,StyleSheet} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {openAvailabilitySession,openKamagSession} from './apiClient';
import {layerPresentation,layerProjectionMessage,layerScopeKey,readLayer,makeLayerSnapshot,layerBadges,project} from './scheduleLayers.mjs';

const Layers=createContext(null);
const DelegatedKamag=createContext(null);
const empty={};
function useLayer(kind,scope,allowed,days,times){
  const {uid,admin,personKey,week}=scope;
  const key=kind+'-overlay-v1:'+uid,scopeKey=layerScopeKey(scope);
  const [enabled,setEnabled]=useState(null);
  const [data,setData]=useState(null);
  const [saveError,setSaveError]=useState(false);
  useEffect(()=>{
    if(!allowed)return;
    let live=true;
    AsyncStorage.getItem(key).then(value=>{if(live){if(![null,'0','1'].includes(value)){setEnabled(false);setSaveError(true);}else setEnabled(value==='1'||kind==='availability'&&value===null);}})
      .catch(()=>{if(live){setEnabled(false);setSaveError(true);}});
    return ()=>{live=false;};
  },[allowed,key]);
  useEffect(()=>{
    if(!enabled||!allowed)return;
    let generation=0,nativeState=AppState.currentState;
    const visible=()=>(typeof document==='undefined'||!document.hidden)&&(!nativeState||nativeState==='active');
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
  function toggle(){
    if(!allowed||enabled===null)return;
    setData(null);
    setSaveError(false);
    setEnabled(!enabled);
    AsyncStorage.setItem(key,enabled?'0':'1').catch(()=>setSaveError(true));
  }
  const status=enabled&&reason?layerProjectionMessage(reason):enabled&&current?.error?'Nie udało się potwierdzić danych':
    enabled&&!current?'Pobieranie…':enabled&&!Object.keys(marks).length?'Brak oznaczeń w tygodniu':'';
  return {kind,enabled,ready:!!current?.rows&&!!marks&&!current.error,marks:marks||empty,toggle,status,saveError,intervals};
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
      if(!Array.isArray(days)||days.length!==7||days.some(day=>day?.shifts?.length!==2))throw Error('INVALID_SLOT');
      return {projected:[{kind:'kamag',marks:project(week,days,times,rows)}]};
    }catch{return null;}
  },[week,days,times,rows,geometryConfirmed]);
  return <DelegatedKamag.Provider value={projection}>
    {rows&&rows.length>0&&!projection&&<Text accessibilityRole="alert" style={styles.hint}>Nie można potwierdzić godzin głównego grafiku. Oznaczenia KAMAG nie zostały rozmieszczone.</Text>}
    {children}
  </DelegatedKamag.Provider>;
}

export function SlotMarks({day,slot='gap',snapshot,people,personFilter='all'}){
  const context=useContext(Layers);
  const current=snapshot===undefined?context?.snapshot:snapshot;
  const delegated=useContext(DelegatedKamag);
   const labels=[...layerBadges(current,day,slot,people||context?.people||{},personFilter),
     ...(snapshot===undefined?layerBadges(delegated,day,slot,{},personFilter):[])];
  if(!labels.length)return null;
  return <View style={styles.badges}>
    {slot==='gap'&&<Text style={styles.gap}>Poza zmianami</Text>}
    {labels.map((badge,i)=>{
      const continuation=badge.continuation?'Kontynuacja '+(badge.kind==='kamag'?'zmiany ':'niedostępności ')+badge.continuation+'\n':'';
      return <Text key={badge.kind+i} style={[styles.label,styles[badge.kind]]}
        accessibilityLabel={continuation+badge.label+' '+badge.time}>{continuation+badge.label+'\n'+badge.time}</Text>;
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
