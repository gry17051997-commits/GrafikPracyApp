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
// A UI deadline is not proof of transport settlement or non-commit. Keep
// one physical mutation per linked account in memory across panel remounts.
const AVAILABILITY_UI_DEADLINE_MS=15000;
const mutationSlots=new Map(),mutationObservers=new Map();
const notifyMutation=key=>{for(const observer of mutationObservers.get(key)||[])observer();};
const observeMutation=(key,observer)=>{let observers=mutationObservers.get(key);if(!observers){observers=new Set();mutationObservers.set(key,observers);}observers.add(observer);return()=>{observers.delete(observer);if(!observers.size)mutationObservers.delete(key);};};
const confirmedMutation=(ticket,items)=>{
 const row=items.find(item=>item.id===ticket.id);
 if(!row||row.revision!==(ticket.response?.revision??ticket.revision+1))return false;
 const expected=ticket.response||ticket.expected;
 return !!row.cancelledAt===ticket.remove&&sameInstant(row.startsAt,expected.startsAt)&&sameInstant(row.endsAt,expected.endsAt);
};
// These exact API contract errors are raised before availability mutation.
// A generic HTTP status or transport failure is never proof of rejection.
const rejectedBeforeCommit=(e,remove)=>
 (e?.status===400&&e.code==='INVALID_AVAILABILITY_INPUT')||
 (e?.status===403&&e.code==='AVAILABILITY_FORBIDDEN')||
 (e?.status===409&&e.code==='REVISION_CONFLICT')||
 (!remove&&e?.status===409&&e.code==='KAMAG_COLLISION')||
 (remove&&e?.status===404&&e.code==='AVAILABILITY_NOT_FOUND');
