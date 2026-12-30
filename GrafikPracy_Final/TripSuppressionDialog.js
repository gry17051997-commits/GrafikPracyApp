import React,{useEffect,useRef,useState} from 'react';
import {ActivityIndicator,Modal,Text,TouchableOpacity,View} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {api,API_TOKEN_KEY} from './apiClient';
import {createId} from './kamagViewModel.mjs';
import {openTripSuppressionClient,tripSuppressionErrorText} from './tripSuppressionClient.mjs';

export const openGpTripSuppressionClient=user=>openTripSuppressionClient({request:api,readToken:()=>AsyncStorage.getItem(API_TOKEN_KEY),expectedUser:user,makeId:createId});
const isAdmin=user=>user?.role==='admin'&&user.disabled===false&&typeof user.uid==='string'&&user.uid.length>0;
const time=value=>{try{return new Date(value).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw',dateStyle:'short',timeStyle:'short'});}catch{return String(value||'');}};
const styles={
  backdrop:{flex:1,backgroundColor:'rgba(0,0,0,0.65)',justifyContent:'center',padding:18},
  card:{width:'100%',maxWidth:480,alignSelf:'center',backgroundColor:'#182333',padding:18,borderRadius:14,borderWidth:1,borderColor:'#344152'},
  title:{fontSize:18,fontWeight:'800',color:'#fff',marginBottom:10},
  text:{fontSize:14,color:'#fff',marginBottom:8,lineHeight:20},
  secondary:{fontSize:13,color:'#b9c6d6',marginBottom:8,lineHeight:19},
  warning:{fontSize:13,color:'#ffd28b',marginBottom:10,lineHeight:19},
  row:{flexDirection:'row',flexWrap:'wrap',justifyContent:'flex-end',gap:8,marginTop:8},
  button:{paddingHorizontal:13,paddingVertical:11,borderRadius:9,backgroundColor:'#344152'},
  primary:{backgroundColor:'#2d7cff'},
  buttonText:{color:'#fff',fontWeight:'800',fontSize:14}
};
function Button({label,primary=false,onPress,disabled=false}){
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
    accessibilityState={{disabled}} onPress={onPress} style={[styles.button,primary?styles.primary:null,disabled?{opacity:0.5}:null]}>
    <Text style={styles.buttonText}>{label}</Text>
  </TouchableOpacity>;
}
const statusText=state=>{
  if(state.phase==='ready')return '';
  if(state.phase==='loading')return 'Sprawdzam aktualną historię i uprawnienia administratora…';
  if(state.phase==='submitting')return 'Czekam na potwierdzenie centralnego serwera…';
  if(state.phase==='uncertain')return 'Nie wiadomo jeszcze, czy centralny serwer wykonał operację. Najpierw rozstrzygnij to żądanie; zapis i nowe operacje są zablokowane. Sprawdź wynik, ponawiając dokładnie to samo żądanie.'+(state.code==='ROUTE_MUTATION_GUARD_REQUIRED'?' Nie ponowiono żądania, ponieważ aktualny widok nie potwierdził bezpieczeństwa.':'');
  if(state.phase==='session_uncertain')return 'Sesja zmieniła się podczas operacji. Nie można potwierdzić jej wyniku. Nie ponawiaj nowego żądania; otwórz historię po ponownej weryfikacji sesji.';
  if(state.phase==='refresh_required'&&state.code==='ROUTE_MUTATION_GUARD_REQUIRED')return 'Nie można potwierdzić aktualności historii i eksportu. Nie wysłano operacji. Odśwież historię.';
  if(['refresh_required','limit_reached','reconcile_required'].includes(state.phase))return tripSuppressionErrorText(state.code);
  if(state.phase==='reconciled')return 'Odczytano aktualny stan historii i ukrytych tras. Nie wysłano ponownego żądania. Sprawdź stan przed rozpoczęciem nowej operacji.';
  if(state.phase==='confirmed_refresh_required')return 'Serwer potwierdził operację, ale nie udało się odświeżyć widoku. Wczytaj historię ponownie, bez ponawiania operacji.';
  if(state.phase==='confirmed'){
    if(state.visibility==='hidden')return 'Trasa została ukryta w aktualnej historii. Punkty GPS pozostały bez zmian.';
    if(state.visibility==='restored')return 'Przywrócono trasę w aktualnej historii.';
    if(state.visibility==='restored_not_visible')return 'Serwer potwierdził cofnięcie ukrycia. Trasa nie jest jednak widoczna w aktualnym zakresie lub została ponownie ukryta.';
    if(state.visibility==='review')return 'Serwer zapisał ukrycie, lecz aktualna historia wymaga sprawdzenia. Trasa może być nadal widoczna.';
    return 'Serwer potwierdził operację, ale aktualny widok zmienił się. Sprawdź odświeżoną historię.';
  }
  return tripSuppressionErrorText(state.code);
};

// Isolated dialog. Parent must mount it only for current admin and bind scope
// to the actual selected vehicle/range/trip (or active management ledger id).
// Parent consumes onSnapshot only after server-authoritative list refresh;
// never optimistically filters routes or mutates GPS points.
export default function TripSuppressionDialog({
  visible=false,user,vehicleId,range='recent',tripId,suppressionId,mode='hide',
  onClose=()=>{},onSnapshot,onRefreshRequested,onMutationStart,openClient=openGpTripSuppressionClient
}){
  const admin=isAdmin(user);
  const contextKey=JSON.stringify([visible,admin,user?.uid,vehicleId,range,tripId,suppressionId,mode]);
  const activeKey=useRef(contextKey);activeKey.current=contextKey;
  const epoch=useRef(0),prepared=useRef(null),busy=useRef(null),callbacks=useRef(null);
  callbacks.current={onClose,onSnapshot,onRefreshRequested,onMutationStart};
  const [reload,setReload]=useState(0);
  const [state,setState]=useState({key:contextKey,phase:'loading'});
  const phaseRef=useRef({key:contextKey,phase:'loading'});
  const show=next=>{phaseRef.current=next;setState(next);};
  const view=state.key===contextKey?state:{key:contextKey,phase:'loading'};
  const current=(id,key)=>epoch.current===id&&activeKey.current===key;
  useEffect(()=>{
    const id=++epoch.current,key=contextKey;
    prepared.current=null;busy.current=null;
    show({key,phase:'loading'});
    if(!visible||!admin)return()=>{if(epoch.current===id)epoch.current++;};
    const scope={vehicleId,range};
    (async()=>{
      try{
        const client=await openClient({uid:user.uid,role:user.role,disabled:user.disabled});
        if(!current(id,key))return;
        const intent=mode==='restore'?await client.prepareRestore(scope,suppressionId):
          mode==='hide'?await client.prepareHide(scope,tripId):null;
        if(!intent)throw Object.assign(new Error('ROUTE_SCOPE_INVALID'),{code:'ROUTE_SCOPE_INVALID'});
        if(!current(id,key))return;
        prepared.current={client,intent,id,key};
        show({key,phase:'ready',intent});
      }catch(e){if(current(id,key)){const code=e?.code||e?.message;show({key,phase:code==='ROUTE_SUPPRESSION_LIMIT'?'limit_reached':'refresh_required',code});}}
    })();
    return()=>{if(epoch.current===id)epoch.current++;};
    // Scalar identity/scope key changes invalidate in-flight callbacks before
    // effect cleanup; do not capture another account's asynchronous result.
  },[contextKey,reload,openClient]);

  async function act(kind,expectedKey,expectedIntent){
    const command=prepared.current;
    if(!command||command.key!==expectedKey||command.intent!==expectedIntent||!current(command.id,command.key)||busy.current)return;
    const actualPhase=phaseRef.current.key===expectedKey?phaseRef.current.phase:'loading';
    const allowed=(kind==='submit'&&actualPhase==='ready')||(kind==='retry'&&actualPhase==='uncertain')||
      (kind==='refresh'&&actualPhase==='confirmed_refresh_required')||(kind==='reconcile'&&actualPhase==='reconcile_required');
    if(!allowed)return;
    const marker={id:command.id,key:command.key};busy.current=marker;
    show({key:command.key,phase:'submitting',intent:command.intent});
    try{
      if(kind==='submit'||kind==='retry'){
        // Mandatory parent authorization: explicitly invalidate any pending
        // export/list/detail proof before every POST (including same-key retry).
        // Missing/async/implicit/incomplete acknowledgement is not consent.
        const veto=()=>Object.assign(new Error('ROUTE_MUTATION_GUARD_REQUIRED'),{code:'ROUTE_MUTATION_GUARD_REQUIRED'});
        const invalidate=callbacks.current.onMutationStart;
        if(typeof invalidate!=='function')throw veto();
        let invalidated;
        try{invalidated=invalidate({actorId:user.uid,vehicleId,range,tripId:command.intent.tripId,
          mode:command.intent.kind,suppressionRevision:command.intent.suppressionRevision,action:kind});}
        catch{throw veto();}
        if(invalidated!==true){
          try{if(invalidated&&typeof invalidated.then==='function')Promise.resolve(invalidated).catch(()=>{});}catch{}
          throw veto();
        }
        if(!current(command.id,command.key))return;
      }
      const result=kind==='submit'?await command.client.submit(command.intent,{confirmed:true}):
        kind==='retry'?await command.client.retry(command.intent,{confirmed:true}):kind==='reconcile'?await command.client.reconcile(command.intent):await command.client.refreshCommitted(command.intent);
      if(!current(command.id,command.key))return;
      let phase=result.status,visibility=result.visibility;
      if(phase==='confirmed'||phase==='reconciled'){
        const fallback=phase==='reconciled'?'reconcile_required':'confirmed_refresh_required';
        const callback=callbacks.current.onSnapshot;
        if(typeof callback!=='function'||result.snapshot?.vehicleId!==vehicleId||result.snapshot?.range!==range){
          phase=fallback;
        }else{
          try{await callback(result.snapshot);}catch{phase=fallback;}
          if(!current(command.id,command.key))return;
        }
      }
      if(!['confirmed','confirmed_refresh_required','refresh_required','uncertain','limit_reached','reconcile_required','reconciled'].includes(phase))phase='uncertain';
      const certainty=['confirmed','confirmed_refresh_required'].includes(result.status)?'confirmed':result.status==='reconciled'?'reconciled':
        ['refresh_required','limit_reached'].includes(result.status)?'rejected':'unknown';
      show({key:command.key,phase,visibility,certainty,code:result.code||(phase==='reconcile_required'?'ROUTE_IDEMPOTENCY_CONFLICT':undefined),intent:command.intent});
    }catch(error){
      if(current(command.id,command.key)){
        const code=error?.code||error?.message;
        // A veto before an ambiguous retry must preserve the original intent:
        // never turn unknown outcome into a new-key preparation flow.
        const authChanged=['ROUTE_SESSION_CHANGED','ROUTE_ADMIN_REQUIRED','HISTORY_SESSION_CHANGED'].includes(code);
        const phase=authChanged?'session_uncertain':kind==='reconcile'?'reconcile_required':kind==='retry'?'uncertain':'refresh_required';
        // Any failed retry of an already ambiguous command stays uncertain.
        // A session change can invalidate result delivery after actual POST.
        const certainty=kind==='submit'&&(error?.notDispatched===true||code==='ROUTE_MUTATION_GUARD_REQUIRED')?'rejected':'unknown';
        show({key:command.key,phase,certainty,code,intent:command.intent});
      }
    }finally{if(busy.current===marker)busy.current=null;}
  }
  function refresh(){
    if(busy.current||activeKey.current!==contextKey||phaseRef.current.phase!=='refresh_required')return;
    // Invalidate synchronous callbacks before triggering a new verified
    // preparation. Refresh never calls submit or retry.
    epoch.current++;prepared.current=null;
    show({key:contextKey,phase:'loading'});
    try{callbacks.current.onRefreshRequested?.({vehicleId,range});}catch{}
    setReload(n=>n+1);
  }
  function close(){
    if(busy.current||activeKey.current!==contextKey)return;
    const phase=phaseRef.current.phase;
    // Unknown write result cannot be abandoned inside this scope: retain
    // exact intent and key for explicit same-command reconciliation.
    if(['uncertain','reconcile_required','submitting'].includes(phase))return;
    const certainty=phaseRef.current.certainty??'none';
    const needsRefresh=['refresh_required','confirmed_refresh_required','limit_reached','session_uncertain'].includes(phase);
    epoch.current++;prepared.current=null;
    callbacks.current.onClose({needsRefresh,vehicleId,range,certainty,phase,showSuppressedRoutes:phase==='limit_reached'||phase==='reconciled'});
  }
  if(!visible||!admin)return null;
  const title=mode==='restore'?'Przywróć trasę':'Ukryj trasę';
  const intent=view.intent;
  const loading=view.phase==='loading'||view.phase==='submitting';
  return <Modal visible transparent animationType="fade" onRequestClose={close}>
    <View style={styles.backdrop}>
      <View style={styles.card}>
        <Text style={styles.title} accessibilityRole="header">{title}</Text>
        <Text style={styles.secondary}>{mode==='restore'?'Cofniesz ukrycie zapisane na centralnym serwerze.':'Ukrycie usuwa trasę z widocznej historii, nie z danych GPS. Możesz ją później przywrócić.'}</Text>
        {intent?<View>
          <Text style={styles.text}>Trasa: {intent.tripId}</Text>
          <Text style={styles.secondary}>{time(intent.startedAt)} – {time(intent.endedAt)}</Text>
          {intent.kind==='hide'?<Text style={styles.secondary}>Punkty trasy: {intent.pointCount}</Text>:null}
        </View>:null}
        {loading?<ActivityIndicator color="#90baff" accessibilityLabel="Sprawdzanie stanu"/>:null}
        {statusText(view)?<Text accessibilityLiveRegion="polite" style={view.phase==='confirmed'?styles.text:styles.warning}>{statusText(view)}</Text>:null}
        <View style={styles.row}>
          <Button label={view.phase==='limit_reached'?'Przejdź do ukrytych tras':'Zamknij'} disabled={['submitting','uncertain','reconcile_required'].includes(view.phase)} onPress={close}/>
          {view.phase==='ready'?<Button primary label={title} onPress={()=>act('submit',contextKey,intent)}/>:null}
          {view.phase==='uncertain'?<Button primary label="Sprawdź wynik – ponów to samo żądanie" onPress={()=>act('retry',contextKey,intent)}/>:null}
          {view.phase==='confirmed_refresh_required'?<Button primary label="Wczytaj historię" onPress={()=>act('refresh',contextKey,intent)}/>:null}
          {view.phase==='refresh_required'?<Button primary label="Odśwież i sprawdź ponownie" onPress={refresh}/>:null}
          {view.phase==='reconcile_required'?<Button primary label="Sprawdź stan historii" onPress={()=>act('reconcile',contextKey,intent)}/>:null}
        </View>
      </View>
    </View>
  </Modal>;
}
