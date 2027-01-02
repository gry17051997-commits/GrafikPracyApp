import React,{useEffect,useMemo,useRef,useState} from 'react';
import {AppState,Platform,PixelRatio,ScrollView,Text,TouchableOpacity,View,StyleSheet} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {captureRef} from 'react-native-view-shot';
import {api,API_TOKEN_KEY} from './apiClient';
import {plusDays} from './kamagViewModel.mjs';
import {planScheduleRange,readScheduleRange} from './scheduleRange.mjs';
import {SCHEDULE_PRINT_PRESETS,buildScheduleExportPresentation,planScheduleJpgCapture,initialScheduleExportPages,splitScheduleExportPages,renderSchedulePrintHtml,selectedKamagCells,allKamagRangeMarks,allKamagOutsideText} from './scheduleExportPresentation.mjs';
import {captureVerifiedScheduleRange} from './scheduleRangeCapture.mjs';
import {readScheduleLayerPreference,writeScheduleLayerPreference} from './ScheduleLayers';

const modes=[['weekly','Tydzień · edycja'],['week',Platform.OS==='web'?'Podgląd tygodnia':'JPG tygodnia'],['two','2 tygodnie'],['month','Miesiąc']];
export function ScheduleRangeSelector({mode,onMode,blockedReason=''}){
 return <View style={{gap:6}}>
  <Text style={S.title}>Widok grafiku</Text>
  <View style={S.row}>{modes.map(([key,label])=>{
   const disabled=key!=='weekly'&&!!blockedReason;
   return <Chip key={key} label={label} selected={mode===key} disabled={disabled} onPress={()=>{if(!disabled)onMode(key);}}/>;
  })}</View>
  {!!blockedReason&&<Text accessibilityLiveRegion="polite" style={S.muted}>{blockedReason} Podgląd i JPG będą dostępne po potwierdzeniu danych. Widok tygodniowy pozostaje dostępny. Jeśli problem nie ustępuje, sprawdź połączenie z internetem i wróć do grafiku.</Text>}
 </View>;
}
function Chip({label,onPress,selected=false,disabled=false}){
 return <TouchableOpacity accessibilityRole="button" accessibilityState={{selected,disabled}} disabled={disabled} onPress={onPress} style={[S.chip,selected&&S.selected,disabled&&S.disabled]}><Text style={S.chipText}>{label}</Text></TouchableOpacity>;
}
const lastDay=plan=>plusDays(plan.end,-1);
const monthMove=(date,step)=>{const [y,m]=date.split('-').map(Number);return new Date(Date.UTC(y,m-1+step,1)).toISOString().slice(0,10);};
const labelFor=(data,filter)=>filter==='all'?'Cały grafik':data?.people?.[filter]?.name||'Wybrany pracownik';
const rangeVisible=()=>(typeof document==='undefined'||!document.hidden)&&(Platform.OS==='web'?(!AppState.currentState||AppState.currentState==='active'):AppState.currentState==='active');
const safeMeasure=event=>{const {width,height}=event.nativeEvent.layout;return {width,height,pixelRatio:PixelRatio.get()};};
const dateDayName=value=>['Niedziela','Poniedziałek','Wtorek','Środa','Czwartek','Piątek','Sobota'][new Date(value+'T12:00:00Z').getUTCDay()];
const cellColor=value=>typeof value==='string'&&/^#[a-f0-9]{6}$/i.test(value)?value:'#64748b';
const contrastOn=hex=>{
 const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
 return 0.2126*rgb[0]+0.7152*rgb[1]+0.0722*rgb[2]>0.179?'#000000':'#ffffff';
};
const dayColumn={width:'24%',minWidth:0,padding:5};
const shiftColumn={flex:1,minWidth:0,padding:5};
const kamagTileColor=line=>line.label.startsWith('KAMAG · fakt')?'#1e3a8a':'#5b21b6';
const hasSelectedKamag=model=>model.personal&&model.pages.some(page=>page.days.some(day=>day.kamagCells&&(day.kamagCells.slots.some(list=>list.length)||day.kamagCells.outside.length)));
const hasAllKamag=model=>!model.personal&&model.pages.some(page=>page.days.some(day=>day.allKamagMarks&&(day.allKamagMarks.slots.some(list=>list.length)||day.allKamagMarks.outside.length)));
function KamagTile({line,date,shift,index}){
 return <View testID={'range-table-kamag-'+date+'-'+shift+'-'+index} style={{flex:1,minWidth:0,padding:5,backgroundColor:kamagTileColor(line),borderTopWidth:1,borderColor:'#ddd6fe'}}>
  <Text style={{color:'#ffffff',fontSize:12,fontWeight:'900'}}>{line.label}</Text>
  <Text style={{color:'#ffffff',fontSize:13,fontWeight:'900'}}>{line.time}</Text>
  <Text style={{color:'#ffffff',fontSize:10,fontWeight:'600'}}>{line.intervalText}</Text>
  {!!line.planText&&<Text style={{color:'#ffffff',fontSize:10,fontWeight:'600'}}>{line.planText}</Text>}
 </View>;
}
const allKamagChipStyle={alignSelf:'stretch',minWidth:0,flexShrink:1,fontSize:11,fontWeight:'700',textAlign:'center',borderRadius:5,padding:3,marginTop:4,backgroundColor:'#fef3c7',color:'#78350f'};
function WeekTable({page,model,register,measure,selection,showKamag,status}){
 const c=SCHEDULE_PRINT_PRESETS[model.preset];
 const headerText={color:c.headerText,fontSize:12,fontWeight:'800'};
 return <View testID={'range-week-table-'+page.week+'-'+page.start} collapsable={false} ref={register} onLayout={measure} style={{padding:6,backgroundColor:c.background,borderColor:c.line,borderWidth:1,borderRadius:8,marginBottom:8}}>
  <View style={{backgroundColor:c.header,padding:8,borderRadius:5}}>
   <Text style={{color:c.headerText,fontSize:13,fontWeight:'800'}}>GRAFIK PRACY · {model.personLabel}</Text>
   <Text style={{color:c.headerText,fontSize:17,fontWeight:'900'}}>{page.start} – {page.end}</Text>
   <Text style={{color:c.headerText,fontSize:11}}>{page.hours?'System '+page.hours+' h · ':''}Tydzień {page.weekNumber}{page.totalPages?' · strona '+page.pageNumber+' z '+page.totalPages:''}</Text>
   {!!status&&<Text accessibilityRole="alert" style={{color:c.headerText,fontSize:11,fontWeight:'700'}}>{status}</Text>}
  </View>
  <View testID="range-table-header" style={{flexDirection:'row',marginTop:6,backgroundColor:c.header,borderWidth:1,borderColor:c.line}}>
   <Text style={[dayColumn,headerText]}>Dzień</Text>
   <Text style={[shiftColumn,headerText,{borderLeftWidth:1,borderColor:c.line}]}>I ZMIANA</Text>
   <Text style={[shiftColumn,headerText,{borderLeftWidth:1,borderColor:c.line}]}>II ZMIANA</Text>
  </View>
  {page.days.map(day=><View key={day.date}>
   <View testID={'range-table-date-'+day.date} style={{flexDirection:'row',borderWidth:1,borderTopWidth:0,borderColor:c.line}}>
    <View style={[dayColumn,{backgroundColor:c.surface,justifyContent:'center'}]}>
     <Text style={{color:c.text,fontSize:11,fontWeight:'800'}}>{day.dayName}</Text>
     <Text style={{color:c.muted,fontSize:10,fontWeight:'700'}}>{day.date}</Text>
    </View>
    {day.shifts.map(slot=>{
     const occupied=slot.status==='occupied',background=occupied?cellColor(slot.accent):c.surface,ink=occupied?contrastOn(background):c.muted;
     const kamag=model.personal?day.kamagCells?.slots[slot.shift-1]||[]:[];
     const ordinaryKamag=!model.personal?day.allKamagMarks?.slots[slot.shift-1]||[]:[];
     const normal=<><Text style={{color:ink,fontSize:12,fontWeight:'800'}}>{slot.status==='filtered'?'—':slot.name}</Text>
      {!!slot.warehouse&&<Text style={{color:ink,fontSize:11}}>{slot.warehouse}</Text>}
      {!!slot.time&&<Text style={{color:ink,fontSize:11,fontWeight:'700'}}>{slot.time}</Text>}</>;
     return <View key={slot.shift} testID={'range-table-slot-'+day.date+'-'+slot.shift} style={[shiftColumn,{backgroundColor:background,borderLeftWidth:1,borderColor:c.line,justifyContent:'center'},kamag.length?{padding:0,justifyContent:'flex-start'}:ordinaryKamag.length?{justifyContent:'flex-start'}:null]}>
      {kamag.length?<>{occupied&&<View style={{padding:5,backgroundColor:background}}>{normal}</View>}{kamag.map((line,i)=><KamagTile key={i} line={line} date={day.date} shift={slot.shift} index={i}/>)}</>:normal}
      {ordinaryKamag.map((line,i)=><Text key={i} testID={'range-table-all-kamag-'+day.date+'-'+slot.shift+'-'+i} style={allKamagChipStyle} accessibilityLabel={line.label+' '+line.time}>{line.label+'\n'+line.time+(line.planText?'\n'+line.planText:'')}</Text>)}
     </View>;
    })}
   </View>
   {!model.personal&&day.allKamagMarks?.outside.map((line,i)=><Text key={'ordinary-outside-'+i} testID={'range-table-all-kamag-outside-'+day.date+'-'+i} style={[allKamagChipStyle,{marginTop:0,borderRadius:0}]}>{allKamagOutsideText(line)+' · '+line.label+' · '+line.time+(line.planText?' · '+line.planText:'')}</Text>)}
   {day.layers.filter(line=>!((model.personal||day.allKamagMarks||day.kamagUnconfirmed)&&selection.kamag&&line.kind==='kamag')).map((line,i)=><View key={i} testID={'range-table-layer-'+day.date+'-'+i} style={{backgroundColor:line.kind==='kamag'?'#fef3c7':'#dbeafe',padding:4,borderColor:c.line,borderWidth:1,borderTopWidth:0}}>
    <Text style={{color:line.kind==='kamag'?'#78350f':'#1e3a8a',fontSize:11,fontWeight:'700'}}>{line.label} · {line.time}{line.continued?' · kontynuacja':''}</Text>
   </View>)}
   {model.personal&&day.kamagCells?.outside.map((line,i)=><View key={'outside-'+i} testID={'range-table-kamag-outside-'+day.date+'-'+i} style={{backgroundColor:'#ede9fe',padding:5,borderColor:c.line,borderWidth:1,borderTopWidth:0}}>
    <Text style={{color:'#4c1d95',fontSize:11,fontWeight:'800'}}>{'Dawny wpis KAMAG · bez przypisania do I/II'} · {line.label} · {line.time}{line.continued?' · kontynuacja':''}</Text>
    <Text style={{color:'#4c1d95',fontSize:10}}>{line.intervalText}</Text>
    {!!line.planText&&<Text style={{color:'#4c1d95',fontSize:10}}>{line.planText}</Text>}
   </View>)}
   {day.kamagUnconfirmed&&<Text accessibilityRole="alert" style={{color:c.muted,fontSize:11,padding:4}}>Niepotwierdzone rozmieszczenie KAMAG</Text>}
  </View>)}
  <Text style={{color:c.muted,fontSize:10,marginTop:5}}>+1 = następny dzień{model.personal?' · — = inny pracownik':''} · {model.personLabel}</Text>
  <Text style={{color:c.muted,fontSize:10}}>{showKamag?(selection.kamag?'KAMAG: włączona · ':'KAMAG: wyłączona · '):''}{selection.availability?'Niedostępność: włączona':'Niedostępność: wyłączona'}</Text>
 </View>;
}
// The partial preview keeps requested dates, but never invents empty shifts
// or extends a known layer into an unconfirmed week.
function partialTablePage(week,index,filter,selection,seenKamag=new Map(),mode){
 const days=week.dates.map(date=>{
  const day=week.status==='confirmed'&&Array.isArray(week.days)?week.days.find(d=>d.date===date):null;
  const unknown=shift=>({shift,status:'unknown',name:'Niepotwierdzona',warehouse:null,time:null,accent:null});
  const shifts=[1,2].map(shift=>{
   const slot=Array.isArray(day?.shifts)?day.shifts.find(s=>s.shift===shift):null;
   if(!slot||!Object.prototype.hasOwnProperty.call(slot,'person')||slot.person!==null&&typeof slot.person!=='string')return unknown(shift);
   if(slot.person===null)return {shift,status:'free',name:'Wolna',warehouse:null,time:null,accent:null};
   if(filter!=='all'&&filter!==slot.person)return {shift,status:'filtered',name:'Poza wybraną osobą',warehouse:null,time:null,accent:null};
   return {shift,status:'occupied',name:slot.name,warehouse:slot.warehouse,time:slot.startTime+'–'+slot.endTime+(slot.endTime<slot.startTime?' +1':''),accent:slot.color};
  });
  const layers=(Array.isArray(day?.layers)?day.layers:[]).filter(line=>selection?.[line.kind]===true&&(filter==='all'||filter===line.ownerKey));
  let kamagCells=null,allKamagMarks=null,kamagUnconfirmed=false;
  if(day&&filter!=='all'&&selection?.kamag){
   const nextSeen=new Map([...seenKamag].map(([key,rows])=>[key,[...rows]]));
   try{kamagCells=selectedKamagCells(day,date,filter,selection,nextSeen);seenKamag.clear();for(const [key,rows] of nextSeen)seenKamag.set(key,rows);}
   catch{kamagUnconfirmed=true;seenKamag.clear();}
  }else if(day&&filter==='all'&&selection?.kamag){
   const nextSeen=new Map([...seenKamag].map(([key,rows])=>[key,[...rows]]));
   try{allKamagMarks=allKamagRangeMarks(day,selection,nextSeen);seenKamag.clear();for(const [key,rows] of nextSeen)seenKamag.set(key,rows);}
   catch{kamagUnconfirmed=true;seenKamag.clear();}
  }else if(!day)seenKamag.clear();
  return {date,dayName:dateDayName(date),shifts,layers,kamagCells,allKamagMarks,kamagUnconfirmed};
 });
 return {week:week.week,start:week.dates[0],end:week.dates.at(-1),weekNumber:index+1,hours:week.status==='confirmed'?week.hours:null,days};
}
function Page({page,model,register,measure,selection,showKamag}){
 if(model.mode==='two'||model.mode==='month'||hasSelectedKamag(model)||hasAllKamag(model))return <WeekTable page={page} model={model} register={register} measure={measure} selection={selection} showKamag={showKamag}/>;
 if(model.personal)return <View collapsable={false} ref={register} onLayout={measure} style={{padding:6,backgroundColor:'#ffffff',borderColor:'#cbd5e1',borderWidth:1}}>
  <View style={{borderBottomWidth:2,borderColor:'#334155',paddingBottom:5}}>
   <Text style={{color:'#172033',fontSize:18,fontWeight:'900'}}>{model.personLabel}</Text>
   <Text style={{color:'#334155',fontSize:12,fontWeight:'700'}}>{page.start} – {page.end} · {page.pageNumber}/{page.totalPages}</Text>
  </View>
  {page.days.map(day=><View key={day.date} style={{flexDirection:'row',borderBottomWidth:1,borderColor:'#cbd5e1',paddingVertical:3}}>
   <View style={{width:56}}><Text style={{color:'#334155',fontSize:11,fontWeight:'800'}}>{day.dayName.slice(0,3)} · {day.date.slice(8)}.{day.date.slice(5,7)}</Text></View>
   <View style={{flex:1,minWidth:0,gap:2}}>
    {day.shifts.filter(slot=>slot.status==='occupied').map(slot=><View key={slot.shift} style={{borderLeftWidth:3,borderColor:'#2563eb',paddingLeft:4}}>
     <Text style={{color:'#174c85',fontSize:17,fontWeight:'900'}}>{slot.time}</Text>
     {!!slot.warehouse&&<Text style={{color:'#334155',fontSize:11}}>{slot.warehouse}</Text>}
    </View>)}
    {!day.shifts.some(slot=>slot.status==='occupied')&&<Text style={{color:'#64748b',fontSize:10}}>Brak własnej zmiany w grafiku</Text>}
    {day.layers.map((line,i)=><View key={i} style={line.kind==='kamag'?{borderWidth:2,borderColor:'#92400e',backgroundColor:'#fff3d6',padding:3}:{borderLeftWidth:2,borderColor:'#64748b',paddingLeft:3}}>
     <Text style={{color:line.kind==='kamag'?'#78350f':'#334155',fontSize:line.kind==='kamag'?14:11,fontWeight:'800'}}>{line.label}{line.continued?' · kontynuacja':''}</Text>
     <Text style={{color:'#172033',fontSize:line.kind==='kamag'?12:10,fontWeight:'700'}}>{line.intervalText||line.time}</Text>
    </View>)}
   </View>
  </View>)}
  <Text style={{color:'#475569',fontSize:10,marginTop:4}}>+1 = następny dzień · {showKamag?(selection.kamag?'KAMAG: wł. · ':'KAMAG: wył. · '):''}{selection.availability?'Niedostępność: wł.':'Niedostępność: wył.'}</Text>
 </View>;
 const c=SCHEDULE_PRINT_PRESETS[model.preset],modern=model.preset==='print-modern',planner=model.preset==='print-planner';
 const compact=planner?4:6;
 return <View collapsable={false} ref={register} onLayout={measure} style={{padding:planner?8:12,backgroundColor:c.background,borderColor:c.line,borderWidth:1,borderRadius:modern?12:0,marginBottom:8}}>
  <View style={{backgroundColor:c.header,padding:planner?8:12,borderRadius:modern?10:0}}>
   <Text style={{color:c.headerText,fontSize:13,fontWeight:'800'}}>GRAFIK PRACY · {model.personLabel}</Text>
   <Text style={{color:c.headerText,fontSize:planner?16:19,fontWeight:'900'}}>{page.start} – {page.end}</Text>
   <Text style={{color:c.headerText,fontSize:12}}>System {page.hours} h · tydzień {page.weekNumber} · strona {page.pageNumber} z {page.totalPages}</Text>
   <Text style={{color:c.headerText,fontSize:11}}>Tydzień {page.weekStart} – {page.weekEnd} · zakres {model.start} – {model.end}</Text>
  </View>
  <View style={[S.row,{marginTop:8}]}>{['I zmiana','II zmiana'].map(label=><View key={label} style={{flex:1,minWidth:0,padding:6,backgroundColor:c.surface}}><Text style={{color:c.text,fontWeight:'800',fontSize:12}}>{label}</Text></View>)}</View>
  {page.days.map(day=><View key={day.date} style={{paddingVertical:compact,borderBottomWidth:1,borderColor:c.line}}>
   <Text style={{color:c.text,fontWeight:'800',fontSize:13,marginBottom:4}}>{day.dayName} · {day.date}</Text>
   <View style={{flexDirection:'row',gap:6}}>{day.shifts.map(slot=><View key={slot.shift} style={{flex:1,minWidth:0,padding:compact,backgroundColor:c.surface,borderRadius:modern?6:0,borderWidth:modern?0:1,borderColor:c.line,borderLeftWidth:slot.accent?4:1,borderLeftColor:slot.accent||c.line}}>
    <Text style={{color:slot.status==='occupied'?c.text:c.muted,fontSize:planner?12:14,fontWeight:'800'}}>{slot.name}</Text>
    {!!slot.time&&<Text style={{color:c.text,fontSize:12,fontWeight:'700'}}>{slot.time}</Text>}
    {!!slot.warehouse&&<Text style={{color:c.muted,fontSize:11}}>{slot.warehouse}</Text>}
   </View>)}</View>
   {day.layers.map((line,i)=><Text key={i} style={{color:c.text,backgroundColor:c.surface,fontSize:11,padding:4,marginTop:3}}>{line.label} · {line.time}{line.continued?' · kontynuacja':''}</Text>)}
  </View>)}
  <Text style={{color:c.muted,fontSize:11,marginTop:7}}>+1 = następny dzień · {model.personLabel}</Text>
  <Text style={{color:c.muted,fontSize:11}}>{showKamag?(selection.kamag?'KAMAG: włączona · ':'KAMAG: wyłączona · '):''}{selection.availability?'Niedostępność: włączona':'Niedostępność: wyłączona'}</Text>
 </View>;
}

