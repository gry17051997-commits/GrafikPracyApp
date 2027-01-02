import React,{useEffect,useState} from 'react';
import {Platform,Text,View,TouchableOpacity,ScrollView,AppState} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import ScheduleRangePanel from './ScheduleRangePanel';
import {MonthCalendar} from './KamagCalendar';
import TripHistoryPanel from './TripHistoryPanel';
import {API_TOKEN_KEY,fixtureToken,fixtureScope,employeeScope,fixturePeople,fixtureSetScope,fixtureDeny} from './apiClient';
const session=Object.freeze({fixture:true});
const options=['week','two','month','calendar','route','employee'];
const calendarRows=[
 {source:'main',startsAt:'2027-01-05T07:00:00Z',endsAt:'2027-01-05T19:00:00Z',cancelledAt:null},
 {source:'kamag',startsAt:'2027-01-05T17:00:00Z',endsAt:'2027-01-06T05:00:00Z',cancelledAt:null},
 {source:'kamag',startsAt:'2027-01-06T05:00:00Z',endsAt:'2027-01-06T17:00:00Z',cancelledAt:'2027-01-04T07:00:00Z'},
 {source:'kamag',startsAt:'2027-01-07T05:00:00Z',endsAt:'2027-01-07T17:00:00Z',cancelledAt:'2027-01-04T07:00:00Z'},
 {source:'main',startsAt:'2027-01-08T07:00:00Z',endsAt:'2027-01-08T19:00:00Z',cancelledAt:null}
];
const args=Platform.OS==='web'?new URLSearchParams(location.search):new URLSearchParams('');
const initial=options.includes(args.get('mode'))?args.get('mode'):'week';
export default function App(){const [stage,setStage]=useState(initial),[ready,setReady]=useState(false),[date,setDate]=useState('2027-01-05');
 useEffect(()=>{fixtureSetScope(stage==='employee'?employeeScope:fixtureScope);Promise.all([AsyncStorage.setItem(API_TOKEN_KEY,fixtureToken),AsyncStorage.setItem('kamag-overlay-v1:'+fixtureScope.uid,'1'),AsyncStorage.setItem('availability-overlay-v1:'+fixtureScope.uid,'1'),AsyncStorage.setItem('availability-overlay-v1:'+employeeScope.uid,'0')]).then(()=>{if(Platform.OS==='web'||AppState.currentState==='active')setReady(true);else{const timer=setInterval(()=>{if(AppState.currentState==='active'){clearInterval(timer);setReady(true);}},100);}});},[stage]);
 const change=next=>{setReady(false);setStage(next);};
 const save=async(uri,mime,name,guard)=>{
  if(Platform.OS!=='android'||mime!=='image/jpeg'||!/^Grafik_[0-9A-Za-z_-]+\.jpg$/.test(name)||guard?.authorize?.()!==true||await guard?.authorizeFresh?.()!==true||guard?.authorize?.()!==true)return false;
  const dir=FileSystem.documentDirectory+'visual-evidence/';await FileSystem.makeDirectoryAsync(dir,{intermediates:true});
  if(guard.authorize()!==true)return false;await FileSystem.copyAsync({from:uri,to:dir+stage+'_'+name});return guard.authorize()===true;
 };
 const share=async(uri,mime,title,authorize,authorizeFresh)=>save(uri,mime,'Grafik_shared.jpg',{authorize,authorizeFresh});
 return <View style={{flex:1,backgroundColor:'#151922'}}><View style={{flexDirection:'row',flexWrap:'wrap',backgroundColor:'#111827',gap:2,padding:2}}>{options.map(s=><TouchableOpacity key={s} accessibilityRole="button" onPress={()=>change(s)} style={{padding:5,minHeight:28,backgroundColor:'#475569'}}><Text style={{color:'#fff'}}>CASE {s}</Text></TouchableOpacity>)}<TouchableOpacity accessibilityRole="button" onPress={fixtureDeny} style={{padding:5,backgroundColor:'#475569'}}><Text style={{color:'#fff'}}>DENY</Text></TouchableOpacity></View>
 {!ready?<Text>Fixture loading</Text>:stage==='calendar'?<ScrollView contentContainerStyle={{padding:8}}><Text style={{color:'#fff',fontSize:18}}>MOJE fixture exact calendar</Text><MonthCalendar date={date} onDate={setDate} rows={calendarRows} distinguishSources /></ScrollView>:stage==='route'?<ScrollView><TripHistoryPanel vehicleId="fixture-car" initialTripId="fixture-route" personColors={{P:'#f97316'}}/></ScrollView>:<ScheduleRangePanel key={stage} mode={stage==='employee'?'two':stage} onMode={change} initialAnchor="2027-01-04" initialPerson={stage==='week'?'P':null} scope={stage==='employee'?employeeScope:fixtureScope} session={session} authorizeParent={()=>true} defaultPeople={fixturePeople} saveFile={save} shareFile={share}/>}
 </View>;
}
