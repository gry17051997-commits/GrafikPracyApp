import React,{useEffect,useRef,useState} from 'react';
import {AppState,Platform,Text,TouchableOpacity,View,useWindowDimensions} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {api,API_TOKEN_KEY} from './apiClient';
import {buildOwnerWeek,readOnce,watchOwner} from './ownerRead.mjs';

const token=()=>AsyncStorage.getItem(API_TOKEN_KEY);
const path='/owner-read';
const label={color:'#c4d2ec',fontSize:14,lineHeight:22};
const button={padding:12,borderRadius:12,backgroundColor:'#263958',marginVertical:6};

async function session(user,live){
  const expectedToken=await token();
  const request=(url,method='GET',authorize)=>{
    const admission=()=>live()&&(!authorize||authorize());
    return readOnce(expectedToken,token,()=>api(url,{
      method,expectedToken,timeoutMs:5000,headers:{'Cache-Control':'no-store'},
      ...(method==='GET'&&/^\/owner-read(?:\/check)?\?week=\d{4}-\d{2}-\d{2}$/.test(url)&&Platform.OS!=='web'?{ownerReadNativeCacheHeaderOnly:true}:{}),
      ...(authorize?{authorize:admission,authorizationErrorCode:'OWNER_GRANT_STALE'}:{})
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
    set(null);
    if(!verified)return ()=>{live=false;};
    session(user,()=>live).then(async request=>{
      const {uids}=await request(path+'/grants');
      if(!Array.isArray(uids)||uids.some(uid=>typeof uid!=='string'))throw Error('INVALID_GRANTS_RESPONSE');
      if(live)set({user,users,generation,retry,request,uids});
    }).catch(()=>{if(live)set({user,users,generation,retry,error:true});});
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

export default function OwnerRead({user,week}){
  const [revision,setRevision]=useState(null);
  const open=!!revision;
  const [snapshot,set]=useState(null);
  const [attempt,recheck]=useState(0),[checking,setChecking]=useState(true);
  const requested=useRef(null),failed=useRef(null);
  const [foreground,show]=useState(true);
  useEffect(()=>{
    function visibility(){
      const visible=(typeof document==='undefined'||!document.hidden)
        && (!AppState.currentState||AppState.currentState==='active');
      if(!visible){requested.current=null;failed.current=null;set(null);setRevision(null);setChecking(true);}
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
    if(!foreground)return;
    // A failed open remains a visible retry until a new explicit attempt or
    // scope/foreground change; closing it must not start another grant read.
    if(!revision&&failed.current?.user===user&&failed.current.week===week&&failed.current.attempt===attempt)return;
    let live=true,stop;
    const active=()=>live;
    const close=()=>{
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
      if(!live)return;
      const check=()=>request(path+'/check'+query);
      if(!revision){
        const access=await check();
        if(live&&access?.ok===true&&typeof access.revision==='string'&&access.revision){
          const intent=requested.current;
          requested.current=null;
          failed.current=null;
          set({user,week,revision:access.revision,data:null});
          setChecking(false);
          // A fresh user-requested recheck can open the same week directly.
          // An initial successful check never starts background reads by itself.
          if(intent?.user===user&&intent.week===week&&intent.attempt===attempt)setRevision(access.revision);
        }else if(live)close();
        return;
      }
      stop=watchOwner({
        revision,check,read:()=>request(path+query),
        publish:data=>{const days=buildOwnerWeek(week,data);set({user,week,revision,data:days});setChecking(false);},close
      });
    }
    set(null);
    setChecking(true);
    load().catch(()=>{if(live)close();});
    return ()=>{
      live=false;
      stop?.();
    };
  },[user,week,revision,foreground,attempt]);
  if(!foreground)return null;
  const confirmed=snapshot?.user===user&&snapshot.week===week;
  // A denied or failed initial grant check must not strand the reader. A
  // neutral explicit retry reveals no owner data and does not poll while denied.
  const unavailable=failed.current?.user===user&&failed.current.week===week&&failed.current.attempt===attempt;
  if(!confirmed)return <View>
    {unavailable&&!checking&&<Text accessibilityRole="alert" style={{...label,color:'#ffadad'}}>Nie udało się potwierdzić grafiku. Sprawdź połączenie lub dostęp i spróbuj ponownie.</Text>}
    <TouchableOpacity style={button} accessibilityRole="button"
      accessibilityState={{disabled:checking}} disabled={checking}
      onPress={()=>{if(checking||requested.current)return;failed.current=null;requested.current={user,week,attempt:attempt+1};setChecking(true);recheck(n=>n+1);}}>
      <Text style={{...label,fontWeight:'800'}}>{checking?(open?'Wczytuję grafik właściciela i KAMAG…':'Sprawdzam dostęp do grafiku właściciela i KAMAG…'):'Sprawdź dostęp do grafiku właściciela i KAMAG'}</Text>
    </TouchableOpacity>
  </View>;
  const data=open?snapshot.data:null;
  return <View style={{marginVertical:6}}>
    <TouchableOpacity style={button} accessibilityRole="button" accessibilityState={{expanded:open}} onPress={()=>setRevision(open?null:snapshot.revision)}>
      <Text style={{...label,fontWeight:'800'}}>{open?'▴':'▾'} Grafik właściciela i KAMAG · tylko odczyt</Text>
    </TouchableOpacity>
    {data&&<View style={{backgroundColor:'#191f2a',padding:12,borderRadius:12}}>
      <Text style={label}>Tydzień od {week} · czas polski</Text>
      {!data.some(day=>day.blocks.length)&&<Text style={label}>Brak zmian w potwierdzonym tygodniu</Text>}
      {data.map(day=>{
        const date=day.date.slice(8,10)+'.'+day.date.slice(5,7),fullDate=date+'.'+day.date.slice(0,4);
        return <View key={day.date} style={{padding:10,marginTop:8,borderRadius:10,backgroundColor:'#222d40'}}>
          <Text style={{...label,fontWeight:'800'}}>{day.name} · {fullDate}</Text>
          {!day.blocks.length&&<Text style={label}>Brak zmian w tym dniu</Text>}
          {day.blocks.map((block,i)=><View key={block.kind+':'+i} style={{marginTop:5,padding:8,borderRadius:8,
            backgroundColor:block.kind==='main'?'#254976':block.kind==='plan'?'#744516':'#574022'}}>
            <Text style={{...label,fontWeight:'800',color:block.kind==='main'?'#c3ddff':'#ffce87'}}>
              {block.kind==='main'?'Magazyn '+block.warehouse+' · zmiana '+block.shift:block.kind==='plan'?'KAMAG plan':'KAMAG wykonanie'}
              {' · '+date+' '+block.start+' – '+date+' '+block.end+(block.continued?' · kontynuacja':'')+(block.continues?' · ciąg dalszy następnego dnia':'')}
            </Text>
          </View>)}
        </View>;
      })}
    </View>}
  </View>;
}
