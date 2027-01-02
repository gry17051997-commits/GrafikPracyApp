import React,{useEffect,useRef,useState} from 'react';
import {AppState,ScrollView,StyleSheet,Text,TextInput,TouchableOpacity,View} from 'react-native';
import {openKamagSession} from './apiClient';
import {MonthCalendar} from './KamagCalendar';
import {markDays} from './kamagCalendar.mjs';
import {buildShiftPayload,createId,draftShift,moneyText,movePeriod,parseMoney,periodBounds,plusDays,summarizeKamag,timeText,validateKamag,warsawFields,kamagPlanKind,selectKamagPlan,moveKamagDraftDate} from './kamagViewModel.mjs';

const messages={
  KAMAG_COLLISION:'Ten przedział koliduje z inną zmianą. Zmień datę lub godziny.',
  KAMAG_BINDING_REQUIRED:'Najpierw potwierdź własne powiązanie z grafikiem głównym.',
  KAMAG_RATES_REQUIRED:'Najpierw zapisz własne stawki.',
  KAMAG_MAIN_UNAVAILABLE:'Serwer nie może potwierdzić głównego grafiku dla wybranego przedziału. Zmiana nie została zapisana. Wybierz inny termin lub uzupełnij główny grafik.',
  INVALID_KAMAG_PLAN:'Wybierz zmianę dzienną 06:00–18:00 lub nocną 18:00–06:00.',
  KAMAG_LEGACY_PLAN_LOCKED:'Dawny nietypowy plan jest zachowany bez zmian; możesz rozliczyć wykonanie lub anulować wpis.',
  KAMAG_SETTLED:'Potwierdzona zmiana jest zablokowana. Wprowadź osobną korektę rozliczenia.',
  KAMAG_ACTUAL_REQUIRED:'Korekta jest możliwa po potwierdzeniu czasu faktycznego.',
  REVISION_CONFLICT:'Wpis zmienił się na serwerze. Odśwież dane i rozpocznij edycję ponownie.',
  INVALID_KAMAG_INPUT:'Sprawdź wprowadzone dane (daty, godziny, stawki i nadgodziny).',
  INVALID_DATE:'Podaj poprawną datę w formacie RRRR-MM-DD.',
  INVALID_TIME:'Podaj poprawną godzinę w formacie GG:MM.',
  NONEXISTENT_LOCAL_TIME:'Ta godzina nie istnieje w strefie Europe/Warsaw (zmiana czasu). Wybierz inną.',
  AMBIGUOUS_LOCAL_TIME:'Ta godzina jest dwuznaczna w strefie Europe/Warsaw (zmiana czasu). Wybierz inną.',
  INVALID_INTERVAL:'Koniec musi być później niż początek; zmiana nie może trwać dłużej niż 24 godziny.',
  INCOMPLETE_ACTUAL:'Uzupełnij wszystkie pola czasu faktycznego albo pozostaw wszystkie puste.',
  INVALID_OVERTIME:'Podaj potwierdzone nadgodziny w minutach, nie więcej niż rzeczywisty czas zmiany.',
  INVALID_RATE:'Podaj poprawną kwotę w złotych (maksymalnie dwa miejsca po przecinku).',
  INVALID_CORRECTION:'Podaj niezerową kwotę korekty i powód (1–500 znaków).',
  KAMAG_SESSION_CHANGED:'Sesja nie jest już aktywna. Zaloguj się ponownie.',
  KAMAG_INVALID_RESPONSE:'Serwer zwrócił niekompletne dane KAMAG. Odśwież lub spróbuj później.',
  KAMAG_UNCONFIRMED:'Serwer nie potwierdził oczekiwanego wyniku. Odśwież dane przed następną próbą.'
};
const errorText=e=>messages[e?.code||e?.message]||'Nie udało się potwierdzić operacji na serwerze. Odśwież dane przed następną próbą.';
const getToday=()=>warsawFields(new Date()).date;
const inputMoney=n=>(n/100).toFixed(2).replace('.',',');
const when=instant=>{const x=warsawFields(instant);return `${x.date} ${x.time}`;};
function Button({title,onPress,disabled=false,selected=false,danger=false}){
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={title} accessibilityState={{disabled,selected}} disabled={disabled} onPress={onPress} style={[S.button,selected&&S.selected,danger&&S.danger,disabled&&S.disabled]}><Text style={S.buttonText}>{title}</Text></TouchableOpacity>;
}
function Input({label,value,onChangeText,placeholder,disabled=false,numeric=false,maxLength=40,multiline=false}){
  return <View style={S.field}><Text style={S.label}>{label}</Text><TextInput accessibilityLabel={label} editable={!disabled} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#8290a4" keyboardType={numeric?'decimal-pad':'default'} autoCapitalize="none" autoCorrect={false} maxLength={maxLength} multiline={multiline} style={[S.input,multiline&&{minHeight:64}]}/></View>;
}
function Stats({title,value}){
  return <View style={S.stats}><Text style={S.statTitle}>{title}</Text>{value?<View style={S.statRow}><Text style={S.stat}>{value.shifts} zmian</Text><Text style={S.stat}>{timeText(value.minutes)}</Text><Text style={S.stat}>{moneyText(value.grosz)}</Text></View>:<Text style={S.muted}>Dane głównego grafiku niedostępne – bez szacowania sumy.</Text>}</View>;
}
const compareCurrent=(a,b)=>a?.personKey===b?.personKey&&a?.rates?.shiftGrosz===b?.rates?.shiftGrosz&&a?.rates?.overtimeHourGrosz===b?.rates?.overtimeHourGrosz;
const sameInstant=(a,b)=>a==null||b==null?a==null&&b==null:Date.parse(a)===Date.parse(b);
const confirmsShift=(data,id,payload)=>{const s=data.shifts.find(row=>row.id===id);return !!s&&!s.cancelledAt&&s.revision>=Math.max(1,payload.expectedRevision)&&['startsAt','endsAt','actualStartsAt','actualEndsAt'].every(key=>sameInstant(s[key],payload[key]))&&s.overtimeMinutes===payload.overtimeMinutes;};