export default function AvailabilityPanel({ownerUid,personKey}){
 if(!ownerUid||!personKey)return <Text style={S.error}>Brak potwierdzonego profilu pracownika.</Text>;
 return <AvailabilitySession key={JSON.stringify([ownerUid,personKey])} ownerUid={ownerUid} personKey={personKey}/>;
}
function AvailabilitySession({ownerUid,personKey}){
 const mutationKey=JSON.stringify([ownerUid,personKey]);
 const [,mutationTick]=useState(0);
 const [date,setDate]=useState(()=>mutationSlots.get(mutationKey)?.scope||today()),[state,setState]=useState(null),[busy,setBusy]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState(''),[draft,setDraft]=useState(null),[cancel,setCancel]=useState(null);
 const bounds=periodBounds(date,'month'),scope=bounds.start;
 const range={from:bounds.start,to:bounds.last};
 const active=useRef(false),generation=useRef(0),running=useRef(false),currentScope=useRef(scope);
 currentScope.current=scope;
 const rows=state?.scope===scope?state.rows:null;
 const unresolved=mutationSlots.get(mutationKey);
 const waiting=!!unresolved&&!unresolved.uncertain;
 const locked=busy||!!unresolved;
 useEffect(()=>observeMutation(mutationKey,()=>mutationTick(n=>n+1)),[mutationKey]);
 const matches=(gen,startedScope)=>active.current&&generation.current===gen&&currentScope.current===startedScope;
 async function read(gen,startedScope,range){
  const session=await openAvailabilitySession(ownerUid,personKey);
  const items=validateAvailability(await session.read(range),personKey,range);
  if(matches(gen,startedScope))setState({scope:startedScope,rows:items});
  return items;
 }
 async function refresh(){
  const ticket=mutationSlots.get(mutationKey);
  if(!active.current||running.current||(ticket&&!ticket.uncertain))return;
  const settledAtReadStart=!!ticket&&!ticket.pending;
  const gen=++generation.current;running.current=true;setBusy(true);setError('');setState(null);
  try{
   const items=await read(gen,scope,range);
   // A negative or early read does not prove that the pending write failed.
   if(matches(gen,scope)&&settledAtReadStart&&mutationSlots.get(mutationKey)===ticket&&!ticket.pending&&ticket.scope===scope&&(ticket.rejected||confirmedMutation(ticket,items))){
    mutationSlots.delete(mutationKey);notifyMutation(mutationKey);setDraft(null);setCancel(null);setNotice(ticket.rejected?'Serwer odrzucił zapis. Dane odświeżone; rozpocznij edycję ponownie.':ticket.noop?'Przedział nie zmienił się. Stan potwierdzony przez odczyt serwera.':'Stan zapisu potwierdzony przez odczyt serwera.');
   }
  }catch(e){if(matches(gen,scope))setError(errorText(e));}
  finally{if(matches(gen,scope)){running.current=false;setBusy(false);}}
 }
 useEffect(()=>{
  active.current=true;running.current=false;
  if(mutationSlots.has(mutationKey)){setBusy(false);setState(null);}else refresh();
  const sub=AppState.addEventListener('change',value=>{if(value==='active'&&!mutationSlots.has(mutationKey))refresh();});
  return()=>{active.current=false;generation.current++;running.current=false;sub?.remove?.();};
 },[scope]);
 function selectDay(next){if(busy||mutationSlots.has(mutationKey))return;setDate(next);if(draft)setDraft(d=>({...d,date:next}));setCancel(null);}
 function edit(row){
  if(mutationSlots.has(mutationKey))return;
  const a=warsawFields(row.startsAt),b=warsawFields(row.endsAt);
  setDate(a.date);setDraft({id:row.id,revision:row.revision,date:a.date,start:a.time,end:b.time,overnight:a.date!==b.date});setCancel(null);
 }
 async function mutate(input,remove=false){
  if(!active.current||running.current||busy||!rows||mutationSlots.has(mutationKey))return;
  let payload;
  try{if(!remove)payload=availabilityPayload(input);}catch(e){setError(errorText(e));return;}
  const gen=++generation.current,startedScope=scope;
  const ticket={id:input.id,revision:input.revision,remove,expected:remove?{startsAt:input.startsAt,endsAt:input.endsAt}:payload,scope:startedScope,pending:true,uncertain:false,dispatched:false,response:null,rejected:false,noop:false};
  mutationSlots.set(mutationKey,ticket);notifyMutation(mutationKey);
  running.current=true;setBusy(true);setError('');setNotice('');setState(null);
  let normalComplete=false;
  const deadline=setTimeout(()=>{
   if(mutationSlots.get(mutationKey)!==ticket||!ticket.pending)return;
   ticket.uncertain=true;
   if(matches(gen,startedScope)){running.current=false;setBusy(false);setState(null);}
   notifyMutation(mutationKey);
  },AVAILABILITY_UI_DEADLINE_MS);
  try{
   const session=await openAvailabilitySession(ownerUid,personKey);
   if(!matches(gen,startedScope)||ticket.uncertain)return;
   ticket.dispatched=true;
   const result=remove?await session.cancel(input.id,input.revision):await session.interval(input.id,payload);
   const row=validateAvailability({personKey,intervals:[result?.interval]},personKey)[0];
   // The PUT contract returns an unchanged existing row without increasing
   // its revision only for an identical interval (no mutation). Ordinary
   // write confirmation still requires a strictly newer revision.
   const noop=!remove&&input.revision>0&&row.id===input.id&&row.revision===input.revision&&row.cancelledAt==null&&sameInstant(row.startsAt,payload.startsAt)&&sameInstant(row.endsAt,payload.endsAt);
   if(row.id!==input.id||(remove
    ?row.revision!==input.revision+1||!row.cancelledAt||!sameInstant(row.startsAt,ticket.expected.startsAt)||!sameInstant(row.endsAt,ticket.expected.endsAt)
    :(!noop&&row.revision<=input.revision)||row.cancelledAt!=null||!sameInstant(row.startsAt,payload.startsAt)||!sameInstant(row.endsAt,payload.endsAt)))throw new Error('INVALID_RESPONSE');
   ticket.noop=noop;
   ticket.response=row;
   if(!matches(gen,startedScope)||ticket.uncertain)return;
   const confirmed=await read(gen,startedScope,range);
   if(!matches(gen,startedScope)||ticket.uncertain)return;
   const stored=confirmed.find(item=>item.id===row.id);
   if(!stored||stored.revision!==row.revision||!sameInstant(stored.startsAt,row.startsAt)||!sameInstant(stored.endsAt,row.endsAt)||!!stored.cancelledAt!==!!row.cancelledAt)throw new Error('INVALID_RESPONSE');
   if(matches(gen,startedScope)){normalComplete=true;setDraft(null);setCancel(null);setNotice(ticket.noop?'Przedział nie zmienił się. Stan potwierdzony przez odczyt serwera.':'Zapis potwierdzony przez serwer.');}
  }catch(e){
   ticket.rejected=ticket.dispatched&&!ticket.response&&rejectedBeforeCommit(e,remove);
   const definite=!ticket.dispatched||ticket.rejected;
   if(definite&&!ticket.uncertain&&matches(gen,startedScope))normalComplete=true;
   if(matches(gen,startedScope)&&!ticket.uncertain){setError(errorText(e));setState(null);}
  }finally{
   clearTimeout(deadline);ticket.pending=false;
   if(mutationSlots.get(mutationKey)===ticket){
    if(normalComplete||!ticket.dispatched)mutationSlots.delete(mutationKey);
    else ticket.uncertain=true;
    notifyMutation(mutationKey);
   }
   if(matches(gen,startedScope)){running.current=false;setBusy(false);}
  }
 }
 return <ScrollView testID="availability-panel" style={S.root} contentContainerStyle={S.content} keyboardShouldPersistTaps="handled">
  <View style={S.card}><Text style={S.title}>MOJA NIEDOSTĘPNOŚĆ</Text><Text style={S.muted}>Zgłoś przedział, w którym nie możesz pracować. Nie wpisuj powodów ani danych finansowych.</Text>
  <CalendarButton title="Odśwież niedostępność" disabled={busy||waiting} onPress={refresh}/>
  {unresolved?.uncertain&&<Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={S.error}>Zapis niepotwierdzony. {unresolved.pending?'Operacja nadal może trwać. ':''}Możesz odświeżyć dane; nie ponawiaj zapisu do potwierdzenia stanu.</Text>}
  {!!error&&<Text accessibilityRole="alert" style={S.error}>{error}</Text>}{!!notice&&<Text accessibilityLiveRegion="polite" style={S.notice}>{notice}</Text>}
  {busy&&<Text style={S.muted}>Pobieranie…</Text>}{rows===null&&!busy&&<Text style={S.error}>Dane niedostępne. Zapis zablokowany do poprawnego odczytu.</Text>}
  <MonthCalendar date={date} rows={rows||[]} onDate={selectDay} disabled={locked}/>
  <Text style={S.heading}>Wybrany dzień: {date}</Text>{rows&&((markDays(rows)[date]||[]).map(row=><Text key={row.id} style={S.muted}>{row.cancelledAt?'Anulowana':'Niedostępność'}: {when(row.startsAt)} → {when(row.endsAt)}</Text>))}
  <CalendarButton title="Zgłoś niedostępność" disabled={locked||!rows||!!draft} onPress={()=>{if(mutationSlots.has(mutationKey))return;setDraft({id:createId(),revision:0,date,start:'06:00',end:'14:00',overnight:false});setCancel(null);setError('');}}/>
  {draft&&<View style={S.card}><Text style={S.heading}>{draft.revision?'Edytuj niedostępność':'Nowa niedostępność'}</Text>
   <TimeFields date={draft.date} start={draft.start} end={draft.end} overnight={draft.overnight} disabled={locked} onDate={selectDay} onStart={start=>setDraft(d=>({...d,start}))} onEnd={end=>setDraft(d=>({...d,end}))} onOvernight={overnight=>setDraft(d=>({...d,overnight}))}/>
   <CalendarButton title="Zapisz niedostępność" disabled={locked||!rows} onPress={()=>mutate(draft)}/><CalendarButton title="Anuluj edycję" disabled={locked} onPress={()=>{if(!mutationSlots.has(mutationKey))setDraft(null);}}/>
  </View>}
  </View>
  <Text style={S.heading}>Wpisy w miesiącu</Text>
  {rows?.length===0&&<Text style={S.muted}>Brak wpisów w tym miesiącu.</Text>}
  {(rows||[]).map(row=><View key={row.id} style={S.card}><Text style={S.heading}>{row.cancelledAt?'ANULOWANA':'NIEDOSTĘPNOŚĆ'}</Text><Text style={S.muted}>{when(row.startsAt)} → {when(row.endsAt)}</Text>
   {!row.cancelledAt&&<View><CalendarButton title="Edytuj niedostępność" disabled={locked||!!draft} onPress={()=>edit(row)}/><CalendarButton title="Anuluj niedostępność" disabled={locked||!!draft} onPress={()=>{if(!mutationSlots.has(mutationKey))setCancel(row);}}/></View>}
   {cancel?.id===row.id&&<View><Text style={S.error}>Potwierdź anulowanie wpisu.</Text><CalendarButton title="Potwierdź anulowanie" disabled={locked} onPress={()=>mutate(cancel,true)}/><CalendarButton title="Wróć" disabled={locked} onPress={()=>{if(!mutationSlots.has(mutationKey))setCancel(null);}}/></View>}
  </View>)}
 </ScrollView>;
}
const S=StyleSheet.create({root:{flex:1},content:{padding:12,paddingBottom:110},card:{backgroundColor:'#171d27',borderWidth:1,borderColor:'#374254',borderRadius:15,padding:12,marginBottom:12},title:{color:'#fff',fontSize:21,fontWeight:'900'},heading:{color:'#fff',fontSize:17,fontWeight:'800',marginVertical:6},muted:{color:'#aab5c7',fontSize:13,marginVertical:5},error:{color:'#ffadad',fontWeight:'700',marginVertical:5},notice:{color:'#8ce8af',fontWeight:'700',marginVertical:5}});
