import {useOwnerGrants} from './OwnerRead';
import React, {useEffect, useRef, useState} from 'react';
import {Alert, AppState, Platform, Modal, ScrollView, Text, TextInput, TouchableOpacity, View,useWindowDimensions} from 'react-native';
import {api} from './apiClient';
import AdminFleetPanel from './AdminFleetPanel';
import {createUserWithoutFunctions, updateUserProfileWithoutFunctions, disableUserWithoutFunctions, enableUserWithoutFunctions, deleteUserAccountWithoutFunctions} from './AdminUserService';

const KEYS=['P','M','L'];
const ROLES=['employee','locator','admin'];
const validUserRows=rows=>{
  if(!Array.isArray(rows))return false;
  const seen=new Set();
  return rows.every(row=>{
    if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.uid!=='string'||!row.uid.trim()||row.uid.trim()!==row.uid||
      !ROLES.includes(row.role)||(Object.hasOwn(row,'disabled')&&typeof row.disabled!=='boolean')||
      ['displayName','email','personKey'].some(key=>row[key]!=null&&typeof row[key]!=='string')||seen.has(row.uid))return false;
    seen.add(row.uid);return true;
  });
};
// Keep identical server rows referentially stable across polling; never merge
// a removed row back into the authoritative list.
const sameUserRows=(a,b)=>a.length===b.length&&a.every((row,i)=>{
  const next=b[i],keys=Object.keys(row);
  return !!next&&keys.length===Object.keys(next).length&&keys.every(key=>Object.hasOwn(next,key)&&Object.is(row[key],next[key]));
});