export default function KamagPanel({ownerUid,role,people,activeKeys}){
  const [snapshot,setSnapshot]=useState(null), [busy,setBusy]=useState(true), [error,setError]=useState(''), [notice,setNotice]=useState('');
  const [period,setPeriod]=useState('month'),[date,setDate]=useState(getToday),[draft,setDraft]=useState(null),[correction,setCorrection]=useState(null),[cancel,setCancel]=useState(null);
  const [rateDraft,setRateDraft]=useState(null),[binding,setBinding]=useState(''),[advanced,setAdvanced]=useState(false),[rateOpen,setRateOpen]=useState(false);
  const sessionRef=useRef(null),active=useRef(false),running=useRef(false),latest=useRef(null),editing=useRef(false);
  editing.current=!!(draft||rateDraft||correction||cancel);
  const setData=value=>{latest.current=value;setSnapshot(value);};
  function updateDraft(key,value){setDraft(d=>d?{...d,[key]:value}:null);}
  function chooseDay(day){if(draft?.planKind==='legacy')return;setDate(day);setDraft(d=>d?moveKamagDraftDate(d,day):null);}
  function openDraft(value){setAdvanced(value.planKind==='legacy'||!!value.actualStartDate||Number(value.overtimeMinutes)>0);setDraft(value);setDate(value.startDate);}
  async function getSession(){return sessionRef.current||(sessionRef.current=await openKamagSession(ownerUid));}
  async function refresh(){
    if(!active.current||running.current)return;
    running.current=true;setBusy(true);setError('');setData(null);
    try{const session=await getSession();const result=validateKamag(await session.read());if(active.current)setData(result);}
    catch(e){if(active.current){setError(errorText(e));setData(null);}}
    finally{running.current=false;if(active.current)setBusy(false);}
  }
  useEffect(()=>{
    active.current=true;refresh();
    // If the app returns from background, never rely on a stale private view.
    const sub=AppState.addEventListener('change',state=>{if(state==='active')refresh();});
    const timer=setInterval(()=>{if(!running.current&&!editing.current)refresh();},60000);
    return()=>{active.current=false;sessionRef.current=null;latest.current=null;sub?.remove?.();clearInterval(timer);};
  },[ownerUid]);
  async function perform(action,done,verify){
    if(!active.current||running.current||!latest.current)return;
    const old=latest.current;
    running.current=true;setBusy(true);setError('');setNotice('');setData(null);
    try{
      const session=await getSession();
      // Preflight on actual network: no optimistic offline saves, and a change
      // to binding/rates requires the user to review before any mutation.
      const confirmed=validateKamag(await session.read());
      if(!active.current)return;
      if(!compareCurrent(old,confirmed))throw new Error('REVISION_CONFLICT');
      await action(session,confirmed);
      if(!active.current)return;
      const refreshed=validateKamag(await session.read());
      if(!active.current)return;
      if(typeof verify!=='function'||!verify(refreshed))throw new Error('KAMAG_UNCONFIRMED');
      setData(refreshed);done?.();setNotice('Zapis potwierdzony przez serwer.');
    }catch(e){if(active.current){setData(null);setError(errorText(e));}}
    finally{running.current=false;if(active.current)setBusy(false);}
  }
  function localAction(fn){try{fn();}catch(e){setError(errorText(e));}}
  function checkRevision(confirmed,id,revision){const row=confirmed.shifts.find(s=>s.id===id);if(!row||row.revision!==revision||row.cancelledAt)throw new Error('REVISION_CONFLICT');return row;}
  function saveShift(){localAction(()=>{const payload=buildShiftPayload(draft);const input={...draft};perform(async(session,confirmed)=>{if(!confirmed.planRequestAllowed)throw new Error('KAMAG_MAIN_UNAVAILABLE');if(input.revision>0)checkRevision(confirmed,input.id,input.revision);await session.shift(input.id,payload);},()=>{setDraft(null);setDate(input.startDate);},data=>confirmsShift(data,input.id,payload));});}
  function saveRates(){localAction(()=>{const payload={shiftGrosz:parseMoney(rateDraft.shift),overtimeHourGrosz:parseMoney(rateDraft.hour)};perform(session=>session.rates(payload),()=>setRateDraft(null),data=>data.rates?.shiftGrosz===payload.shiftGrosz&&data.rates?.overtimeHourGrosz===payload.overtimeHourGrosz);});}
  function saveCorrection(){localAction(()=>{const deltaGrosz=parseMoney(correction.delta,{signed:true}),reason=correction.reason.trim();if(!deltaGrosz||!reason||reason.length>500)throw new Error('INVALID_CORRECTION');const input={...correction};perform(async(session,confirmed)=>{const shift=checkRevision(confirmed,input.shiftId,input.revision);if(!shift.actualStartsAt||!shift.actualEndsAt)throw new Error('INVALID_KAMAG_INPUT');await session.correction(input.shiftId,input.id,{deltaGrosz,reason});},()=>setCorrection(null),data=>data.shifts.find(s=>s.id===input.shiftId)?.corrections.some(c=>c.id===input.id&&c.deltaGrosz===deltaGrosz&&c.reason===reason));});}
  const view=snapshot?summarizeKamag(snapshot,date,period):null;
  const canEdit=!!snapshot?.personKey&&!!snapshot?.rates&&!busy;
  const canWritePlan=canEdit&&snapshot?.planRequestAllowed===true;
  const bounds=periodBounds(date,period);
  const calendarRows=snapshot?[...(snapshot.mainShifts||[]).map(row=>({...row,source:'main'})),...snapshot.shifts.map(row=>({...row,source:'kamag'}))]:[];
  const dayRows=markDays(calendarRows)[date]||[];
  return <ScrollView testID="kamag-panel" style={S.root} keyboardShouldPersistTaps="handled" contentContainerStyle={S.content}>
    <View style={S.card}><Text style={S.title}>MOJE · KAMAG</Text><Text style={S.muted}>Prywatny grafik dodatkowy i własne rozliczenie. Wszystkie daty i godziny: Europe/Warsaw.</Text><Button title="Odśwież dane MOJE" disabled={busy} onPress={refresh}/>{!!notice&&<Text accessibilityLiveRegion="polite" style={S.success}>{notice}</Text>}{!!error&&<Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={S.error}>{error}</Text>}{busy&&<Text accessibilityLiveRegion="polite" style={S.muted}>Łączenie z serwerem…</Text>}{!snapshot&&!busy&&<Text style={S.muted}>Prywatne dane i zapis są zablokowane do poprawnego odczytu API.</Text>}</View>
    {!!snapshot&&<>
      <View style={S.card}>
        <Text style={S.heading}>Moje powiązanie z grafikiem</Text>
        <Text style={S.muted}>{snapshot.personKey?`Powiązanie: ${people[snapshot.personKey]?.name||snapshot.personKey}`:'Brak potwierdzonego powiązania. Wpisy KAMAG wymagają powiązania z własnym grafikiem.'}</Text>
        {role==='admin'&&!snapshot.personKey&&<><Text style={S.label}>Wybierz wyłącznie swój profil pracownika. Nic nie jest wybierane automatycznie.</Text><View style={S.row}>{activeKeys.map(key=><Button key={key} title={people[key]?.name||key} selected={binding===key} disabled={busy} onPress={()=>setBinding(key)}/>)}</View><Button title="Potwierdzam, że to mój profil" disabled={!binding||busy} onPress={()=>perform(session=>session.binding(binding),()=>setBinding(''),data=>data.personKey===binding)}/></>}
        <Text style={S.heading}>Moje stawki KAMAG</Text>
        {snapshot.rates?<Text style={S.muted}>{moneyText(snapshot.rates.shiftGrosz)} za zmianę · {moneyText(snapshot.rates.overtimeHourGrosz)}/h potwierdzonych nadgodzin</Text>:<Text style={S.muted}>Brak ustawionych stawek. Wpisz własne wartości.</Text>}
        {snapshot.rates&&!rateDraft&&<Button title={rateOpen?'Ukryj ustawienia stawek':'Pokaż ustawienia stawek'} onPress={()=>setRateOpen(v=>!v)}/>}
        {(!snapshot.rates||rateOpen||!!rateDraft)&&(!rateDraft?<Button title={snapshot.rates?'Zmień stawki KAMAG':'Ustaw stawki KAMAG'} disabled={busy} onPress={()=>setRateDraft({shift:snapshot.rates?inputMoney(snapshot.rates.shiftGrosz):'',hour:snapshot.rates?inputMoney(snapshot.rates.overtimeHourGrosz):''})}/>:<><Input label="Stawka za zmianę (zł)" value={rateDraft.shift} numeric disabled={busy} onChangeText={shift=>setRateDraft(d=>({...d,shift}))}/><Input label="Stawka za godzinę nadliczbową (zł)" numeric value={rateDraft.hour} disabled={busy} onChangeText={hour=>setRateDraft(d=>({...d,hour}))}/><Text style={S.muted}>Zmiana stawki dotyczy nowych wpisów. Historyczne stawki pozostają bez zmian.</Text><View style={S.row}><Button title="Zapisz stawki" disabled={busy} onPress={saveRates}/><Button title="Anuluj stawki" disabled={busy} onPress={()=>setRateDraft(null)}/></View></>)}
      </View>
      <View style={S.card}>
        <Text style={S.heading}>Mój terminarz i rozliczenia</Text>
        <MonthCalendar date={date} onDate={chooseDay} rows={calendarRows} distinguishSources disabled={busy||draft?.planKind==='legacy'}/>
        <Text style={S.label}>Wybrany dzień: {date}</Text>
        {snapshot.mainShifts===null&&<Text style={S.muted}>Kalendarz pokazuje tylko potwierdzone wpisy KAMAG; główny grafik jest niedostępny.</Text>}{dayRows.length===0?<Text style={S.muted}>{snapshot.mainShifts===null?'Brak zapisanych wpisów KAMAG tego dnia.':'Brak zapisanych wpisów tego dnia.'}</Text>:dayRows.map((row,i)=><Text key={row.id||i} style={S.body}>{row.source==='main'?'Grafik główny':row.cancelledAt?'KAMAG · anulowana':'KAMAG'}: {when(row.startsAt)} → {when(row.endsAt)}</Text>)}
        <View style={S.row}>{[['week','Tydzień'],['month','Miesiąc'],['year','Rok']].map(([key,title])=><Button key={key} title={title} selected={period===key} onPress={()=>setPeriod(key)}/>)}</View>
        <View style={S.row}><Button title="Poprzedni okres" disabled={!!draft} onPress={()=>setDate(movePeriod(date,period,-1))}/><Button title="Dzisiaj" disabled={!!draft} onPress={()=>setDate(getToday())}/><Button title="Następny okres" disabled={!!draft} onPress={()=>setDate(movePeriod(date,period,1))}/></View>
        <Text style={S.label}>{bounds.start} – {bounds.last}</Text><Text style={S.muted}>Zmianę przypisujemy do dnia rozpoczęcia. Plan nie jest potwierdzeniem wypłaty ani czasu faktycznego.</Text>
        <Stats title="Grafik główny · plan" value={view.main}/><Stats title="KAMAG · plan" value={view.kamag}/><Stats title="Razem · plan" value={view.total}/>
        <Stats title="KAMAG · potwierdzone wykonanie i rozliczenie" value={{shifts:view.kamag.actualShifts,minutes:view.kamag.actualMinutes,grosz:view.kamag.settledGrosz}}/>
        <Text style={S.muted}>Potwierdzone nadgodziny KAMAG: {timeText(view.kamag.overtimeMinutes)}. Czas faktyczny głównego grafiku nie jest tutaj oszacowany.</Text>
        <Button title="Dodaj zmianę KAMAG" disabled={!canWritePlan||!!draft} onPress={()=>openDraft(draftShift(null,date))}/>
        {!canEdit&&<Text style={S.muted}>Aby dodać zmianę, potrzebne jest potwierdzone powiązanie i stawki.</Text>}
        {canEdit&&!canWritePlan&&<Text style={S.error}>Nie można potwierdzić danych. Odśwież je przed edycją planu.</Text>}{canWritePlan&&snapshot.mainShifts===null&&<Text style={S.muted}>Główny grafik jest niekompletny. Możesz wskazać termin, ale tylko serwer potwierdzi zapis po sprawdzeniu kolizji i dostępności dla tego przedziału.</Text>}
      </View>
      {!!draft&&<View style={S.card} testID="kamag-shift-editor">
        <Text style={S.heading}>{draft.revision?'Edytuj zmianę KAMAG':'Nowa zmiana KAMAG'}</Text>
        <Text style={S.label}>Plan</Text>
        {draft.planKind==='legacy'?<Text style={S.muted}>Dawny nietypowy plan (bez edycji): {draft.startDate} {draft.startTime} → {draft.endDate} {draft.endTime}. Możesz rozliczyć czas faktyczny.</Text>:<><Text style={S.label}>Data rozpoczęcia: {draft.startDate}</Text><View style={S.row}><Button title="‹ Dzień" disabled={busy} onPress={()=>chooseDay(plusDays(draft.startDate,-1))}/><Button title="Dzień ›" disabled={busy} onPress={()=>chooseDay(plusDays(draft.startDate,1))}/></View><View style={S.row}><Button title="Dzienna · 06:00–18:00" selected={draft.planKind==='day'} disabled={busy} onPress={()=>setDraft(d=>selectKamagPlan(d,'day'))}/><Button title="Nocna · 18:00–06:00" selected={draft.planKind==='night'} disabled={busy} onPress={()=>setDraft(d=>selectKamagPlan(d,'night'))}/></View>{draft.planKind?<Text style={S.muted}>Plan: {draft.startDate} {draft.startTime} → {draft.endDate} {draft.endTime} (Europe/Warsaw)</Text>:<Text style={S.muted}>Wybierz zmianę dzienną albo nocną.</Text>}</>}
        <Button title={advanced?'Ukryj rozliczenie faktyczne':'Pokaż rozliczenie faktyczne i nadgodziny'} onPress={()=>setAdvanced(v=>!v)} disabled={busy}/>
        {advanced&&<><Text style={S.label}>Faktyczny czas (opcjonalny, wpisz po wykonaniu)</Text>
        {[["actualStartDate","Faktyczna data rozpoczęcia","RRRR-MM-DD"],["actualStartTime","Faktyczna godzina rozpoczęcia","GG:MM"],["actualEndDate","Faktyczna data zakończenia","RRRR-MM-DD"],["actualEndTime","Faktyczna godzina zakończenia","GG:MM"]].map(([k,label,ph])=><Input key={k} label={label} value={draft[k]} placeholder={ph} disabled={busy} onChangeText={v=>updateDraft(k,v)}/>)}
        <Input label="Potwierdzone nadgodziny (minuty)" value={draft.overtimeMinutes} numeric disabled={busy} onChangeText={v=>updateDraft('overtimeMinutes',v)}/><Text style={S.muted}>Nie doliczamy automatycznie nadgodzin. Potwierdź ich faktyczną liczbę samodzielnie.</Text></>}
        <View style={S.row}><Button title={snapshot?.mainShifts===null?"Sprawdź i zapisz zmianę KAMAG":"Zapisz zmianę KAMAG"} disabled={!canWritePlan||!draft.planKind} onPress={saveShift}/><Button title="Anuluj edycję" disabled={busy} onPress={()=>setDraft(null)}/></View>
      </View>}
      <Text style={S.heading}>Zmiany w okresie</Text>
      {view.rows.length===0&&<Text style={S.muted}>{view.main?'Brak zapisanych zmian w tym okresie.':'Brak wpisów KAMAG; główny grafik niedostępny.'}</Text>}
      {view.rows.map((s,index)=>s.source==='main'?<View key={`main-${s.startsAt}-${index}`} style={S.card}><Text style={S.heading}>Grafik główny · plan</Text><Text style={S.body}>{when(s.startsAt)} → {when(s.endsAt)}</Text><Text style={S.muted}>{s.warehouse||'Magazyn nieokreślony'} · {s.hours} h · {moneyText(s.shiftGrosz)}</Text></View>:<View key={s.id} style={[S.card,s.cancelledAt&&S.cancelled]}>
        <Text style={S.heading}>KAMAG · {s.cancelledAt?'ANULOWANA':s.actualStartsAt?'WYKONANA':'PLAN'}</Text><Text style={S.body}>{when(s.startsAt)} → {when(s.endsAt)}</Text>
        <Text style={S.muted}>Stawka historyczna: {moneyText(s.shiftGrosz)} · {moneyText(s.overtimeHourGrosz)}/h</Text>
        {!!s.actualStartsAt&&<Text style={S.body}>Faktycznie: {when(s.actualStartsAt)} → {when(s.actualEndsAt)} · potwierdzone nadgodziny {s.overtimeMinutes} min</Text>}
        {!!s.actualStartsAt&&<Text style={S.success}>Rozliczenie: {moneyText(s.shiftGrosz+Math.round(s.overtimeHourGrosz*s.overtimeMinutes/60)+s.corrections.reduce((sum,c)=>sum+c.deltaGrosz,0))}</Text>}
        {s.corrections.map(c=><View key={c.id} style={S.correction}><Text style={S.body}>Korekta {moneyText(c.deltaGrosz)}</Text><Text style={S.muted}>{when(c.createdAt)} · {c.reason}</Text></View>)}
        {!!s.actualStartsAt&&!s.cancelledAt&&<Text style={S.muted}>Potwierdzony wpis jest zablokowany dla edycji i anulowania. Rozliczenie możesz zmienić wyłącznie osobną korektą.</Text>}
        {!s.cancelledAt&&<View style={S.row}>{!s.actualStartsAt&&<Button title={kamagPlanKind(s.startsAt,s.endsAt)?'Edytuj':'Rozlicz dawną zmianę'} disabled={!canWritePlan||!!draft} onPress={()=>openDraft(draftShift(s))}/>}<Button title="Kopiuj" disabled={!canWritePlan||!!draft} onPress={()=>openDraft(draftShift(s,date,{copy:true}))}/>{!s.actualStartsAt&&<Button title="Anuluj zmianę" danger disabled={!canEdit||!!cancel} onPress={()=>setCancel({id:s.id,revision:s.revision})}/>}
        {!!s.actualStartsAt&&<Button title="Dodaj korektę" disabled={!canEdit||!!correction} onPress={()=>setCorrection({shiftId:s.id,revision:s.revision,id:createId(),delta:'',reason:''})}/>}</View>}
        {cancel?.id===s.id&&<><Text style={S.error}>Potwierdź anulowanie zmiany. Wpis pozostanie w historii.</Text><View style={S.row}><Button title="Potwierdź anulowanie" danger disabled={!canEdit} onPress={()=>perform(async(session,confirmed)=>{checkRevision(confirmed,s.id,cancel.revision);await session.cancel(s.id,cancel.revision);},()=>{setCancel(null);if(draft?.id===s.id)setDraft(null);},data=>!!data.shifts.find(row=>row.id===s.id)?.cancelledAt)}/><Button title="Wróć" onPress={()=>setCancel(null)}/></View></>}
        {correction?.shiftId===s.id&&<><Input label="Kwota korekty (zł, +/−)" value={correction.delta} disabled={busy} onChangeText={delta=>setCorrection(c=>({...c,delta}))}/><Input label="Powód korekty" value={correction.reason} disabled={busy} multiline maxLength={500} onChangeText={reason=>setCorrection(c=>({...c,reason}))}/><View style={S.row}><Button title="Zapisz korektę" disabled={!canEdit} onPress={saveCorrection}/><Button title="Anuluj korektę" onPress={()=>setCorrection(null)}/></View></>}
      </View>)}
    </>}
  </ScrollView>;
}

