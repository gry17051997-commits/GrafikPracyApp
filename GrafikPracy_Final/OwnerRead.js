import React,{useEffect,useRef,useState} from 'react';
import {AppState,Text,TouchableOpacity,View} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {api,API_TOKEN_KEY} from './apiClient';
import {formatRange,readOnce} from './ownerRead.mjs';

const token=()=>AsyncStorage.getItem(API_TOKEN_KEY);
const path='/owner-read';
const label={color:'#c4d2ec',fontSize:14,lineHeight:22};
const button={padding:12,borderRadius:12,backgroundColor:'#263958',marginVertical:6};

async function session(user,live){
  const expectedToken=await token();
  const request=(url,method='GET')=>readOnce(expectedToken,token,()=>api(url,{
    method,expectedToken,timeoutMs:5000,headers:{'Cache-Control':'no-store'}
  }),live);
  const me=(await request('/me')).user;
  if(!me||me.disabled||me.uid!==user.uid||me.role!==user.role)throw Error('SESSION_CHANGED');
  return request;
}

export function useOwnerGrants(user,users){
  const [state,set]=useState(null);
  const [retry,reload]=useState(0);
  const busy=useRef(false);
  useEffect(()=>{
    let live=true;
    set(null);
    session(user,()=>live).then(async request=>{
      const {uids}=await request(path+'/grants');
      if(live)set({user,users,request,uids});
    }).catch(()=>{if(live)set({user,users,error:true});});
    return ()=>{live=false;};
  },[user,users,retry]);
  const current=state?.user===user&&state.users===users?state:null;
  async function change(uid,granted){
    if(!current?.request||busy.current)return;
    busy.current=true;
    set({...current,pending:true});
    try{
      await current.request(path+'/grants/'+encodeURIComponent(uid),granted?'DELETE':'PUT');
      reload(n=>n+1);
    }catch{
      set(prev=>prev?.request===current.request?{user,users,error:true}:prev);
    }finally{busy.current=false;}
  }
  return target=>{
    if(target.disabled||target.role!=='employee'||!current)return null;
    const granted=current.uids?.includes(target.uid);
    return <TouchableOpacity style={button} accessibilityRole="button" disabled={current.pending}
      onPress={()=>current.error?reload(n=>n+1):change(target.uid,granted)}>
      <Text style={label}>{current.error?'Sprawdź dostęp ponownie (wymagane powiązanie KAMAG)':current.pending?'Sprawdzam…':
        (granted?'Cofnij podgląd':'Przyznaj podgląd')+' · grafik właściciela i KAMAG'}</Text>
    </TouchableOpacity>;
  };
}

export default function OwnerRead({user,week}){
  const [open,setOpen]=useState(false);
  const [snapshot,set]=useState(null);
  const [foreground,show]=useState(true);
  useEffect(()=>{
    function visibility(){
      const visible=(typeof document==='undefined'||!document.hidden)
        && (!AppState.currentState||AppState.currentState==='active');
      if(!visible){set(null);setOpen(false);}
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
    let live=true,timer,expiry;
    const active=()=>live;
    const close=()=>{
      live=false;
      clearTimeout(timer);
      clearTimeout(expiry);
      set(null);
      setOpen(false);
    };
    const query='?week='+encodeURIComponent(week);
    async function load(){
      const request=await session(user,active);
      const data=open?await request(path+query):null;
      // A late response cannot reopen the panel after the grant has been revoked.
      async function verify(){
        const result=await request(path+'/check'+query);
        if(!active()||result?.ok!==true)throw Error('EXPIRED');
        clearTimeout(expiry);
        set({user,week,data});
        if(open){
          expiry=setTimeout(close,10000);
          timer=setTimeout(()=>verify().catch(()=>{if(live)close();}),5000);
        }
      }
      await verify();
    }
    set(null);
    load().catch(()=>{if(live)close();});
    return ()=>{
      live=false;
      clearTimeout(timer);
      clearTimeout(expiry);

    };
  },[user,week,open,foreground]);
  if(!foreground||snapshot?.user!==user||snapshot.week!==week)return null;
  const data=open?snapshot.data:null;
  return <View style={{marginVertical:6}}>
    <TouchableOpacity style={button} accessibilityRole="button" accessibilityState={{expanded:open}} onPress={()=>setOpen(!open)}>
      <Text style={{...label,fontWeight:'800'}}>{open?'▴':'▾'} Grafik właściciela i KAMAG · tylko odczyt</Text>
    </TouchableOpacity>
    {data&&<View style={{backgroundColor:'#191f2a',padding:12,borderRadius:12}}>
      <Text style={label}>Tydzień od {week} · czas polski</Text>
      {!data.main.length&&!data.kamag.length&&<Text style={label}>Brak zmian</Text>}
      {data.main.map((r,i)=><Text key={i} style={label}>Grafik · {formatRange(r.startsAt,r.endsAt)}</Text>)}
      {data.kamag.map((r,i)=><View key={i} style={{marginTop:8}}>
        {r.startsAt&&<Text style={{...label,color:'#ffca73'}}>KAMAG plan · {formatRange(r.startsAt,r.endsAt)}</Text>}
        {r.actualStartsAt&&<Text style={label}>KAMAG wykonanie · {formatRange(r.actualStartsAt,r.actualEndsAt)}</Text>}
      </View>)}
    </View>}
  </View>;
}