export default function AdminUsersPanel({cloudUser,rosterEnabled,rosterCurrent,rosterScopeKey,rosterSlotRef}) {
  const {width,fontScale}=useWindowDimensions();
  const scale=Math.max(1,Number(fontScale)||1),available=Math.max(120,(Number(width)||360)-104);
  const rosterStatusSize=Math.ceil(2+19*scale*Math.max(2,Math.ceil(43*7*scale/available)));
  const [users,setUsers]=useState([]);
  const loadGeneration=useRef(0);
  const [rosterCheck,setRosterCheck]=useState({generation:0,verified:false,scopeKey:null});
  const rosterCheckRef=useRef(rosterCheck);
  const markRoster=verified=>{const next={generation:rosterCheckRef.current.generation+1,verified,scopeKey:rosterScopeKey};rosterCheckRef.current=next;setRosterCheck(next);};
  const visibleNow=()=>Platform.OS==='web'?typeof document!=='undefined'&&document.visibilityState==='visible'&&document.hidden!==true:AppState.currentState==='active';
  const leaseCurrent=()=>rosterEnabled===true&&typeof rosterCurrent==='function'&&rosterCurrent()===true&&visibleNow();
  // Captured grant callbacks also see the parent lease retired synchronously,
  // before React cleans up the roster effect or commits a new render.
  const grantRosterRef={get current(){return leaseCurrent()&&rosterCheckRef.current.scopeKey===rosterScopeKey?rosterCheckRef.current:null;}};
  const rosterVerified=rosterCheck.verified&&rosterCheck.scopeKey===rosterScopeKey&&rosterCheckRef.current===rosterCheck&&leaseCurrent();
  const grantRosterCheck=rosterVerified?rosterCheck:{generation:rosterCheck.generation,verified:false};
  const grantControl=useOwnerGrants(cloudUser,users,grantRosterCheck,grantRosterRef);
  const [showDisabled,setShowDisabled]=useState(false);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [rosterNotice,setRosterNotice]=useState('');
  const [modal,setModal]=useState(null);
  const [removal,setRemoval]=useState(null);
  const [confirmation,setConfirmation]=useState('');
  const [removalError,setRemovalError]=useState('');
  const [form,setForm]=useState({email:'',password:'',displayName:'',personKey:'',role:'employee'});

  useEffect(()=>{
    let mounted=true;
    let foreground=visibleNow();
    const current=()=>mounted&&foreground&&leaseCurrent();
    const retire=()=>{
      loadGeneration.current++;
      if(mounted)markRoster(false);
      else rosterCheckRef.current={generation:rosterCheckRef.current.generation+1,verified:false,scopeKey:rosterScopeKey};
    };
    const load=async()=>{
      if(!current()||!rosterSlotRef||rosterSlotRef.current)return;
      const slot={};rosterSlotRef.current=slot;
      const generation=++loadGeneration.current;
      markRoster(false);
      const admitted=()=>current()&&generation===loadGeneration.current;
      try{
        const data=await api('/users',{authorize:admitted});
        if(!admitted())return;
        if(!validUserRows(data?.users))throw Error('INVALID_USERS_RESPONSE');
        const next=data.users.slice().sort((x,y)=>String(x.displayName||x.email||x.uid).localeCompare(String(y.displayName||y.email||y.uid))||String(x.uid).localeCompare(String(y.uid)));
        setUsers(current=>sameUserRows(current,next)?current:next);
        markRoster(true);
        setRosterNotice('');
      }catch(e){if(admitted()){markRoster(false);setRosterNotice('Lista kont niepotwierdzona. Ponowię odczyt.');}}
      finally{if(rosterSlotRef.current===slot)rosterSlotRef.current=null;}
    };
    const visibility=value=>{
      if(!mounted||foreground===value)return;
      foreground=value;
      if(!foreground)retire();else load();
    };
    if(current()&&rosterSlotRef&&!rosterSlotRef.current)load();else retire();
    const timer=setInterval(load,5000);
    const checkWeb=()=>visibility(visibleNow());
    const subscription=Platform.OS==='web'?null:AppState.addEventListener('change',value=>visibility(value==='active'));
    if(Platform.OS==='web'&&typeof document!=='undefined')document.addEventListener('visibilitychange',checkWeb);
    return()=>{
      mounted=false;retire();clearInterval(timer);subscription?.remove?.();
      if(Platform.OS==='web'&&typeof document!=='undefined')document.removeEventListener('visibilitychange',checkWeb);
    };
  },[cloudUser?.uid,rosterEnabled,rosterScopeKey,rosterSlotRef]);
  const create=()=>{setError('');setForm({email:'',password:'',displayName:'',personKey:'',role:'employee'});setModal({mode:'create'});};
  const edit=u=>{setError('');setForm({email:u.email||'',password:'',displayName:u.displayName||'',personKey:u.role==='employee'?(u.personKey||''):'',role:ROLES.includes(u.role)?u.role:'employee'});setModal({mode:'edit',user:u});};
  const close=()=>{if(!busy)setModal(null);};
  const activeAdminCount=users.filter(u=>u.role==='admin'&&!u.disabled).length;
  const roleOptions=modal?.mode==='create'
    ? ROLES.filter(role=>role!=='admin')
    : modal?.user?.role==='admin'
      ? ROLES
      : ROLES.filter(role=>role!=='admin');

  const save=async()=>{
    if(!modal)return;
    setBusy(modal.mode==='create'?'create':modal.user.uid);setError('');
    try{
      if(modal.mode==='create') await createUserWithoutFunctions(form, cloudUser?.uid);
      else await updateUserProfileWithoutFunctions(modal.user.uid,form);
      setModal(null);
      Alert.alert('Gotowe',modal.mode==='create'?(form.role==='locator'?'Lokalizator został dodany.':form.role==='admin'?'Administrator został dodany.':'Pracownik został dodany.'):(form.role==='locator'?'Dane lokalizatora zapisane.':form.role==='admin'?'Dane administratora zapisane.':'Dane pracownika zapisane.'));
    }catch(e){setError((e?.message||'Operacja nie powiodła się.')+' ('+(e?.code||'unknown')+')');}
    finally{setBusy('');}
  };

  const enable=async u=>{
    if(!u?.uid||u.uid===cloudUser?.uid)return;
    setBusy(u.uid);setError('');
    try{
      await enableUserWithoutFunctions(u.uid);
      Alert.alert('Gotowe','Konto zostało ponownie aktywowane.');
    }catch(e){setError((e?.message||'Nie udało się aktywować konta.')+' ('+(e?.code||'unknown')+')');}
    finally{setBusy('');}
  };

  const remove=(u,mode)=>{
    if(!u?.uid||u.uid===cloudUser?.uid||busy)return;
    setRemovalError('');setConfirmation('');setRemoval({user:u,mode});
  };
  const submitRemoval=async()=>{
    if(!removal||busy)return;
    const {user:u,mode}=removal;
    if(mode==='permanent'&&confirmation!=='USUŃ')return;
    setBusy(u.uid);setRemovalError('');
    try{
      if(mode==='archive'){
        await disableUserWithoutFunctions(u.uid);
        loadGeneration.current++;
        markRoster(false);
        setUsers(current=>current.map(row=>row.uid===u.uid?{...row,disabled:true}:row));
      }else{
        await deleteUserAccountWithoutFunctions(u.uid,confirmation);
        loadGeneration.current++;
        markRoster(false);
        setUsers(current=>current.filter(row=>row.uid!==u.uid));
      }
      setRemoval(null);setConfirmation('');
    }catch(e){
      const labels={ARCHIVE_FIRST:'najpierw archiwizuj konto',HISTORY_NOT_PROVEN_ABSENT:'nie można potwierdzić braku historii konta',SCHEMA_NOT_VERIFIED:'niezweryfikowane zależności bazy',ASSIGNMENTS:'przypisania pojazdów lub urządzeń',SESSIONS:'sesje logowania',GRANTS:'uprawnienia',SECURITY_AUDIT:'audyt bezpieczeństwa',SETTLEMENTS:'rozliczenia',AVAILABILITY:'niedostępność',SCHEDULES:'grafiki',DOCUMENTS_AUDIT_LEDGER:'dokumenty, raporty i audyt',TRIPS:'trasy'};
      const categories=(e?.details?.categories||[]).map(key=>labels[key]||'niezweryfikowane zależności');
      if(e?.code==='USER_DELETE_BLOCKED')setRemovalError('Trwałe usunięcie zablokowane: '+(categories.join(', ')||'chroniona historia')+'. Konto nie zostało trwale usunięte.');
      else if(e?.code==='ADMIN_ACCOUNT_PROTECTED'||e?.code==='LAST_ADMIN_REQUIRED'||e?.code==='CANNOT_DELETE_SELF')setRemovalError('Konto administratora jest chronione.');
      else setRemovalError('Nie potwierdzono operacji. Odśwież listę i sprawdź stan konta przed ponowną próbą.');
    }finally{setBusy('');}
  };

  const input=(label,key,props={})=><View style={{marginBottom:9}}>
    <Text style={{color:'#c7ccd6',fontSize:12,fontWeight:'800',marginBottom:4}}>{label}</Text>
    <TextInput value={form[key]} onChangeText={v=>setForm(f=>({...f,[key]:v}))} placeholderTextColor="#6f7888" style={{backgroundColor:'#11151c',borderWidth:1,borderColor:'#303a4a',borderRadius:11,color:'#fff',padding:11,fontSize:16}} {...props}/>
  </View>;

  const rosterStatus=rosterNotice||(rosterVerified?'Lista kont odświeżana automatycznie.':users.length?'Lista kont niepotwierdzona. Sprawdzam ponownie.':'Sprawdzam listę kont…');
  return <View style={{marginTop:16}}>
    <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:8}}>
      <View style={{flex:1}}><Text style={{color:'#fff',fontSize:19,fontWeight:'900'}}>👥 Pracownicy i konta</Text><Text style={{color:'#9299a8',fontSize:13,marginTop:3}}>Dodawanie, edycja, role, przypisanie i bezpieczna archiwizacja.</Text></View>
      <TouchableOpacity onPress={create} disabled={!!busy} style={{backgroundColor:'#3f78ed',borderRadius:11,paddingVertical:10,paddingHorizontal:12}}><Text style={{color:'#fff',fontWeight:'900'}}>＋ DODAJ</Text></TouchableOpacity>
    </View>
    <View style={{minHeight:rosterStatusSize,justifyContent:'center',marginBottom:8}}><Text accessibilityLiveRegion="polite" accessibilityLabel={rosterVerified?'Lista kont':rosterStatus} style={{color:rosterVerified?'#9299a8':'#fbbf24',fontSize:13,lineHeight:19}}>{rosterStatus}</Text></View>
    {!!error&&<Text style={{color:'#ff8a8a',fontSize:13,lineHeight:19,marginBottom:8}}>⚠️ {error}</Text>}
    {activeAdminCount>1&&<Text style={{color:'#fbbf24',fontSize:13,lineHeight:19,marginBottom:8,fontWeight:'800'}}>⚠️ Wykryto {activeAdminCount} aktywnych administratorów. Zachowaj jedno aktywne konto, a pozostałe zmień na pracowników lub lokalizatorów.</Text>}
    <TouchableOpacity onPress={()=>setShowDisabled(v=>!v)} disabled={!!busy} style={{backgroundColor:'#252b36',borderRadius:10,paddingVertical:9,paddingHorizontal:12,marginBottom:9}}>
      <Text style={{color:'#cbd5e1',fontWeight:'900'}}>{showDisabled?'Ukryj archiwum':'Pokaż archiwum'}</Text>
    </TouchableOpacity>
    {users.filter(u=>showDisabled || !u.disabled).map(u=>{ 
      const self=u.uid===cloudUser?.uid;
      const actionView=(
        <View style={{flexDirection:'row',flexWrap:'wrap',justifyContent:'flex-end',gap:6,maxWidth:'52%'}}>
          {!u.disabled && (
            <TouchableOpacity disabled={!!busy} onPress={()=>edit(u)} style={{backgroundColor:'#293c62',borderRadius:10,paddingVertical:9,paddingHorizontal:10}}>
              <Text style={{color:'#fff',fontWeight:'900'}}>✏️</Text>
            </TouchableOpacity>
          )}
          {u.disabled ? (
            <>
            <TouchableOpacity disabled={!!busy} onPress={()=>enable(u)} style={{backgroundColor:'#28644a',borderRadius:10,paddingVertical:9,paddingHorizontal:10}}>
              <Text style={{color:'#fff',fontWeight:'900'}}>PRZYWRÓĆ</Text>
            </TouchableOpacity>
            {u.role!=='admin'&&<TouchableOpacity disabled={!!busy} onPress={()=>remove(u,'permanent')} style={{backgroundColor:'#7b3039',borderRadius:10,paddingVertical:9,paddingHorizontal:10}}><Text style={{color:'#fff',fontWeight:'900'}}>USUŃ TRWALE</Text></TouchableOpacity>}
            </>
          ) : (
            <TouchableOpacity disabled={!!busy} onPress={()=>remove(u,'archive')} style={{backgroundColor:'#7b3039',borderRadius:10,paddingVertical:9,paddingHorizontal:10}}>
              <Text style={{color:'#fff',fontWeight:'900'}}>{busy===u.uid?'…':'ARCHIWIZUJ'}</Text>
            </TouchableOpacity>
          )}
        </View>
      );
      return (
        <View key={u.uid} style={{backgroundColor:'#1c2029',borderRadius:14,padding:13,marginBottom:8,borderWidth:1,borderColor:'#2b313d'}}>
          <View style={{flexDirection:'row',alignItems:'center'}}>
            <View style={{flex:1}}>
              <Text style={{color:'#fff',fontSize:15,fontWeight:'900'}}>{u.displayName||u.email||'Bez nazwy'}</Text>
              <Text style={{color:'#aab3c2',fontSize:12,marginTop:3}}>{u.email||'Brak e-maila'}</Text>
              <Text style={{color:'#9299a8',fontSize:12,marginTop:3}}>{u.role==='admin'?'👑 Administrator':u.role==='locator'?'📍 Lokalizator':'👤 Pracownik'}{u.personKey?' · '+u.personKey:''}{u.disabled?' · ARCHIWUM':''}</Text>
            </View>
            {self ? <Text style={{color:'#75a1ff',fontSize:12,fontWeight:'900'}}>TO TY</Text> : actionView}
          </View>
          {grantControl(u)}
        </View>
      );
    })}
    {rosterVerified&&!users.length&&<View style={{backgroundColor:'#1c2029',borderRadius:14,padding:14}}><Text style={{color:'#9299a8'}}>Brak zarejestrowanych użytkowników.</Text></View>}

    <Modal visible={!!modal} transparent animationType="fade" onRequestClose={close}>
      <View style={{flex:1,backgroundColor:'rgba(0,0,0,.78)',justifyContent:'center',padding:14}}>
        <View style={{backgroundColor:'#191d26',borderRadius:22,padding:18,borderWidth:1,borderColor:'#344054',maxHeight:'92%'}}>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={{color:'#fff',fontSize:22,fontWeight:'900'}}>{modal?.mode==='create'?'➕ Nowe konto':'✏️ Edycja konta'}</Text>
            <Text style={{color:'#9299a8',fontSize:13,marginTop:5,marginBottom:12}}>{modal?.mode==='create'?'Utwórz konto logowania i profil.':'E-mail i hasło ustawia się podczas tworzenia konta. Edycja zmienia profil, rolę i przypisanie.'}</Text>
            {input('Imię i nazwisko','displayName',{placeholder:'np. Jan Kowalski'})}
            {input('E-mail','email',{placeholder:'pracownik@firma.pl',autoCapitalize:'none',keyboardType:'email-address',editable:modal?.mode==='create'})}
            {modal?.mode==='create'&&input('Hasło, min. 6 znaków','password',{placeholder:'Hasło',secureTextEntry:true})}
            <Text style={{color:'#c7ccd6',fontSize:12,fontWeight:'800',marginBottom:5}}>Przypisanie</Text>
            <View style={{flexDirection:'row',gap:6,marginBottom:10}}>{['',...KEYS].map(k=><TouchableOpacity key={k} onPress={()=>setForm(f=>({...f,personKey:k}))} style={{backgroundColor:form.personKey===k?'#3f78ed':'#252b35',borderRadius:10,padding:10}}><Text style={{color:'#fff',fontWeight:'800'}}>{k||'BRAK'}</Text></TouchableOpacity>)}</View>
            <Text style={{color:'#c7ccd6',fontSize:12,fontWeight:'800',marginBottom:5}}>Rola</Text>
            <View style={{flexDirection:'row',gap:6,marginBottom:10}}>{roleOptions.map(role=><TouchableOpacity key={role} disabled={modal?.user?.uid===cloudUser?.uid&&role!=='admin'} onPress={()=>setForm(f=>({...f,role,personKey:role==='employee'?f.personKey:''}))} style={{backgroundColor:form.role===role?'#3f78ed':'#252b35',borderRadius:10,padding:10,opacity:(modal?.user?.uid===cloudUser?.uid&&role!=='admin')?.45:1}}><Text style={{color:'#fff',fontWeight:'800'}}>{role==='admin'?'👑 ADMIN':role==='locator'?'📍 LOKALIZATOR':'👤 PRACOWNIK'}</Text></TouchableOpacity>)}</View>
            {!!error&&<Text style={{color:'#ff8a8a',fontSize:13,lineHeight:19,marginBottom:8}}>{error}</Text>}
            <View style={{flexDirection:'row',gap:8}}><TouchableOpacity onPress={close} disabled={!!busy} style={{flex:1,backgroundColor:'#303744',borderRadius:12,padding:13,alignItems:'center'}}><Text style={{color:'#fff',fontWeight:'900'}}>ANULUJ</Text></TouchableOpacity><TouchableOpacity onPress={save} disabled={!!busy} style={{flex:1,backgroundColor:'#3f78ed',borderRadius:12,padding:13,alignItems:'center'}}><Text style={{color:'#fff',fontWeight:'900'}}>{busy?'ZAPISUJĘ…':'ZAPISZ'}</Text></TouchableOpacity></View>
          </ScrollView>
        </View>
      </View>
    </Modal>
    <Modal visible={!!removal} transparent animationType="fade" onRequestClose={()=>{if(!busy)setRemoval(null);}}>
      <View style={{flex:1,backgroundColor:'rgba(0,0,0,.78)',justifyContent:'center',padding:14}}>
        <View style={{backgroundColor:'#191d26',borderRadius:18,padding:18,borderWidth:1,borderColor:'#344054'}}>
          <Text style={{color:'#fff',fontSize:20,fontWeight:'900'}}>{removal?.mode==='permanent'?'Usuń trwale':'Archiwizuj konto'}</Text>
          <Text style={{color:'#fff',marginTop:8,fontWeight:'700'}}>{removal?.user?.displayName||removal?.user?.email}</Text>
          <Text style={{color:'#cbd5e1',marginVertical:10}}>{removal?.mode==='permanent'?'Operacja nieodwracalna. Serwer sprawdzi chronione zależności. Jeśli nie potwierdzi ich braku, konto pozostanie w archiwum. Wpisz USUŃ, aby potwierdzić.':'Konto zniknie z aktywnej listy i utraci dostęp do aplikacji. Grafiki, rozliczenia, trasy i powiązania pozostaną. Można je ponownie aktywować z archiwum.'}</Text>
          {removal?.mode==='permanent'&&<TextInput accessibilityLabel="Potwierdzenie trwałego usunięcia" placeholder="USUŃ" placeholderTextColor="#9299a8" value={confirmation} onChangeText={setConfirmation} editable={!busy} autoCapitalize="characters" style={{backgroundColor:'#11151c',borderColor:'#303a4a',borderWidth:1,borderRadius:10,padding:12,color:'#fff',marginBottom:10}}/>}
          {!!removalError&&<Text style={{color:'#ff8a8a',marginBottom:10}}>{removalError}</Text>}
          <View style={{flexDirection:'row',gap:8}}>
            <TouchableOpacity disabled={!!busy} onPress={()=>{setRemoval(null);setRemovalError('');}} style={{flex:1,backgroundColor:'#303744',padding:12,borderRadius:10,alignItems:'center'}}><Text style={{color:'#fff',fontWeight:'900'}}>ANULUJ</Text></TouchableOpacity>
            <TouchableOpacity disabled={!!busy||(removal?.mode==='permanent'&&confirmation!=='USUŃ')} onPress={submitRemoval} style={{flex:1,backgroundColor:'#7b3039',padding:12,borderRadius:10,alignItems:'center',opacity:busy||(removal?.mode==='permanent'&&confirmation!=='USUŃ')?.45:1}}><Text style={{color:'#fff',fontWeight:'900'}}>{busy?'SPRAWDZAM…':removal?.mode==='permanent'?'USUŃ TRWALE':'ARCHIWIZUJ'}</Text></TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
    <AdminFleetPanel />
  </View>;
}
