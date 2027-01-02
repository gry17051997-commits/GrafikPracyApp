import {plusDays,localIso} from './kamagViewModel.mjs';
export const API_TOKEN_KEY='combined-fixture-token-key',fixtureToken='fixture-only';
export const fixtureScope=Object.freeze({uid:'fixture-admin',role:'admin',personKey:'P'});
export const employeeScope=Object.freeze({uid:'fixture-employee',role:'employee',personKey:'M'});
export const fixturePeople=Object.freeze({P:{name:'FIXTURE A',color:'#315b87'},M:{name:'FIXTURE B',color:'#5a477c'}});
let scope=fixtureScope,denied=false;
export function fixtureSetScope(value){scope=value;denied=false;}
export function fixtureDeny(){denied=true;}
const weekDoc=week=>{const shifts={};for(let i=0;i<7;i++){const day=plusDays(week,i);for(const n of [1,2])shifts['shift_'+day+'_'+n]={shift:n,person:n===1?'P':day==='2027-01-08'?'P':'M',warehouse:n===1?'MAG A':'MAG B'};}return {exists:true,id:week,revision:7,data:{weekId:week,config:{hours:12,times:{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'}},shifts}}};
const records=[['2027-01-04','D',true,false],['2027-01-08','N',true,false],['2027-01-10','N',false,false],['2027-01-11','D',false,false],['2027-01-12','D',false,true]];
export const rows=records.map(([day,kind,fact,cancelled],i)=>{const n=kind==='N',end=n?plusDays(day,1):day;return {id:'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'),startsAt:localIso(day,n?'18:00':'06:00'),endsAt:localIso(end,n?'06:00':'18:00'),actualStartsAt:fact?localIso(day,n?'18:15':'06:15'):null,actualEndsAt:fact?localIso(end,n?'05:30':'17:30'):null,revision:1,shiftGrosz:0,overtimeHourGrosz:0,overtimeMinutes:0,cancelledAt:cancelled?localIso('2027-01-01','08:00'):null,corrections:[]};});
export async function api(path,options){
 if(options?.method!=='GET'||options.expectedToken!==fixtureToken||options.authorize?.()!==true)throw Error('fixture unauthorized');
 if(path==='/me')return {user:{...scope,disabled:false}};
 if(path==='/store/settings/main')return{exists:true,id:'main',revision:4,data:{customPeople:{},personColors:{}}};
 if(/^\/store\/schedules\/\d{4}-\d{2}-\d{2}$/.test(path))return weekDoc(path.split('/').at(-1));
 if(path==='/kamag'){if(scope.role!=='admin'||denied)throw Object.assign(Error('fixture denied'),{status:403});return {personKey:'P',rates:null,shifts:rows,mainShifts:[]};}
 if(path.startsWith('/kamag/unavailability?weekId=')){if(scope.role!=='admin')throw Error('fixture unauthorized');return {unavailable:[]};}
 if(path.startsWith('/availability?'))return {unavailable:[]};
 throw Error('unexpected fixture request: '+path);
}
export function openAvailabilitySession(){throw Error('not used by isolated fixture');}
export function openKamagSession(){throw Error('not used by isolated fixture');}
const points=[{latitude:51,longitude:17,observedAt:'2027-01-04T08:00:00Z',accuracy:5},{latitude:51.008,longitude:17.015,observedAt:'2027-01-04T08:15:00Z',accuracy:5},{latitude:51.019,longitude:17.02,observedAt:'2027-01-04T08:30:00Z',accuracy:5}];
const stops=[{latitude:51.008,longitude:17.015,accuracy:5,startedAt:'2027-01-04T08:05:00Z',endedAt:'2027-01-04T08:15:00Z',durationSeconds:600}];
const trip={id:'fixture-route',vehicleId:'fixture-car',driverKey:'P',driverColor:'#f97316',startedAt:points[0].observedAt,endedAt:points[2].observedAt,distanceKm:2.4,points,stops};
export async function apiGetGpsTrips(id){if(id!=='fixture-car')throw Error('fixture vehicle');return [trip];}
export async function apiGetGpsTrip(id,t){if(id!=='fixture-car'||t!==trip.id)throw Error('fixture route');return {vehicleId:id,trip,matched:false,matchedSegments:[]};}
export async function apiPatchGpsPoint(){throw Error('fixture read only');}
