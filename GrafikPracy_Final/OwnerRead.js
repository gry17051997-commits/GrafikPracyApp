import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {AppState,Platform,Text,TouchableOpacity,View,useWindowDimensions} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {api,API_TOKEN_KEY} from './apiClient';
import {OwnerKamagDisplay} from './ScheduleLayers';
import {buildOwnerEffectiveTileRows,readOnce,watchOwner} from './ownerRead.mjs';

const token=()=>AsyncStorage.getItem(API_TOKEN_KEY);
const path='/owner-read';
const alwaysCurrent=()=>true;
const visibleNow=()=>(typeof document==='undefined'||!document.hidden)&&(Platform.OS==='web'?(!AppState.currentState||AppState.currentState==='active'):AppState.currentState==='active');
const ownerPreferenceKey=uid=>'owner-read-overlay-v1:'+uid;
// Only the preference is queued across remounts, never a grant or schedule.
// A failed write is fail-closed for subsequent automatic opens in this process.
const pendingOwnerPreference=new Map();
async function readOwnerPreference(uid){
  // Remounts wait for the newest durable choice; an earlier pending enable
  // cannot outrun a newer opt-out or cause an automatic open on write failure.
  for(;;){
    const pending=pendingOwnerPreference.get(uid);
    if(pending){
      try{await pending.promise;}catch{}
      if(pendingOwnerPreference.get(uid)!==pending)continue;
      return {enabled:pending.failed!==true&&pending.enabled,error:pending.failed===true};
    }
    const value=await AsyncStorage.getItem(ownerPreferenceKey(uid));
    if(pendingOwnerPreference.has(uid))continue;
    if(![null,'0','1'].includes(value))throw Error('OWNER_PREFERENCE');
    return {enabled:value!=='0',error:false};
  }
}
function writeOwnerPreference(uid,enabled){
  const previous=pendingOwnerPreference.get(uid),next={enabled,failed:false};
  const ready=previous?.promise.catch(()=>{})??Promise.resolve();
  next.promise=ready.then(()=>AsyncStorage.setItem(ownerPreferenceKey(uid),enabled?'1':'0'));
  pendingOwnerPreference.set(uid,next);
  next.promise.catch(()=>{
    if(pendingOwnerPreference.get(uid)===next){next.enabled=false;next.failed=true;}
  });
  return next.promise;
}
const label={color:'#c4d2ec',fontSize:14,lineHeight:22};
const button={padding:12,borderRadius:12,backgroundColor:'#263958',marginVertical:6};

async function session(user,live,authorizeReads=false){
  // Only roster/grant sessions opt in to synchronous parent-read admission.
  // Keep the personal owner-read polling and its native cache path unchanged.
  const sessionToken=authorizeReads?async()=>{
    if(!live())throw Error('SESSION_CHANGED');
    const value=await token();
    if(!live())throw Error('SESSION_CHANGED');
    return value;
  }:token;
  const expectedToken=await sessionToken();
  const request=(url,method='GET',authorize)=>{
    const admission=()=>live()&&(!authorize||authorize());
    return readOnce(expectedToken,sessionToken,()=>api(url,{
      method,expectedToken,timeoutMs:5000,headers:{'Cache-Control':'no-store'},
      ...(method==='GET'&&/^\/owner-read(?:\/check)?\?week=\d{4}-\d{2}-\d{2}$/.test(url)&&Platform.OS!=='web'?{ownerReadNativeCacheHeaderOnly:true}:{}),
      ...(authorizeReads||authorize?{authorize:admission,authorizationErrorCode:'OWNER_GRANT_STALE'}:{})
    }),admission);
  };
  const me=(await request('/me')).user;
  if(!me||me.disabled||me.uid!==user.uid||me.role!==user.role)throw Error('SESSION_CHANGED');
  return request;
}

