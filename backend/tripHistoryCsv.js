// Pure formatter. No authentication, queries, snapshot acquisition, file
// system access or export side effects. Trust only a server-built manifest and
// server-confirmed pages. Never pass client assertions as authorization/proof.
const MAX_ROWS=20000,MAX_PAGES=200,MAX_TEXT=512;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const tripId=/^trip-[1-9][0-9]{0,18}$/;
const maxBigInt=9223372036854775807n;
const FULL='whole_vehicle_history',VISIBLE='visible_subset';
const FULL_LABEL='Pełna historia przechowywana pojazdu (potwierdzona)';
const VISIBLE_LABEL='Widoczny fragment (nie pełna historia)';
const columns=[
  'Zakres eksportu','Migawka UTC','Pojazd','Rozpoczęcie UTC','Zakończenie UTC','Kierowca',
  'Magazyn początkowy','Magazyn końcowy','Status','Czas obserwacji [s]',
  'Rozpoznana jazda [s]','Zweryfikowany postój [s]','Długie przerwy próbkowania [s]',
  'Czas niesklasyfikowany [s]','Rozpoznany dystans [km]'
];
const fail=error=>({ok:false,error});
const safeInt=n=>Number.isSafeInteger(n)&&n>=0;
const bounded=(value,max)=>typeof value==='string'&&value.length>0&&value.length<=max;
const iso=value=>{
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))return false;
  const time=Date.parse(value);return Number.isFinite(time)&&new Date(time).toISOString()===value;
};
const validText=value=>value==null||typeof value==='string'&&value.length<=MAX_TEXT&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
// Excel and similar spreadsheets interpret formulas even in quoted CSV cells.
// Prefix an apostrophe before formula-like text, including leading whitespace
// and invisible Unicode formatting characters. All approved text still gets
// quoted; semicolons, literal quotes and embedded CR/LF cannot add CSV cells.
function neutralText(value){
  if(value==null)return '';
  return /^[\t\r\n]/u.test(value)||/^[\s\u200b-\u200f\u202a-\u202e\u2060-\u206f]*[=+\-@]/u.test(value)?"'"+value:value;
}
const quote=value=>'"'+String(value).replace(/"/g,'""')+'"';
const record=values=>values.map(quote).join(';')+'\r\n';
const decimal=value=>value.toFixed(3).replace(/\.?0+$/,'').replace('.',',');

function readTiming(row){
  const e=row.timingEvidence;
  const blank=Array(6).fill('');
  if(!e||e.version!==1)return blank;
  const {wallMs,recognizedDrivingMs,verifiedStationaryMs,longSampleGapMs,unclassifiedMs,recognizedDrivingDistanceMeters}=e;
  if(![wallMs,recognizedDrivingMs,verifiedStationaryMs,longSampleGapMs,unclassifiedMs].every(safeInt)||
    wallMs!==Date.parse(row.endedAt)-Date.parse(row.startedAt)||
    recognizedDrivingMs+verifiedStationaryMs+longSampleGapMs+unclassifiedMs!==wallMs||
    typeof recognizedDrivingDistanceMeters!=='number'||!Number.isFinite(recognizedDrivingDistanceMeters)||
    recognizedDrivingDistanceMeters<0||
    (recognizedDrivingMs===0&&recognizedDrivingDistanceMeters!==0)||
    recognizedDrivingDistanceMeters>recognizedDrivingMs*200/3600+0.001)return blank;
  return [wallMs/1000,recognizedDrivingMs/1000,verifiedStationaryMs/1000,longSampleGapMs/1000,
    unclassifiedMs/1000,recognizedDrivingDistanceMeters/1000].map(decimal);
}
function readStatus(row,snapshotAt){
  if(row.activityStatus==='completed'&&row.completed===true)return 'Zakończona';
  if(row.activityStatus==='historical_unconfirmed'&&typeof row.completed==='boolean')return 'Koniec niepotwierdzony';
  if(row.activityStatus!=='recent_open'||row.completed!==false)return '';
  const end=Date.parse(row.endedAt),snapshot=Date.parse(snapshotAt);
  if(safeInt(row.activityAsOf)&&safeInt(row.activityExpiresAt)&&row.activityExpiresAt===end+180000&&
     row.activityAsOf>=end&&row.activityAsOf<=snapshot&&snapshot<row.activityExpiresAt)
    return 'Aktualne dane GPS · koniec niepotwierdzony';
  return 'Koniec niepotwierdzony';
}
function validRoute(row,manifest){
  return row&&row.vehicleId===manifest.vehicleId&&typeof row.id==='string'&&tripId.test(row.id)&&
    BigInt(row.id.slice(5))<=maxBigInt&&iso(row.startedAt)&&iso(row.endedAt)&&
    Date.parse(row.startedAt)<=Date.parse(row.endedAt)&&Date.parse(row.endedAt)<=Date.parse(manifest.snapshotAt)&&
    [row.driverName,row.startWarehouse,row.endWarehouse].every(validText);
}
function compareRoute(a,b){
  const time=Date.parse(b.startedAt)-Date.parse(a.startedAt)||Date.parse(b.endedAt)-Date.parse(a.endedAt);
  if(time)return time;
  const x=BigInt(a.id.slice(5)),y=BigInt(b.id.slice(5));return x<y?1:x>y?-1:0;
}

// Whole means all routes retained by the authorized selected-vehicle query,
// not merely the 30-day or 400-day capped read window. This checks structural
// consistency of evidence, not the truth of a server's completeness assertion.
export function formatRouteHistoryCsv(input){
  const m=input?.manifest,pages=input?.pages;
  if(!m||m.serverAuthorized!==true||![FULL,VISIBLE].includes(m.scope)||
    !uuid.test(typeof m.vehicleId==='string'?m.vehicleId:'')||
    !bounded(m.vehicleRegistration,80)||!validText(m.vehicleRegistration)||
    !bounded(m.snapshotId,256)||!iso(m.snapshotAt)||typeof m.complete!=='boolean'||typeof m.truncated!=='boolean'||
    !safeInt(m.expectedRows)||!safeInt(m.expectedPages)||m.expectedPages<1)return fail('EXPORT_MANIFEST_INVALID');
  if(m.expectedRows>MAX_ROWS||m.expectedPages>MAX_PAGES)return fail('EXPORT_LIMIT_EXCEEDED');
  const whole=m.scope===FULL;
  if(whole&&(m.coverage!=='all_retained'||!m.complete||m.truncated))return fail('EXPORT_COMPLETENESS_UNVERIFIED');
  if(!whole&&(m.coverage!=='visible_selection'||m.complete))return fail('EXPORT_SCOPE_MISMATCH');
  if(!Array.isArray(pages)||pages.length!==m.expectedPages)return fail('EXPORT_PAGE_MISMATCH');
  const rows=[],ids=new Set(),cursors=new Set();let next=null;
  for(let i=0;i<pages.length;i++){
    const p=pages[i],last=i===pages.length-1;
    if(!p||p.confirmed!==true||p.vehicleId!==m.vehicleId||p.snapshotId!==m.snapshotId||
      p.sequence!==i+1||p.cursor!==next||typeof p.truncated!=='boolean'||typeof p.hasMore!=='boolean'||
      !Array.isArray(p.rows)||(!last&&p.rows.length===0))return fail('EXPORT_PAGE_MISMATCH');
    if(p.truncated&&(!m.truncated||whole))return fail('EXPORT_COMPLETENESS_UNVERIFIED');
    if((!last&&!p.hasMore)||(whole&&last&&p.hasMore)||
      (p.hasMore&&!bounded(p.nextCursor,2048))||(!p.hasMore&&p.nextCursor!==null)||
      (p.hasMore&&cursors.has(p.nextCursor)))return fail('EXPORT_PAGE_MISMATCH');
    if(p.hasMore)cursors.add(p.nextCursor);
    next=p.nextCursor;
    if(rows.length+p.rows.length>MAX_ROWS||rows.length+p.rows.length>m.expectedRows)return fail('EXPORT_ROW_COUNT_MISMATCH');
    for(const row of p.rows){
      if(!validRoute(row,m))return fail('EXPORT_ROUTE_INVALID');
      if(ids.has(row.id))return fail('EXPORT_DUPLICATE_ROUTE');
      ids.add(row.id);rows.push(row);
    }
  }
  if(rows.length!==m.expectedRows)return fail('EXPORT_ROW_COUNT_MISMATCH');
  rows.sort(compareRoute);
  const scopeLabel=whole?FULL_LABEL:VISIBLE_LABEL;
  const csv='\uFEFF'+record(columns)+rows.map(row=>record([
    scopeLabel,m.snapshotAt,neutralText(m.vehicleRegistration),row.startedAt,row.endedAt,
    neutralText(row.driverName),neutralText(row.startWarehouse),neutralText(row.endWarehouse),readStatus(row,m.snapshotAt),
    ...readTiming(row)
  ])).join('');
  return {ok:true,scope:m.scope,complete:whole,rowCount:rows.length,csv,
    mimeType:'text/csv;charset=utf-8',fileName:'historia-tras-'+(whole?'pelna':'widoczna')+'-'+m.snapshotAt.replace(/[:.]/g,'-')+'.csv'};
}
