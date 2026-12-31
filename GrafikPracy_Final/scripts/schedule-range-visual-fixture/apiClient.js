import {plusDays,localIso} from './kamagViewModel.mjs';
export const API_TOKEN_KEY='fixture-only-token-key';
export const fixtureScope={uid:'fixture-owner',role:'admin',personKey:'P'};
export const fixtureToken='fixture-only';
export const fixturePeople={P:{name:'Żaneta Testowa-Długa',color:'#245c8d'},M:{name:'Maksymilian Testowy-Wieloczłonowy',color:'#7a4c99'},L:{name:'Łukasz Testowy',color:'#287966'}};
const weekDoc=week=>{const shifts={};for(let i=0;i<7;i++){const day=plusDays(week,i);for(const n of [1,2])shifts['shift_'+day+'_'+n]={shift:n,person:i===6&&n===2?null:n===1?'P':'M',warehouse:n===2?'FOREIGN DEPOT':i%2?'Magazyn długi testowy':'Magazyn A'};}return {exists:true,id:week,revision:'7',data:{weekId:week,config:{hours:12,times:{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}},shifts}}};
// Never call a remote endpoint. Fixture rejects every unexpected request.
export async function api(path,options){
 if(options?.method!=='GET'||options.expectedToken!==fixtureToken||options.authorize?.()!==true)throw Error('fixture unauthorized');
 if(path==='/me')return {user:{...fixtureScope,disabled:false}};
 if(path==='/store/settings/main')return{exists:true,id:'main',revision:'4',data:{customPeople:{},personColors:{}}};
 if(/^\/store\/schedules\/\d{4}-\d{2}-\d{2}$/.test(path))return weekDoc(path.split('/').at(-1));
 if(path==='/kamag')return {personKey:'P',rates:null,shifts:['2027-01-04','2027-01-11','2027-02-01','2028-02-01','2027-04-01','2027-05-01'].map((day,i)=>({id:'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'),startsAt:localIso(day,'18:00'),endsAt:localIso(plusDays(day,1),'06:00'),revision:1,shiftGrosz:0,overtimeHourGrosz:0,overtimeMinutes:0,actualStartsAt:localIso(day,'18:15'),actualEndsAt:localIso(plusDays(day,1),'05:45'),cancelledAt:null,corrections:[]})).flatMap((night,i)=>[night,{...night,id:'10000000-0000-4000-8000-'+String(i+1).padStart(12,'0'),startsAt:localIso(plusDays(['2027-01-04','2027-01-11','2027-02-01','2028-02-01','2027-04-01','2027-05-01'][i],1),'06:00'),endsAt:localIso(plusDays(['2027-01-04','2027-01-11','2027-02-01','2028-02-01','2027-04-01','2027-05-01'][i],1),'18:00'),actualStartsAt:null,actualEndsAt:null}]),mainShifts:null};
 if(path.startsWith('/kamag/unavailability?weekId=')){const week=path.split('=').at(-1);return {unavailable:[{personKey:'P',startsAt:localIso(week,'08:00'),endsAt:localIso(week,'09:00')},{personKey:'M',startsAt:localIso(plusDays(week,2),'14:00'),endsAt:localIso(plusDays(week,2),'15:00')}]};}
 throw Error('unexpected fixture request');
}
