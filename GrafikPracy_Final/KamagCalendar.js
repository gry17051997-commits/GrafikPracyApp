import React from 'react';
import {Platform,Text,TextInput,TouchableOpacity,View,StyleSheet} from 'react-native';
import {monthDays,markDays} from './kamagCalendar.mjs';
import {movePeriod,periodBounds,plusDays} from './kamagViewModel.mjs';

export function CalendarButton({title,onPress,disabled=false,selected=false}){
 return <TouchableOpacity accessibilityRole="button" accessibilityLabel={title} accessibilityState={{disabled,selected}} aria-pressed={Platform.OS==='web'?selected:undefined} disabled={disabled} onPress={onPress} style={[S.button,selected&&S.selected,disabled&&S.disabled]}><Text style={S.text}>{title}</Text></TouchableOpacity>;
}
const sourceKinds=[{kind:'main',label:'Grafik główny',color:'#83b8ff'},{kind:'kamag',label:'KAMAG',color:'#ffad4d'}];

// A day may have confirmed entries from both sources, including overnight.
// Preserve the existing active/all-cancelled convention independently per
// source; the button label reports exact active and cancelled counts.
export function calendarSourceMarkers(rows=[]){
 return sourceKinds.map(source=>{
  const entries=rows.filter(row=>row.source===source.kind);
  const active=entries.filter(row=>!row.cancelledAt).length;
  return {...source,active,cancelled:entries.length-active};
 }).filter(source=>source.active+source.cancelled>0);
}
export function calendarDayLabel(date,rows=[],distinguishSources=false){
 const base=date+(rows.length?' · wpisy: '+rows.length:'');
 return distinguishSources?base+calendarSourceMarkers(rows).map(source=>' · '+source.label+': aktywne '+source.active+', anulowane '+source.cancelled).join(''):base;
}
function TypedCalendarMarks({rows}){
 return React.createElement(View,{style:S.sourceMarkers,accessible:false,accessibilityElementsHidden:true,importantForAccessibility:'no-hide-descendants','aria-hidden':true},
  ...calendarSourceMarkers(rows).map(source=>React.createElement(View,{key:source.kind,testID:'calendar-mark-'+source.kind,style:[S.sourceDot,{borderColor:source.color,backgroundColor:source.active?source.color:'transparent'}]})));
}
export function MonthCalendar({date,onDate,rows=[],disabled=false,distinguishSources=false}){
 const days=monthDays(date),marks=markDays(rows),month=periodBounds(date,'month').start;
 return <View style={S.calendar}>
  <View style={S.row}><CalendarButton title="‹ Poprzedni miesiąc" disabled={disabled} onPress={()=>onDate(movePeriod(date,'month',-1))}/><Text accessibilityLiveRegion="polite" style={S.heading}>{new Date(month+'T12:00:00Z').toLocaleDateString('pl-PL',{month:'long',year:'numeric',timeZone:'UTC'})}</Text><CalendarButton title="Następny miesiąc ›" disabled={disabled} onPress={()=>onDate(movePeriod(date,'month',1))}/></View>
  <View style={S.week}>{['Pn','Wt','Śr','Cz','Pt','So','Nd'].map(d=><Text key={d} style={S.dayHeading}>{d}</Text>)}</View>
  {Array.from({length:days.length/7},(_,i)=><View key={i} style={S.week}>{days.slice(i*7,i*7+7).map((d,j)=>d?<TouchableOpacity key={d} accessibilityRole="button" accessibilityLabel={calendarDayLabel(d,marks[d]||[],distinguishSources)} accessibilityState={{selected:d===date,disabled}} aria-pressed={Platform.OS==='web'?d===date:undefined} disabled={disabled} onPress={()=>onDate(d)} style={[S.day,d===date&&S.selected]}><Text style={S.text}>{Number(d.slice(-2))}</Text>{!!marks[d]?.length&&(distinguishSources?<TypedCalendarMarks rows={marks[d]}/>:<Text style={S.mark}>{marks[d].some(x=>!x.cancelledAt)?'●':'○'}</Text>)}</TouchableOpacity>:<View key={'empty-'+j} style={S.day}/>)}</View>)}
  {distinguishSources&&<View style={S.sourceLegend}>{sourceKinds.map(source=><Text key={source.kind} style={S.legendText}><Text style={{color:source.color}}>● </Text>{source.label}</Text>)}</View>}
  <Text style={S.muted}>{distinguishSources?'● wpis aktywny · ○ tylko anulowane.':'● wpis aktywny · ○ anulowany.'} Dotknij dnia, aby go wybrać.</Text>
 </View>;
}
export function TimeFields({date,start,end,overnight,onDate,onStart,onEnd,onOvernight,disabled=false}){
 return <View><Text style={S.heading}>Data: {date}</Text>
 <View style={S.row}><CalendarButton title="‹ Dzień" disabled={disabled} onPress={()=>onDate(plusDays(date,-1))}/><CalendarButton title="Dzień ›" disabled={disabled} onPress={()=>onDate(plusDays(date,1))}/></View>
 <Text style={S.muted}>Godziny w strefie Europe/Warsaw (GG:MM)</Text>
 <View style={S.row}>{[['Godzina rozpoczęcia',start,onStart],['Godzina zakończenia',end,onEnd]].map(([label,value,onChangeText])=><View key={label} style={{flex:1,minWidth:100}}><Text style={S.text}>{label}</Text><TextInput accessibilityLabel={label} editable={!disabled} value={value} onChangeText={onChangeText} placeholder="GG:MM" placeholderTextColor="#8290a4" maxLength={5} style={S.input}/></View>)}</View>
 <CalendarButton title="Koniec następnego dnia" selected={overnight} disabled={disabled} onPress={()=>onOvernight(!overnight)}/>
 <Text style={S.muted}>Koniec: {overnight?plusDays(date,1):date}</Text></View>;
}
const S=StyleSheet.create({calendar:{marginVertical:6},row:{flexDirection:'row',flexWrap:'wrap',gap:6,alignItems:'center',justifyContent:'center'},week:{flexDirection:'row'},day:{flex:1,minHeight:44,alignItems:'center',justifyContent:'center',margin:1,borderRadius:6,borderWidth:1,borderColor:'#374254'},dayHeading:{flex:1,color:'#aab5c7',textAlign:'center'},text:{color:'#fff',fontSize:13,fontWeight:'700'},mark:{color:'#83c8ff',fontSize:11},sourceMarkers:{height:11,flexDirection:'row',alignItems:'center',justifyContent:'center',gap:4},sourceDot:{width:8,height:8,borderRadius:4,borderWidth:1.5},sourceLegend:{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:9,marginTop:5},legendText:{color:'#dce4ef',fontSize:12,fontWeight:'700'},heading:{color:'#fff',fontSize:15,fontWeight:'800',textAlign:'center'},muted:{color:'#aab5c7',fontSize:12,marginVertical:5},button:{flexGrow:1,backgroundColor:'#283548',borderRadius:8,borderWidth:1,borderColor:'#465a75',padding:9,minHeight:44,justifyContent:'center',alignItems:'center',marginVertical:3},selected:{backgroundColor:'#274d8c',borderColor:'#6f9af0'},disabled:{opacity:.4},input:{color:'#fff',borderColor:'#48576b',borderWidth:1,borderRadius:8,padding:10,minHeight:44,backgroundColor:'#101720'}});