export default function ScheduleRangePanel({mode,onMode,initialAnchor,scope,session,authorizeParent,defaultPeople,saveFile,forgetFolder,initialPerson=null,shareFile,printPdf,ownerReadBack=false}){
 const [anchor,setAnchor]=useState(initialAnchor),[preset,setPreset]=useState('print-modern');
 const [filter,setFilter]=useState(scope.role==='employee'?scope.personKey:mode==='week'&&typeof initialPerson==='string'&&initialPerson&&initialPerson!=='all'?initialPerson:'all');
 const [layerState,setLayerState]=useState(null),[state,setState]=useState(null);
 const [notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[measurements,setMeasurements]=useState(null),[partition,setPartition]=useState(null);
 const generation=useRef(0),preferenceGeneration=useRef(0),viewGeneration=useRef(0),mounted=useRef(false),foreground=useRef(true),exporting=useRef(false),layerBusy=useRef(false),pickerRef=useRef(null);
 const authRef=useRef(null),viewRef=useRef(null),measurementRef=useRef(null),sheetRef=useRef(null),pageRefs=useRef({});
 authRef.current={session,scopeKey:JSON.stringify(scope),authorizeParent};
 const scopeKey=authRef.current.scopeKey;
 const parentCurrent=()=>authRef.current.session===session&&authRef.current.scopeKey===scopeKey&&authRef.current.authorizeParent()===true;
 const plan=useMemo(()=>planScheduleRange(mode,anchor),[mode,anchor]);
 const layers=layerState?.session===session&&layerState?.scopeKey===scopeKey&&!layerState.pending&&!layerState.error?layerState.value:null;
 const dataKey=layers?JSON.stringify([scopeKey,plan,layers]):null;
 const dataState=state?.session===session&&state?.key===dataKey?state:null;
 const data=dataState?.data??null;
 const model=useMemo(()=>{if((Platform.OS==='web'&&mode==='week'&&!data?.layerSelection?.kamag)||!data?.ready||filter!=='all'&&!data.people?.[filter])return null;try{return buildScheduleExportPresentation(data,{preset,person:filter,personLabel:labelFor(data,filter)});}catch{return null;}},[data,preset,filter,mode]);
 const baseKey=model?JSON.stringify([dataKey,preset,filter,viewGeneration.current]):null;
 const initialPages=useMemo(()=>model?initialScheduleExportPages(model):[],[model]);
 const pagePlan=partition?.key===baseKey&&model?partition.pages:initialPages;
 const renderKey=baseKey?JSON.stringify([baseKey,pagePlan.map(page=>page.chunkId)]):null;
 const measurement=measurements?.key===renderKey?measurements:null;
 measurementRef.current=measurement;
 viewRef.current={session,dataKey,renderKey,data,model,filter,preset,scopeKey};
 const invalidate=()=>{generation.current++;viewGeneration.current++;setState(null);setMeasurements(null);setNotice('');};
 const selectMode=next=>{invalidate();onMode(next);};
 const layerKeys={kamag:'kamag-overlay-v1:'+scope.uid,availability:'availability-overlay-v1:'+scope.uid};
 const readLayers=async()=>{
  const readId=++preferenceGeneration.current;setLayerState(null);invalidate();
  try{
   const [kp,ap]=await Promise.all([scope.role==='admin'?readScheduleLayerPreference(layerKeys.kamag):Promise.resolve({value:null,error:false}),readScheduleLayerPreference(layerKeys.availability)]);
   const k=kp.value,a=ap.value;
   if(!mounted.current||!parentCurrent()||preferenceGeneration.current!==readId)return;
   if(![null,'0','1'].includes(k)||![null,'0','1'].includes(a))throw new Error('LAYER_PREFERENCE');
   setLayerState({session,scopeKey,warning:kp.error||ap.error,value:{kamag:scope.role==='admin'&&k==='1',availability:a===null||a==='1'}});
  }catch{if(mounted.current&&parentCurrent()&&preferenceGeneration.current===readId)setLayerState({session,scopeKey,error:true});}
 };
 useEffect(()=>{mounted.current=true;foreground.current=rangeVisible();readLayers();return()=>{mounted.current=false;preferenceGeneration.current++;generation.current++;viewGeneration.current++;pickerRef.current?.resume?.(false);pickerRef.current=null;};},[session,scopeKey]);
 const setLayer=async kind=>{
  if(!layers||!parentCurrent()||exporting.current||layerBusy.current)return;
  layerBusy.current=true;invalidate();const id=++preferenceGeneration.current,next={...layers,[kind]:!layers[kind]};
  setLayerState({session,scopeKey,value:next,pending:true});
  try{await writeScheduleLayerPreference(layerKeys[kind],next[kind]?'1':'0');
   if(mounted.current&&parentCurrent()&&preferenceGeneration.current===id)setLayerState({session,scopeKey,value:next});
  }catch{if(mounted.current&&parentCurrent()&&preferenceGeneration.current===id)setLayerState({session,scopeKey,error:true});}
  finally{layerBusy.current=false;}
 };
 const read=async isCurrent=>readScheduleRange({plan,scope,layers,defaultPeople,readToken:()=>AsyncStorage.getItem(API_TOKEN_KEY),request:api,isCurrent});
 const load=async()=>{
  if(!layers||!parentCurrent()||!foreground.current||!rangeVisible())return;
  const id=++generation.current;viewGeneration.current++;setMeasurements(null);setNotice('');
  const current=()=>mounted.current&&foreground.current&&rangeVisible()&&parentCurrent()&&generation.current===id&&viewRef.current.dataKey===dataKey;
  setState({session,key:dataKey,loading:true});
  try{const next=await read(current);if(current())setState({session,key:dataKey,data:next,confirmedAt:Date.now()});}
  catch{if(current())setState({session,key:dataKey,error:true});}
 };
 useEffect(()=>{
  if(!dataKey)return;
  load();
  const visibility=()=>{
   const next=rangeVisible();
   if(next===foreground.current)return;
   foreground.current=next;
   // Android's SAF document picker is an expected external Activity only
   // while this export explicitly owns it. Never authorize while backgrounded.
   const picker=pickerRef.current;
   if(picker&&exporting.current){if(foreground.current)picker.resume?.(true);return;}
   if(!foreground.current){invalidate();}else load();
  };
  const sub=AppState.addEventListener('change',visibility);
  if(typeof document!=='undefined')document.addEventListener('visibilitychange',visibility);
  return()=>{generation.current++;viewGeneration.current++;sub?.remove?.();if(typeof document!=='undefined')document.removeEventListener('visibilitychange',visibility);};
 },[session,dataKey]);
 const changeFilter=next=>{if(exporting.current)return;viewGeneration.current++;setMeasurements(null);setNotice('');setFilter(next);};
 const changePreset=next=>{if(exporting.current)return;viewGeneration.current++;setMeasurements(null);setNotice('');setPreset(next);};
 const navigate=step=>{if(exporting.current)return;invalidate();setAnchor(old=>mode==='month'?monthMove(old,step):plusDays(old,(mode==='week'?7:14)*step));};
 const updateMeasurement=(key,page,event)=>{
  if(viewRef.current?.renderKey!==key)return;
  const value=safeMeasure(event);
  setMeasurements(prev=>({...(prev?.key===key?prev:{key,pages:{}}),...(page==='all'?{all:value}:{pages:{...(prev?.key===key?prev.pages:{}),[page]:value}})}));
 };
 const measuredAll=!!measurement?.all&&pagePlan.length>0&&pagePlan.every(page=>measurement.pages[page.chunkId]);
 const oversized=Platform.OS==='android'&&measuredAll&&!planScheduleJpgCapture(measurement.all).ok?
   pagePlan.filter(page=>page.days.length>1&&planScheduleJpgCapture(measurement.pages[page.chunkId]).reason==='PAGE_REQUIRED').map(page=>page.chunkId):[];
 useEffect(()=>{
  if(!model||!oversized.length||exporting.current)return;
  // Measurements correspond to this exact render key; new chunks must be
  // measured from scratch before any actual capture.
  const next=splitScheduleExportPages(model,pagePlan,oversized);
  if(next!==pagePlan){setPartition({key:baseKey,pages:next});setMeasurements(null);}
 },[baseKey,renderKey,measurement,model,pagePlan]);
 const capturePages=()=>{
  if(!model||!measuredAll||!sheetRef.current)return null;
  const full=planScheduleJpgCapture(measurement.all);
  if(full.ok)return [{ref:sheetRef.current,...full}];
  const pages=pagePlan.map(p=>({ref:pageRefs.current[p.chunkId],...planScheduleJpgCapture(measurement.pages[p.chunkId])}));
  return pages.every(p=>p.ref&&p.ok)?pages:null;
 };
 const pages=capturePages(),saveEnabled=Platform.OS==='android'&&!!pages&&!busy&&!!model&&parentCurrent();
 const personalWeekly=mode==='week'&&model?.personal===true;
 const pdfEnabled=Platform.OS==='android'&&personalWeekly&&!busy&&parentCurrent();
 const runExport=async(kind='jpg',destination='device')=>{
  if(exporting.current||(kind==='pdf'?!pdfEnabled:!saveEnabled)||(kind==='pdf'||destination==='share')&&!personalWeekly||
    kind==='pdf'&&typeof printPdf!=='function'||destination==='share'&&(typeof shareFile!=='function'||kind==='jpg'&&pages?.length!==1))return;
  const pdf=kind==='pdf',sharing=destination==='share',mime=pdf?'application/pdf':'image/jpeg',label=pdf?'PDF':'JPG';
  exporting.current=true;setBusy(true);setNotice('');
  const captured=viewRef.current,geometry=JSON.stringify(measurementRef.current),epoch=viewGeneration.current;
  const current=()=>mounted.current&&foreground.current&&(Platform.OS!=='android'||AppState.currentState==='active')&&parentCurrent()&&viewGeneration.current===epoch&&viewRef.current.session===session&&
    viewRef.current.data===captured.data&&(pdf?viewRef.current.model===captured.model:
      viewRef.current.renderKey===captured.renderKey&&JSON.stringify(measurementRef.current)===geometry);
  const beforePicker=()=>{
   if(!current()||pickerRef.current)return false;
   pickerRef.current={resume:null};setNotice('Wybierz folder zapisu '+label+'. Po powrocie grafik zostanie ponownie sprawdzony.');return true;
  };
  const afterPicker=async()=>{
   const operation=pickerRef.current;
   if(!operation)return false;
   if(AppState.currentState==='active')foreground.current=true;
   else{
    const returned=await new Promise(resolve=>{
     let timer;
     operation.resume=value=>{clearTimeout(timer);operation.resume=null;resolve(value);};
     timer=setTimeout(()=>operation.resume?.(false),10000);
     if(AppState.currentState==='active'){foreground.current=true;operation.resume?.(true);}
    });
    if(!returned){if(pickerRef.current===operation)pickerRef.current=null;return false;}
   }
   if(pickerRef.current!==operation)return false;
   pickerRef.current=null;
   // The caller must now re-read every week/roster/enabled layer before
   // creating a file; returning foreground alone grants nothing.
   return current();
  };
  try{
   const result=await captureVerifiedScheduleRange({snapshot:data,pages:pdf?[model]:pages,viewCurrent:current,fresh:()=>read(current),
    capture:page=>pdf?printPdf(renderSchedulePrintHtml(page)):captureRef(page.ref,{format:'jpg',quality:0.95,result:'tmpfile',width:page.width,height:page.height}),
    save:async(uri,fileName,guard)=>{
     if(sharing)return await shareFile(uri,mime,'Udostępnij osobisty grafik '+label,guard.authorize,guard.authorizeFresh)===true;
     return saveFile(uri,mime,pdf?fileName.replace(/\.jpg$/,'.pdf'):fileName,{silent:true,...guard,pickerLifecycle:{beforePicker,afterPicker}});
    },
    name:'Grafik_'+plan.start+'_'+lastDay(plan)+'_'+Date.now()});
   if(!mounted.current||!parentCurrent())return;
   if(sharing)setNotice(result.status==='saved'?'Otwarto udostępnianie '+label+'.':result.saved>0?'Nie ukończono udostępniania wszystkich stron.':'Nie potwierdzono udostępniania '+label+'. Odśwież grafik i spróbuj ponownie.');
   else setNotice(result.status==='saved'?'Zapisano '+result.saved+' z '+result.total+' plików '+label+'.':result.saved>0?'Zapisano tylko '+result.saved+' z '+result.total+' plików. Nie ukończono eksportu.':'Nie potwierdzono zapisu kompletnego '+label+'. Odśwież grafik i spróbuj ponownie.');
  }finally{pickerRef.current?.resume?.(false);pickerRef.current=null;exporting.current=false;if(mounted.current)setBusy(false);}
 };
 const partialSeenKamag=new Map();
 return <ScrollView removeClippedSubviews={false} style={S.root} contentContainerStyle={S.content}>
  <Text style={S.title}>GRAFIK GŁÓWNY · PODGLĄD</Text>
  <ScheduleRangeSelector mode={mode} onMode={selectMode}/>
  {ownerReadBack&&scope.role==='employee'&&<Chip label="Grafik właściciela i KAMAG · wróć do tygodnia" disabled={busy} onPress={()=>selectMode('weekly')}/>}
  <View style={S.row}><Chip label="‹ Poprzedni" onPress={()=>navigate(-1)} disabled={busy}/><Chip label="Następny ›" onPress={()=>navigate(1)} disabled={busy}/></View>
  <Text style={S.title}>{plan.start} – {lastDay(plan)}</Text>
  <Text style={S.muted}>Podgląd tylko do odczytu. Edycja zmian pozostaje w widoku tygodniowym.</Text>
  {layers?<View style={S.row}>{scope.role==='admin'&&<Chip label={'KAMAG '+(layers.kamag?'WŁ.':'WYŁ.')} selected={layers.kamag} disabled={busy} onPress={()=>setLayer('kamag')}/>}<Chip label={'Niedostępność '+(layers.availability?'WŁ.':'WYŁ.')} selected={layers.availability} disabled={busy} onPress={()=>setLayer('availability')}/></View>:<><Text accessibilityLiveRegion="polite" style={S.muted}>{layerState?.error?'Nie potwierdzono ustawień warstw.':'Wczytywanie ustawień warstw…'}</Text>{layerState?.error&&<Chip label="Ponów ustawienia warstw" onPress={readLayers}/>}</>}
  {layerState?.warning&&<Text accessibilityRole="alert" style={S.error}>Nie udało się potwierdzić zapisu ustawienia. Niepotwierdzona warstwa pozostaje wyłączona.</Text>}
  <Text style={S.muted}>Ukrycie warstwy nie wyłącza blokady kolizji. Widok przedstawia ostatni ukończony odczyt serwera.</Text>
  <View style={S.row}><Chip label="Odśwież zakres" onPress={load} disabled={!layers||busy||dataState?.loading}/></View>
  {scope.role==='admin'&&data?.people&&<><Text style={S.muted}>Pokaż pracownika</Text><View style={S.row}><Chip label="Wszyscy" selected={filter==='all'} disabled={busy} onPress={()=>changeFilter('all')}/>{Object.entries(data.people).map(([key,p])=><Chip key={key} label={p.name+(p.archived?' (archiwalny)':'')} selected={filter===key} disabled={busy} onPress={()=>changeFilter(key)}/>)}</View></>}
  {Platform.OS!=='web'&&<><Text style={S.muted}>Szablon JPG</Text><View style={S.row}>{Object.entries(SCHEDULE_PRINT_PRESETS).map(([key,p])=><Chip key={key} label={p.label} selected={preset===key} disabled={busy} onPress={()=>changePreset(key)}/>)}</View></>}
  {!!dataState?.confirmedAt&&<Text style={S.muted}>Stan odczytu: {new Date(dataState.confirmedAt).toLocaleString('pl-PL')} · odśwież, aby sprawdzić zmiany.</Text>}
  {dataState?.error?<Text accessibilityRole="alert" style={S.error}>Nie można potwierdzić grafiku wybranego zakresu. Ponów odczyt.</Text>:!data?<Text accessibilityLiveRegion="polite" style={S.muted}>Ładowanie zakresu…</Text>:null}
  {data&&!model&&mode==='week'&&!layers?.kamag&&<View>{Platform.OS==='web'&&data.ready?<Text style={S.title}>Podgląd grafiku</Text>:<Text accessibilityRole="alert" style={S.error}>Nie można potwierdzić pełnego zakresu lub widocznych oznaczeń. {Platform.OS==='web'?'Sprawdź status tygodni poniżej.':'JPG zablokowany.'}</Text>}{data.weeks.map(week=><View key={week.week} style={S.partial}><Text style={S.title}>{week.dates[0]} – {week.dates.at(-1)}</Text><Text style={S.muted}>{week.status==='confirmed'?(week.layerReady&&week.rosterReady?'Potwierdzono tydzień':'Brak pełnego potwierdzenia oznaczeń lub pracowników'):'Niepotwierdzone dane – nie oznaczamy dni jako wolne'}</Text>{week.days.map(day=><View key={day.date} style={S.partialDay}><Text style={S.muted}>{Platform.OS==='web'?['Niedziela','Poniedziałek','Wtorek','Środa','Czwartek','Piątek','Sobota'][new Date(day.date+'T12:00:00Z').getUTCDay()]+' · ':''}{day.date}</Text>{day.shifts.map(slot=><Text key={slot.shift} style={S.chipText}>{slot.shift}. {slot.person===null?'Wolna':filter==='all'||filter===slot.person?slot.name+(Platform.OS==='web'&&slot.warehouse?' · '+slot.warehouse:'')+' · '+slot.startTime+'–'+slot.endTime+(slot.endTime<slot.startTime?' +1':''):'Poza wybraną osobą'}</Text>)}{day.layers.filter(line=>filter==='all'||filter===line.ownerKey).map((line,i)=><Text key={i} style={S.muted}>{line.label} · {line.time}{line.continued?' · kontynuacja':''}</Text>)}</View>)}</View>)}</View>}
  {data&&!model&&(mode!=='week'||layers?.kamag)&&<View>
   <Text accessibilityRole="alert" style={S.error}>Nie można potwierdzić pełnego zakresu lub widocznych oznaczeń. {Platform.OS==='web'?'Sprawdź status tygodni poniżej.':'JPG zablokowany.'}</Text>
   {data.weeks.map((week,i)=>{
    const confirmed=week.status==='confirmed'&&week.layerReady===true&&week.rosterReady===true;
    if(!confirmed)partialSeenKamag.clear();
    const page=partialTablePage(week,i,filter,layers,confirmed?partialSeenKamag:new Map(),mode);
    return <WeekTable key={week.week} page={page} model={{preset,personal:filter!=='all',personLabel:labelFor(data,filter)}} selection={layers} showKamag={scope.role==='admin'} status={week.status==='confirmed'?(week.layerReady&&week.rosterReady?'Potwierdzono tydzień':'Brak pełnego potwierdzenia oznaczeń lub pracowników'):'Niepotwierdzone dane – nie oznaczamy dni jako wolne'}/>;})}
  </View>}
  {Platform.OS==='web'&&model&&mode!=='week'&&<Text style={S.title}>Podgląd grafiku</Text>}
  {model&&<View key={renderKey} collapsable={false} ref={sheetRef} onLayout={event=>updateMeasurement(renderKey,'all',event)} style={{backgroundColor:model.personal&&model.mode==='week'?'#ffffff':SCHEDULE_PRINT_PRESETS[preset].background}}>
   {pagePlan.map(page=><Page key={page.chunkId} page={page} model={model} selection={layers} showKamag={scope.role==='admin'} register={node=>{pageRefs.current[page.chunkId]=node;}} measure={event=>updateMeasurement(renderKey,page.chunkId,event)}/>)}
  </View>}
  {Platform.OS==='web'?null:Platform.OS!=='android'?<Text style={S.muted}>Zapis JPG zakresu jest dostępny na Androidzie.</Text>:<><Chip label={busy?'Zapisywanie…':pages?.length>1?'Zapisz '+pages.length+' ponumerowanych plików JPG':'Zapisz JPG zakresu'} disabled={!saveEnabled} onPress={()=>runExport()}/>{personalWeekly&&typeof shareFile==='function'&&<Chip label="Udostępnij osobisty JPG" disabled={!saveEnabled||pages?.length!==1} onPress={()=>runExport('jpg','share')}/>}
  {personalWeekly&&pages?.length>1&&typeof shareFile==='function'&&<Text style={S.muted}>Arkusz ma kilka stron. Zapisz komplet JPG i udostępnij z folderu albo wybierz osobisty PDF.</Text>}
  {personalWeekly&&typeof printPdf==='function'&&<><Chip label="Zapisz osobisty PDF" disabled={!pdfEnabled} onPress={()=>runExport('pdf')}/>{typeof shareFile==='function'&&<Chip label="Udostępnij osobisty PDF" disabled={!pdfEnabled} onPress={()=>runExport('pdf','share')}/>}</>}{typeof forgetFolder==='function'&&<Chip label="Zmień folder zapisu" disabled={busy} onPress={async()=>{if(exporting.current||!parentCurrent())return;await forgetFolder(parentCurrent);if(mounted.current&&parentCurrent())setNotice('Przy następnym zapisie wybierz folder.');}}/>}{model&&!pages&&<Text style={S.muted}>{oversized.length?'Dopasowywanie arkusza do kompletnych stron według pomiarów…':measuredAll?'Co najmniej jeden dzień przekracza bezpieczny rozmiar bitmapy. Nie przycinamy arkusza; '+(personalWeekly?'zapis JPG':'zapis')+' zablokowany.':'Oczekiwanie na bezpieczny pomiar arkusza. Zbyt duży arkusz nie zostanie przycięty.'}</Text>}</>}
  {!!notice&&<Text accessibilityLiveRegion="polite" style={S.muted}>{notice}</Text>}
 </ScrollView>;
}
const S=StyleSheet.create({root:{flex:1},content:{padding:12,paddingBottom:130,gap:9},row:{flexDirection:'row',flexWrap:'wrap',gap:6},chip:{minHeight:44,justifyContent:'center',paddingHorizontal:12,paddingVertical:8,backgroundColor:'#303745',borderRadius:9,maxWidth:'100%'},chipText:{color:'#fff',fontWeight:'800',fontSize:13},selected:{backgroundColor:'#3478f6'},disabled:{opacity:0.45},title:{color:'#f8fafc',fontWeight:'900',fontSize:17},muted:{color:'#cbd5e1',fontSize:12},error:{color:'#ffadad',fontWeight:'700',fontSize:13},partial:{padding:10,borderWidth:1,borderColor:'#64748b',marginTop:8,borderRadius:8},partialDay:{paddingVertical:6,borderBottomWidth:1,borderColor:'#374254'}});
