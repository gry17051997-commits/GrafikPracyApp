import React,{useEffect,useState} from 'react';
import {Platform,Text,View,TouchableOpacity,PixelRatio,Dimensions} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import ScheduleRangePanel from './ScheduleRangePanel';
import {API_TOKEN_KEY,fixtureToken,fixtureScope,fixturePeople} from './apiClient';
const session=Object.freeze({fixture:true});
const args=Platform.OS==='web'?new URLSearchParams(location.search):new URLSearchParams('');
const cases=[['week','2027-01-04'],['two','2027-01-04'],['month','2027-02-15'],['month','2028-02-15'],['month','2027-04-15'],['month','2027-05-15'],['week','2027-01-04']];
const modeValue=['week','two','month'].includes(args.get('mode'))?args.get('mode'):'week';
const anchorValue=/^\d{4}-\d{2}-\d{2}$/.test(args.get('anchor')||'')?args.get('anchor'):'2027-01-04';
export default function App(){const [mode,setMode]=useState(modeValue),[anchor,setAnchor]=useState(anchorValue),[caseId,setCaseId]=useState('web'),[ready,setReady]=useState(false);
 useEffect(()=>{Promise.all([AsyncStorage.setItem(API_TOKEN_KEY,fixtureToken),AsyncStorage.setItem('kamag-overlay-v1:'+fixtureScope.uid,'1'),AsyncStorage.setItem('availability-overlay-v1:'+fixtureScope.uid,'1')]).then(()=>setReady(true));},[]);
 if(!ready)return <Text>Fixture loading</Text>;
 const save=async(uri,mime,name,guard)=>{
  if(Platform.OS!=='android'||mime!=='image/jpeg'||!/^Grafik_[0-9A-Za-z_-]+\.jpg$/.test(name)||guard?.authorize?.()!==true||await guard?.authorizeFresh?.()!==true||guard?.authorize?.()!==true)return false;
  const dir=FileSystem.documentDirectory+'visual-evidence/';await FileSystem.makeDirectoryAsync(dir,{intermediates:true});
  if(guard.authorize()!==true)return false;
  const path=dir+caseId+'_'+name;await FileSystem.copyAsync({from:uri,to:path});
  return guard.authorize()===true;
 };
 return <View style={{flex:1,backgroundColor:'#151922'}}>{Platform.OS==='android'&&<View style={{backgroundColor:'#111827',padding:6,flexDirection:'row',flexWrap:'wrap',gap:4}}>{cases.map(([m,a],i)=><TouchableOpacity key={i} accessibilityRole="button" onPress={()=>{setAnchor(a);setMode(m);setCaseId('case'+i)}} style={{minHeight:36,padding:5,backgroundColor:'#334155'}}><Text style={{color:'#fff'}}>CASE {i}</Text></TouchableOpacity>)}<Text style={{color:'#fff'}}>FIXTURE {caseId} · {Math.round(Dimensions.get('window').width)}dp · DPR {PixelRatio.get()}</Text></View>}
 <ScheduleRangePanel key={caseId} mode={mode} onMode={setMode} initialAnchor={anchor} scope={fixtureScope} session={session} authorizeParent={()=>true} defaultPeople={fixturePeople} saveFile={save}/></View>;
}
