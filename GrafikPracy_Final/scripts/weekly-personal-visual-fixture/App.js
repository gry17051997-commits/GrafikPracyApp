import React,{useEffect,useState} from 'react';
import {Platform,Text,View,TouchableOpacity,PixelRatio,Dimensions} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import ScheduleRangePanel from './ScheduleRangePanel';
import LegacyWeekly from './LegacyWeekly';
import {API_TOKEN_KEY,fixtureToken,fixtureScope,fixturePeople} from './apiClient';
const session=Object.freeze({fixture:true});
export default function App(){const [which,setWhich]=useState('fixed'),[ready,setReady]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>{Promise.all([AsyncStorage.setItem(API_TOKEN_KEY,fixtureToken),AsyncStorage.setItem('kamag-overlay-v1:'+fixtureScope.uid,'1'),AsyncStorage.setItem('availability-overlay-v1:'+fixtureScope.uid,'0')]).then(()=>setReady(true));},[]);
 if(!ready)return <Text>Fixture loading</Text>;
 const destination=async(uri,mime,name,authorize,authorizeFresh)=>{
  if(Platform.OS!=='android'||mime!=='image/jpeg'||authorize?.()!==true||authorizeFresh&&await authorizeFresh()!==true||authorize()!==true)return false;
  const dir=FileSystem.documentDirectory+'visual-evidence/';await FileSystem.makeDirectoryAsync(dir,{intermediates:true});
  if(authorize()!==true)return false;
  await FileSystem.copyAsync({from:uri,to:dir+name});
  setNotice('MOCK DESTINATION '+name);return authorize()===true;
 };
 const save=(uri,mime,name,guard)=>destination(uri,mime,which+'_save_'+name,guard.authorize,guard.authorizeFresh);
 const share=(uri,mime,title,authorize,authorizeFresh)=>destination(uri,mime,which+'_share_'+Date.now()+'.jpg',authorize,authorizeFresh);
 return <View style={{flex:1,backgroundColor:'#151922'}}><View style={{backgroundColor:'#111827',padding:6,flexDirection:'row',flexWrap:'wrap',gap:4}}>{['fixed','table','list','all'].map(k=><TouchableOpacity key={k} accessibilityRole="button" onPress={()=>{setNotice('');setWhich(k)}} style={{minHeight:36,padding:5,backgroundColor:'#334155'}}><Text style={{color:'#fff'}}>CASE {k}</Text></TouchableOpacity>)}<Text style={{color:'#fff'}}>FIXTURE {which} · {Math.round(Dimensions.get('window').width)}dp · DPR {PixelRatio.get()}</Text>{!!notice&&<Text style={{color:'#fff'}}>{notice}</Text>}</View>
 {which==='fixed'?<ScheduleRangePanel key={which} mode="week" onMode={()=>{}} initialAnchor="2027-01-04" initialPerson="P" scope={fixtureScope} session={session} authorizeParent={()=>true} defaultPeople={fixturePeople} saveFile={save} shareFile={share}/>:<LegacyWeekly key={which} format={which==='list'?'list':'table'} sharePerson={which==='all'?'all':'P'} saveFileToDevice={save} shareFile={share}/>}</View>;
}
