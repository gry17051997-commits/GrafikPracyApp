import React,{useEffect,useRef,useState} from 'react';
import {AppState,ScrollView,Text,View,StyleSheet} from 'react-native';
import {openAvailabilitySession} from './apiClient';
import {CalendarButton,MonthCalendar,TimeFields} from './KamagCalendar';
import {availabilityPayload,validateAvailability,markDays} from './kamagCalendar.mjs';
import {createId,periodBounds,warsawFields} from './kamagViewModel.mjs';

const messages={KAMAG_COLLISION:'Ten przedział koliduje z inną zmianą.',REVISION_CONFLICT:'Wpis zmienił się na serwerze. Odśwież i rozpocznij edycję ponownie.',INVALID_INTERVAL:'Koniec musi być później niż początek, maksymalnie 24h.',INVALID_TIME:'Podaj poprawną godzinę GG:MM.',INVALID_DATE:'Podaj poprawną datę.',NONEXISTENT_LOCAL_TIME:'Ta godzina nie istnieje w strefie Europe/Warsaw.',AMBIGUOUS_LOCAL_TIME:'Ta godzina jest dwuznaczna w strefie Europe/Warsaw.',INVALID_RESPONSE:'Nie można potwierdzić danych serwera.'};
const errorText=e=>messages[e?.code||e?.message]||(e?.status===403||e?.status===401?'Brak dostępu. Zaloguj się ponownie.':e?.status===400?'Niepoprawny przedział czasu.':e?.status===503?'Serwer chwilowo niedostępny. Spróbuj ponownie.':'Nie udało się potwierdzić operacji. Odśwież przed kolejną próbą.');
const today=()=>warsawFields(new Date()).date;
const when=v=>{const x=warsawFields(v);return x.date+' '+x.time;};
const sameInstant=(a,b)=>Date.parse(a)===Date.parse(b);
export default function AvailabilityPanel({ownerUid,personKey}){
 if(!ownerUid||!personKey)return <Text style={S.error}>Brak potwierdzonego profilu pracownika.</Text>;
 return <AvailabilitySession key={JSON.stringify([ownerUid,personKey])} ownerUid={ownerUid} personKey={personKey}/>;
}
function AvailabilitySession({ownerUid,personKey}){
 const [date,setDate]=useState(today),[state,setState]=useState(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[draft,setDraft]=useState(null),[cancel,setCancel]=useState(null);
 const bounds=periodBounds(date,'month'),scope=bounds.start;
 const range={from:bounds.start,to:bounds.last};
 const active=useRef(false),generation=useRef(0),running=useRef(false),currentScope=useRef(scope);
 currentScope.current=scope;
 const rows=state?.scope===scope?state.rows:null;
 const matches=(gen,startedScope)=>active.current&&generation.current===gen&&currentScope.current===startedScope;
 async function read(gen,startedScope,range){
  const session=await openAvailabilitySession(ownerUid,personKey);
  const items=validateAvailability(await session.read(range),personKey,range);
  if(matches(gen,startedScope))setState({scope:startedScope,rows:items});
  return items;
 }
 async function refresh(){
  if(!active.current||running.current)return;
  const gen=++generation.current;running.current=true;setBusy(true);setError('');setState(null);
  try{await read(gen,scope,range);}catch(e){if(matches(gen,scope))setError(errorText(e));}
  finally{if(matches(gen,scope)){running.current=false;setBusy(false);}}
 }
 useEffect(()=>{
  active.current=true;running.current=false;refresh();
  const sub=AppState.addEventListener('change',value=>{if(value==='active')refresh();});
  return()=>{active.current=false;generation.current++;running.current=false;sub?.remove?.();};
 },[scope]);
 function selectDay(next){if(busy)return;setDate(next);if(draft)setDraft(d=>({...d,date:next}));setCancel(null);}
 function edit(row){
  const a=warsawFields(row.startsAt),b=warsawFields(row.endsAt);
  setDate(a.date);setDraft({id:row.id,revision:row.revision,date:a.date,start:a.time,end:b.time,overnight:a.date!==b.date});setCancel(null);
 }
 async function mutate(input,remove=false){
  if(!active.current||running.current||busy||!rows)return;
  let payload;
  try{if(!remove)payload=availabilityPayload(input);}catch(e){setError(errorText(e));return;}
  const gen=++generation.current,startedScope=scope;
  running.current=true;setBusy(true);setError('');setNotice('');setState(null);
  try{
   const session=await openAvailabilitySession(ownerUid,personKey);
   if(!matches(gen,startedScope))return;
   const result=remove?await session.cancel(input.id,input.revision):await session.interval(input.id,payload);
   if(!matches(gen,startedScope))return;
   const row=validateAvailability({personKey,intervals:[result?.interval]},personKey)[0];
   if(row.id!==input.id||row.revision<=input.revision||(remove?!row.cancelledAt:row.cancelledAt!=null||!sameInstant(row.startsAt,payload.startsAt)||!sameInstant(row.endsAt,payload.endsAt)))throw new Error('INVALID_RESPONSE');
   const confirmed=await read(gen,startedScope,range);
   if(!matches(gen,startedScope))return;
   const stored=confirmed.find(item=>item.id===row.id);
   if(!stored||stored.revision!==row.revision||!sameInstant(stored.startsAt,row.startsAt)||!sameInstant(stored.endsAt,row.endsAt)||!!stored.cancelledAt!==!!row.cancelledAt)throw new Error('INVALID_RESPONSE');
   if(matches(gen,startedScope)){setDraft(null);setCancel(null);setNotice('Zapis potwierdzony przez serwer.');}
  }catch(e){if(matches(gen,startedScope)){setError(errorText(e));setState(null);}}
  finally{if(matches(gen,startedScope)){running.current=false;setBusy(false);}}
 }
 return <ScrollView testID="availability-panel" style={S.root} contentContainerStyle={S.content} keyboardShouldPersistTaps="handled">
  <View style={S.card}><Text style={S.title}>MOJA NIEDOSTĘPNOŚĆ</Text><Text style={S.muted}>Zgłoś przedział, w którym nie możesz pracować. Nie wpisuj powodów ani danych finansowych.</Text>
  <CalendarButton title="Odśwież niedostępność" disabled={busy} onPress={refresh}/>
  {!!error&&<Text accessibilityRole="alert" style={S.error}>{error}</Text>}{!!notice&&<Text accessibilityLiveRegion="polite" style={S.notice}>{notice}</Text>}
  {busy&&<Text style={S.muted}>Pobieranie…</Text>}{rows===null&&!busy&&<Text style={S.error}>Dane niedostępne. Zapis zablokowany do poprawnego odczytu.</Text>}
  <MonthCalendar date={date} rows={rows||[]} onDate={selectDay} disabled={busy}/>
  <Text style={S.heading}>Wybrany dzień: {date}</Text>{rows&&((markDays(rows)[date]||[]).map(row=><Text key={row.id} style={S.muted}>{row.cancelledAt?'Anulowana':'Niedostępność'}: {when(row.startsAt)} → {when(row.endsAt)}</Text>))}
  <CalendarButton title="Zgłoś niedostępność" disabled={busy||!rows||!!draft} onPress={()=>{setDraft({id:createId(),revision:0,date,start:'06:00',end:'14:00',overnight:false});setCancel(null);setError('');}}/>
  {draft&&<View style={S.card}><Text style={S.heading}>{draft.revision?'Edytuj niedostępność':'Nowa niedostępność'}</Text>
   <TimeFields date={draft.date} start={draft.start} end={draft.end} overnight={draft.overnight} disabled={busy} onDate={selectDay} onStart={start=>setDraft(d=>({...d,start}))} onEnd={end=>setDraft(d=>({...d,end}))} onOvernight={overnight=>setDraft(d=>({...d,overnight}))}/>
   <CalendarButton title="Zapisz niedostępność" disabled={busy||!rows} onPress={()=>mutate(draft)}/><CalendarButton title="Anuluj edycję" disabled={busy} onPress={()=>setDraft(null)}/>
  </View>}
  </View>
  <Text style={S.heading}>Wpisy w miesiącu</Text>
  {rows?.length===0&&<Text style={S.muted}>Brak wpisów w tym miesiącu.</Text>}
  {(rows||[]).map(row=><View key={row.id} style={S.card}><Text style={S.heading}>{row.cancelledAt?'ANULOWANA':'NIEDOSTĘPNOŚĆ'}</Text><Text style={S.muted}>{when(row.startsAt)} → {when(row.endsAt)}</Text>
   {!row.cancelledAt&&<View><CalendarButton title="Edytuj niedostępność" disabled={busy||!!draft} onPress={()=>edit(row)}/><CalendarButton title="Anuluj niedostępność" disabled={busy||!!draft} onPress={()=>setCancel(row)}/></View>}
   {cancel?.id===row.id&&<View><Text style={S.error}>Potwierdź anulowanie wpisu.</Text><CalendarButton title="Potwierdź anulowanie" disabled={busy} onPress={()=>mutate(cancel,true)}/><CalendarButton title="Wróć" onPress={()=>setCancel(null)}/></View>}
  </View>)}
 </ScrollView>;
}
const S=StyleSheet.create({root:{flex:1},content:{padding:12,paddingBottom:110},card:{backgroundColor:'#171d27',borderWidth:1,borderColor:'#374254',borderRadius:15,padding:12,marginBottom:12},title:{color:'#fff',fontSize:21,fontWeight:'900'},heading:{color:'#fff',fontSize:17,fontWeight:'800',marginVertical:6},muted:{color:'#aab5c7',fontSize:13,marginVertical:5},error:{color:'#ffadad',fontWeight:'700',marginVertical:5},notice:{color:'#8ce8af',fontWeight:'700',marginVertical:5}});
