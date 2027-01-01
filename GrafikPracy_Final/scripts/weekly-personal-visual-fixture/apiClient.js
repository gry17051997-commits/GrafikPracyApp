import {plusDays,localIso} from './kamagViewModel.mjs';
export const API_TOKEN_KEY='fixture-only-token-key';
export const fixtureScope={uid:'fixture-owner',role:'admin',personKey:'P'};
export const fixtureToken='fixture-only';
export const fixturePeople={P:{name:'Żaneta Testowa-Długa',color:'#245c8d'},M:{name:'Maksymilian Testowy-Wieloczłonowy',color:'#7a4c99'},L:{name:'Łukasz Testowy',color:'#287966'}};
export const fixtureTimes={s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'};
export const fixtureDays=week=>Array.from({length:7},(_,i)=>({dayIndex:i,shifts:[1,2].map(n=>({id:'shift_'+plusDays(week,i)+'_'+n,shift:n,person:i===3?'M':(i===1?n===2:n===1)?'P':'M',warehouse:i===3?'FOREIGN DEPOT':(i===1?n===2:n===1)?'OWN DEPOT':'FOREIGN DEPOT'}))}));
const weekDoc=week=>{const shifts={};for(const d of fixtureDays(week))for(const s of d.shifts)shifts[s.id]={shift:s.shift,person:s.person,warehouse:s.warehouse};return {exists:true,id:week,revision:'7',data:{weekId:week,config:{hours:10,times:fixtureTimes},shifts}}};
export const fixtureKamag=[{id:'00000000-0000-4000-8000-000000000001',startsAt:localIso('2027-01-04','18:00'),endsAt:localIso('2027-01-05','06:00'),revision:1,shiftGrosz:0,overtimeHourGrosz:0,overtimeMinutes:0,actualStartsAt:localIso('2027-01-04','18:15'),actualEndsAt:localIso('2027-01-05','05:45'),cancelledAt:null,corrections:[]},{id:'00000000-0000-4000-8000-000000000002',startsAt:localIso('2027-01-07','06:00'),endsAt:localIso('2027-01-07','18:00'),revision:1,shiftGrosz:0,overtimeHourGrosz:0,overtimeMinutes:0,actualStartsAt:null,actualEndsAt:null,cancelledAt:null,corrections:[]}];
// No remote endpoints. Reject unexpected reads and any writes.
export async function api(path,options){
 if(options?.method!=='GET'||options.expectedToken!==fixtureToken||options.authorize?.()!==true)throw Error('fixture unauthorized');
 if(path==='/me')return {user:{...fixtureScope,disabled:false}};
 if(path==='/store/settings/main')return{exists:true,id:'main',revision:'4',data:{customPeople:{},personColors:{}}};
 if(/^\/store\/schedules\/\d{4}-\d{2}-\d{2}$/.test(path))return weekDoc(path.split('/').at(-1));
 if(path==='/kamag')return {personKey:'P',rates:null,shifts:fixtureKamag,mainShifts:null};
 if(path.startsWith('/kamag/unavailability?weekId='))return {unavailable:[]};
 throw Error('unexpected fixture request');
}
export async function openAvailabilitySession(){throw Error('unused fixture boundary');}
export async function openKamagSession(){throw Error('unused fixture boundary');}