// Every eligible row reserves the same space before, during and after a
// grant check. Polling may invalidate authorization, not the layout above a
// scrolled settings section. Never display an old grant or enable its action.
const grantSlot=({width,fontScale})=>{
  const scale=Math.max(1,Number(fontScale)||1),available=Math.max(120,(Number(width)||360)-104);
  // Reserve for the longest label at the current font scale. No fixed height
  // or line limit: additional wrapping on an extreme device remains readable.
  const lines=Math.max(2,Math.ceil(48*7.5*scale/available));
  return {...button,minHeight:Math.ceil(24+22*scale*lines),justifyContent:'center'};
};
export function useOwnerGrants(user,users,rosterCheck={generation:0,verified:true},rosterCheckRef=null){
  const [state,set]=useState(null);
  const [retry,reload]=useState(0);
  const busy=useRef(false);
  const currentRef=useRef(null),commandRef=useRef(null),retiredRequestRef=useRef(null),contextRef=useRef(null);
  const slot=grantSlot(useWindowDimensions());
  const {generation,verified}=rosterCheck;
  const rosterCurrent=()=>!rosterCheckRef||rosterCheckRef.current===rosterCheck;
  contextRef.current={user,users,generation,verified,retry};
  useEffect(()=>{
    let live=true;
    const liveRoster=()=>{
      const context=contextRef.current;
      return live&&verified&&rosterCurrent()&&context?.user===user&&context.users===users&&
        context.generation===generation&&context.verified===true&&context.retry===retry;
    };
    set(null);
    if(!liveRoster())return ()=>{live=false;};
    session(user,liveRoster,true).then(async request=>{
      if(!liveRoster())return;
      const {uids}=await request(path+'/grants');
      if(!Array.isArray(uids)||uids.some(uid=>typeof uid!=='string'))throw Error('INVALID_GRANTS_RESPONSE');
      if(liveRoster())set({user,users,generation,retry,request,uids});
    }).catch(()=>{if(liveRoster())set({user,users,generation,retry,error:true});});
    return ()=>{live=false;};
  },[user,users,generation,verified,retry]);
  const current=verified&&rosterCurrent()&&state?.user===user&&state.users===users&&state.generation===generation&&state.retry===retry&&(!state.request||state.request!==retiredRequestRef.current)?state:null;
  currentRef.current=current;
  async function change(uid,granted){
    if(!current?.request||!rosterCurrent()||currentRef.current!==current||busy.current)return;
    busy.current=true;
    const command={};commandRef.current=command;
    // Retire this confirmed read synchronously; another captured tap must never
    // dispatch again, even if React has not committed the pending state.
    retiredRequestRef.current=current.request;currentRef.current=null;
    const authorize=()=>{
      const context=contextRef.current;
      return commandRef.current===command&&rosterCurrent()&&context?.verified===true&&
        context.user===user&&context.users===users&&context.generation===generation&&context.retry===retry;
    };
    set({...current,pending:true});
    try{
      await current.request(path+'/grants/'+encodeURIComponent(uid),granted?'DELETE':'PUT',authorize);
    }catch{
      set(prev=>prev?.request===current.request?{user,users,generation,retry,error:true}:prev);
    }finally{
      // Do not reopen an old callback between this completion and rerender.
      if(commandRef.current===command){
        commandRef.current=null;
        // A request already handed to fetch may have committed even if a
        // later check fails. Retire any overlapping read and re-read grants;
        // never retry the write automatically.
        if(contextRef.current?.user===user){
          if(currentRef.current?.request)retiredRequestRef.current=currentRef.current.request;
          currentRef.current=null;reload(n=>n+1);
        }
      }
      busy.current=false;
    }
  }
  return target=>{
    if(target.disabled||target.role!=='employee')return null;
    const granted=current?.uids?.includes(target.uid);
    const disabled=!current||current.pending||busy.current;
    const message=!verified?'Nie potwierdzono listy kont':!current?'Sprawdzam dostęp…':
      current.error?'Sprawdź dostęp ponownie':current.pending?'Sprawdzam…':
      (granted?'Cofnij podgląd':'Przyznaj podgląd')+' · grafik właściciela i KAMAG';
    return <TouchableOpacity style={slot} accessibilityRole="button" accessibilityLabel={current?.error?message+' (wymagane powiązanie KAMAG)':message} disabled={disabled}
      onPress={()=>{if(!current||!rosterCurrent()||currentRef.current!==current||disabled)return;return current.error?reload(n=>n+1):change(target.uid,granted);}}>
      <Text style={label}>{message}</Text>
    </TouchableOpacity>;
  };
}