// Admin's main schedule view receives only unavailable windows. No KAMAG IDs,
// owner account identifiers, amounts, overtime, or correction details rendered.
export function KamagUnavailable({ownerUid,weekId,people}){
  const [state,setState]=useState({key:'',loading:true,rows:null});
  const [refreshKey,setRefreshKey]=useState(0);
  const scope=`${ownerUid}:${weekId}:${refreshKey}`;
  useEffect(()=>{
    let live=true;setState({key:scope,loading:true,rows:null});
    openKamagSession(ownerUid).then(session=>session.unavailability(weekId)).then(response=>{
      if(!Array.isArray(response?.unavailable))throw new Error('INVALID_RESPONSE');
      const rows=response.unavailable.map(r=>{
        if(typeof r?.personKey!=='string'||!Number.isFinite(Date.parse(r.startsAt))||!Number.isFinite(Date.parse(r.endsAt))||Date.parse(r.endsAt)<=Date.parse(r.startsAt))throw new Error('INVALID_RESPONSE');
        return {personKey:r.personKey,startsAt:r.startsAt,endsAt:r.endsAt};
      });
      if(live)setState({key:scope,loading:false,rows});
    }).catch(()=>{if(live)setState({key:scope,loading:false,rows:null});});
    return()=>{live=false;};
  },[scope]);
  const current=state.key===scope?state:{loading:true,rows:null};
  return <View testID="neutral-unavailability" style={S.card}><Text style={S.heading}>Niedostępność pracowników</Text><Button title="Odśwież niedostępność" disabled={current.loading} onPress={()=>setRefreshKey(n=>n+1)}/>{current.loading?<Text style={S.muted}>Pobieranie…</Text>:current.rows===null?<Text style={S.error}>Nie można potwierdzić niedostępności. Zapis grafiku wymaga walidacji serwera.</Text>:current.rows.length===0?<Text style={S.muted}>Brak potwierdzonej niedostępności w tym tygodniu.</Text>:current.rows.map((r,i)=><Text key={`${r.personKey}-${r.startsAt}-${i}`} style={S.body}>{people[r.personKey]?.name||r.personKey}: {when(r.startsAt)} → {when(r.endsAt)}</Text>)}</View>;
}
const S=StyleSheet.create({
  root:{flex:1},content:{padding:12,paddingBottom:24},card:{backgroundColor:'#171d27',borderWidth:1,borderColor:'#374254',borderRadius:15,padding:12,marginBottom:12},cancelled:{opacity:0.72},title:{color:'#fff',fontSize:21,fontWeight:'900',marginBottom:7},heading:{color:'#fff',fontSize:17,fontWeight:'800',marginTop:5,marginBottom:7},muted:{color:'#aab5c7',fontSize:13,lineHeight:19,marginBottom:5},body:{color:'#f0f3f8',fontSize:14,lineHeight:20,marginBottom:4},success:{color:'#8ce8af',fontSize:13,fontWeight:'700',marginVertical:5},error:{color:'#ffadad',fontSize:13,fontWeight:'700',marginVertical:5},label:{color:'#e4ebf6',fontSize:13,fontWeight:'700',marginVertical:5},row:{flexDirection:'row',flexWrap:'wrap',alignItems:'stretch',gap:6},button:{flexGrow:1,flexShrink:1,minHeight:44,backgroundColor:'#283548',borderRadius:9,paddingHorizontal:9,paddingVertical:9,justifyContent:'center',alignItems:'center',borderWidth:1,borderColor:'#465a75',marginVertical:3},buttonText:{color:'#f3f6fb',fontWeight:'700',fontSize:13,textAlign:'center'},selected:{backgroundColor:'#274d8c',borderColor:'#6f9af0'},danger:{backgroundColor:'#492e37',borderColor:'#885460'},disabled:{opacity:0.45},field:{marginBottom:6},input:{color:'#fff',backgroundColor:'#101720',borderColor:'#48576b',borderWidth:1,borderRadius:8,padding:10,minHeight:44,fontSize:15},stats:{borderTopColor:'#303a4a',borderTopWidth:1,paddingTop:7,marginTop:7},statTitle:{color:'#c6d3e6',fontSize:13,fontWeight:'700',marginBottom:6},statRow:{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',gap:6},stat:{color:'#fff',fontSize:14,fontWeight:'800'},correction:{padding:7,borderLeftWidth:2,borderLeftColor:'#8fa1bd',marginTop:5}
});
