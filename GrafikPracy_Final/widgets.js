import React from 'react';
import {FlexWidget, TextWidget} from 'react-native-android-widget';

const box = {
  backgroundColor:'#171b23', borderRadius:18, padding:14,
  width:'match_parent', height:'match_parent', flexDirection:'column', justifyContent:'space-between'
};
const label = {fontSize:11,color:'#9aa4b5',fontWeight:'bold'};
const title = {fontSize:18,color:'#ffffff',fontWeight:'bold'};
const value = {fontSize:15,color:'#dce6ff',fontWeight:'bold'};
const accent = {fontSize:21,color:'#6fa0ff',fontWeight:'bold'};

function Card({heading, message, primary, detail, time, duration}) {
  if (message) {
    return <FlexWidget style={box} clickAction="OPEN_APP">
      <TextWidget text={heading} style={label}/>
      <TextWidget text={message} style={title}/>
    </FlexWidget>;
  }
  return <FlexWidget style={box} clickAction="OPEN_APP">
    <TextWidget text={heading} style={label}/>
    <TextWidget text={primary} style={title} maxLines={2}/>
    <TextWidget text={detail || ''} style={value} maxLines={1}/>
    <TextWidget text={time || ''} style={value}/>
    <TextWidget text={duration || ''} style={accent}/>
  </FlexWidget>;
}

export function GrafikTerazWidget({data}) {
  return <Card heading="GRAFIK" message={data?.message}
    primary={data?.person || 'Brak zmian przez 14 dni'} detail={data?.warehouse}
    time={data?.time} duration={data?.remaining}/>;
}

export function GrafikAutoWidget({data}) {
  return <Card heading="AUTO / GPS" message={data?.message}
    primary={data?.status || 'Brak danych GPS'} detail={data?.vehicle} time={data?.updated}/>;
}

export function GrafikRaportWidget({data}) {
  return <Card heading="OSTATNI RAPORT" message={data?.message}
    primary={data?.status || 'Brak raportu'} detail={data?.detail}
    time={data?.time} duration={data?.duration}/>;
}