export default function OwnerRead({user,week,days,times,geometryConfirmed,authorizeParent=alwaysCurrent,onOverlayIntent,children}){
  const [revision,setRevision]=useState(null);
  const open=!!revision;
  const [snapshot,set]=useState(null);
  const [attempt,recheck]=useState(0),[checking,setChecking]=useState(true);
  const requested=useRef(null),failed=useRef(null),intentGeneration=useRef(0);
  const captureOwner=useRef({}).current;
  const preferenceRef=useRef(null),[preferenceError,setPreferenceError]=useState(false);
  if(preferenceRef.current?.uid!==user.uid)preferenceRef.current={uid:user.uid,enabled:null,serial:0};
  const preference=preferenceRef.current;
  const remember=enabled=>{
    const serial=++preference.serial;
    preference.enabled=enabled;setPreferenceError(false);
    writeOwnerPreference(preference.uid,enabled).catch(()=>{
      if(preferenceRef.current===preference&&preference.serial===serial){preference.enabled=false;if(authorizeParent())setPreferenceError(true);}
    });
  };
  const prepareOpen=()=>{intentGeneration.current++;onOverlayIntent?.(captureOwner,true);};
  const [foreground,show]=useState(visibleNow);
  useEffect(()=>{
    function visibility(){
      const visible=visibleNow();
      if(!visible){intentGeneration.current++;requested.current=null;failed.current=null;set(null);setRevision(null);setChecking(true);}
      show(visible);
    }
    const sub=AppState.addEventListener('change',visibility);
    if(typeof document!=='undefined')document.addEventListener('visibilitychange',visibility);
    visibility();
    return ()=>{
      sub.remove();
      if(typeof document!=='undefined')document.removeEventListener('visibilitychange',visibility);
    };
  },[]);
  useEffect(()=>{
    if(!foreground||!visibleNow()||!authorizeParent())return;
    // A failed open remains a visible retry until a new explicit attempt or
    // scope/foreground change; closing it must not start another grant read.
    if(!revision&&failed.current?.user===user&&failed.current.week===week&&failed.current.attempt===attempt)return;
    let live=true,stop;
    const generation=intentGeneration.current;
    const active=()=>live&&generation===intentGeneration.current&&visibleNow()&&authorizeParent();
    const close=()=>{
      if(!active()){live=false;stop?.();return;}
      live=false;
      stop?.();
      requested.current=null;
      failed.current={user,week,attempt};
      set(null);
      setRevision(null);
      setChecking(false);
    };
    const query='?week='+encodeURIComponent(week);
    async function load(){
      const request=await session(user,active);
      if(!active())return;
      const check=()=>request(path+'/check'+query,'GET',active);
      if(!revision){
        // Resolve local durable preference before requesting the grant proof.
        // A slow storage write must not age that proof before automatic open.
        if(!requested.current&&preference.enabled===null){
          const serial=preference.serial;
          let stored;
          try{stored=await readOwnerPreference(user.uid);}
          catch{stored={enabled:false,error:true};}
          if(!active()||preferenceRef.current!==preference||preference.serial!==serial)return;
          preference.enabled=stored.enabled;setPreferenceError(stored.error);
        }
        const access=await check();
        if(active()&&access?.ok===true&&typeof access.revision==='string'&&access.revision){
          const intent=requested.current;
          requested.current=null;
          failed.current=null;
          set({user,week,revision:access.revision,data:null});
          setChecking(false);
          // A fresh explicit recheck still opens directly. A default is
          // acted on only after this current, successful grant proof.
          if(intent?.user===user&&intent.week===week&&intent.attempt===attempt){
            remember(true);setRevision(access.revision);return;
          }
          if(active()&&preference.enabled===true){
            prepareOpen();setRevision(access.revision);
          }
        }else if(live)close();
        return;
      }
      stop=watchOwner({
        revision,check,read:()=>request(path+query,'GET',active),
        publish:data=>{const rows=buildOwnerEffectiveTileRows(week,data);if(active()){set({user,week,revision,data:rows});setChecking(false);}},close
      });
    }
    set(null);
    setChecking(true);
    load().catch(()=>{if(live)close();});
    return ()=>{
      live=false;
      stop?.();
    };
  },[user,week,revision,foreground,attempt,authorizeParent]);
  const eligible=foreground&&visibleNow()&&authorizeParent();
  const captureActive=eligible&&(open||!!requested.current);
  useLayoutEffect(()=>{onOverlayIntent?.(captureOwner,captureActive);},[onOverlayIntent,captureOwner,captureActive]);
  useLayoutEffect(()=>()=>onOverlayIntent?.(captureOwner,false),[onOverlayIntent,captureOwner]);
  const confirmed=eligible&&snapshot?.user===user&&snapshot.week===week;
  // A denied or failed initial grant check must not strand the reader. A
  // neutral explicit retry reveals no owner data and does not poll while denied.
  const unavailable=failed.current?.user===user&&failed.current.week===week&&failed.current.attempt===attempt;
  const data=confirmed&&open?snapshot.data:null;
  const control=!eligible?null:!confirmed?<View>
    {unavailable&&!checking&&<Text accessibilityRole="alert" style={{...label,color:'#ffadad'}}>Nie udało się potwierdzić grafiku. Sprawdź połączenie lub dostęp i spróbuj ponownie.</Text>}
    <TouchableOpacity style={button} accessibilityRole="button"
      accessibilityState={{disabled:checking}} disabled={checking}
      onPress={()=>{if(checking||requested.current||!visibleNow()||!authorizeParent())return;prepareOpen();failed.current=null;requested.current={user,week,attempt:attempt+1};setChecking(true);recheck(n=>n+1);}}>
      <Text style={{...label,fontWeight:'800'}}>{checking?(open?'Wczytuję grafik właściciela i KAMAG…':'Sprawdzam dostęp do grafiku właściciela i KAMAG…'):'Sprawdź dostęp do grafiku właściciela i KAMAG'}</Text>
    </TouchableOpacity>
  </View>:<View style={{marginVertical:6}}>
    <TouchableOpacity style={button} accessibilityRole="switch" accessibilityState={{checked:open}} onPress={()=>{
      if(!visibleNow()||!authorizeParent())return;
      remember(!open);
      if(!open)prepareOpen();
      else{intentGeneration.current++;set(null);}
      setRevision(open?null:snapshot.revision);
    }}>
      <Text style={{...label,fontWeight:'800'}}>Grafik właściciela i KAMAG · tylko odczyt · {open?'WŁ.':'WYŁ.'}</Text>
    </TouchableOpacity>
    {preferenceError&&<Text accessibilityRole="alert" style={{...label,color:'#ffadad'}}>Nie udało się potwierdzić zapisu ustawienia KAMAG. Automatyczny podgląd wyłączony.</Text>}
    {data&&data.length===0&&<Text style={label}>Brak zmian KAMAG rozpoczynających się w potwierdzonym tygodniu</Text>}
    {open&&<Text style={label}>KAMAG w głównej tabeli · podgląd bez eksportu</Text>}
  </View>;
  return <>{control}<OwnerKamagDisplay week={week} days={days} times={times} rows={data} geometryConfirmed={geometryConfirmed}>{children}</OwnerKamagDisplay></>;
}
