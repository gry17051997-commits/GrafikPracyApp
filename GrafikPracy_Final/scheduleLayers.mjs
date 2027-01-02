import {localIso,plusDays,validateKamag,warsawFields,kamagPlanKind} from './kamagViewModel.mjs';
import {validateAvailability} from './kamagCalendar.mjs';

export function windows(rows,owner){
  if(!Array.isArray(rows))throw new Error('INVALID_LAYER');
  return rows.filter(r=>r?.cancelledAt==null).map(r=>{
    const person=owner??r.personKey;
    const start=Date.parse(r.startsAt),end=Date.parse(r.endsAt);
    const zoned=value=>typeof value==='string'&&/T.*(Z|[+-]\d\d:\d\d)$/.test(value);
    if(typeof person!=='string'||!person.trim()||!zoned(r.startsAt)||!zoned(r.endsAt)||!(start<end))throw new Error('INVALID_LAYER');
    return {start,end,person};
  }).sort((a,b)=>a.start-b.start);
}

export async function readLayer(kind,{uid,admin,personKey,week},openAdmin,openEmployee){
  if(!uid)throw new Error('NO_PROFILE');
  if(!admin){
    if(kind!=='availability'||!personKey)throw new Error('NO_ACCESS');
    const session=await openEmployee(uid,personKey);
    const range={from:week,to:plusDays(week,7)};
    return windows(validateAvailability(await session.read(range),personKey,range),personKey);
  }
  const session=await openAdmin(uid);
  if(kind==='kamag'){
    const {shifts,personKey:ownerKey}=validateKamag(await session.read());
    const plans=[],facts=[];
    for(const shift of shifts){
      if(shift.cancelledAt!=null)continue;
      const plan=windows([shift],'KAMAG')[0],planKind=kamagPlanKind(shift.startsAt,shift.endsAt);
      const meta={ownerKey,planKind,plannedStart:plan.start,plannedEnd:plan.end};
      plans.push({...plan,...meta,effective:!shift.actualStartsAt});
      if(shift.actualStartsAt){
        const fact=windows([{startsAt:shift.actualStartsAt,endsAt:shift.actualEndsAt}],'KAMAG · fakt')[0];
        facts.push({...fact,...meta,effective:true});
      }
    }
    // Preserve legacy plan/fact ordering and exact intervals used by the
    // unfiltered projection; selected view alone consumes the new metadata.
    return [...plans.sort((a,b)=>a.start-b.start),...facts.sort((a,b)=>a.start-b.start)];
  }
  // Admin windows are clipped by the API at Monday midnight.
  const [previous,current,next]=await Promise.all([plusDays(week,-7),week,plusDays(week,7)].map(async key=>{
    const rows=windows((await session.unavailability(key)).unavailable);
    const start=Date.parse(localIso(key,'00:00')),end=Date.parse(localIso(plusDays(key,7),'00:00'));
    if(rows.some(r=>r.start<start||r.end>end))throw new Error('WRONG_WEEK');
    return rows;
  }));
  // Rejoin neutral occupancy only across week boundaries, never invent a shift.
  const joined=previous.map(row=>({...row}));
  for(const row of [...current,...next]){
    const prior=joined.find(r=>r.person===row.person&&r.end===row.start&&
      [week,plusDays(week,7)].some(key=>row.start===Date.parse(localIso(key,'00:00'))));
    if(prior)prior.end=row.end;
    else joined.push({...row});
  }
  return joined;
}

// Half-open intersections. Keep time outside both shifts on its calendar day.
export function project(week,days,times,rows,{withBounds=false}={}){
  const marks={};
  if(!rows.length)return marks;
  const slots=[];
  const midnight=date=>Date.parse(localIso(date,'00:00'));
  const weekStart=midnight(week), mondayEnd=midnight(plusDays(week,1));
  const carryRows=rows.filter(row=>row.start<weekStart&&row.end>weekStart);
  const ordinaryRows=rows.map(row=>carryRows.includes(row)?{...row,start:mondayEnd,...(withBounds?{sourceStart:row.start}:{})}:row);
  const dayLabel=date=>date.slice(8,10)+'.'+date.slice(5,7);
  function mark(key,date,start,end,source=ordinaryRows){
    for(const row of source){
      const a=Math.max(start,row.start),b=Math.min(end,row.end);
      if(a>=b)continue;
      const from=warsawFields(a),to=warsawFields(b);
      const time=from.time+'–'+to.time+(to.date!==date?' +1':'');
      const badge={person:row.person,time};
      if(withBounds)Object.assign(badge,{start:a,end:b,sourceStart:row.sourceStart??row.start,sourceEnd:row.end});
      if(Object.prototype.hasOwnProperty.call(row,'ownerKey'))badge.ownerKey=row.ownerKey;
      if(key==='0:carry')badge.continuation=dayLabel(warsawFields(row.start).date)+'/'+dayLabel(week);
      (marks[key]??=[]).push(badge);
    }
  }
  if(carryRows.length)mark('0:carry',week,weekStart,mondayEnd,carryRows);
  days.forEach((day,i)=>{
    const date=plusDays(week,i);
    day.shifts.forEach((shift,j)=>{
      const a=shift.startTime||times['s'+(j+1)],b=shift.endTime||times['e'+(j+1)];
      if(!a||!b||a===b)throw new Error('INVALID_SLOT');
      const start=Date.parse(localIso(date,a)),end=Date.parse(localIso(b<a?plusDays(date,1):date,b));
      slots.push({start,end});
      mark(i+':'+j,date,start,end);
    });
  });
  slots.sort((a,b)=>a.start-b.start);
  days.forEach((_,i)=>{
    const date=plusDays(week,i),end=midnight(plusDays(date,1));
    let cursor=midnight(date);
    for(const slot of slots){
      if(slot.start>=end)break;
      if(slot.start>cursor)mark(i+':gap',date,cursor,slot.start);
      cursor=Math.max(cursor,slot.end);
    }
    if(cursor<end)mark(i+':gap',date,cursor,end);
  });
  return marks;
}

// Selected-person range view uses the very same half-open slot geometry,
// with exact UTC intersections retained. The ordinary/admin snapshot shape
// remains unchanged. Missing visible portions must be proven in the hidden
// preceding day's slot of a partial month, even for a same-day source start.
export function projectKamagCells(week,days,times,rows,dates){
  if(!Array.isArray(days)||days.length!==7||days.some(d=>d?.shifts?.length!==2)||!Array.isArray(rows)||
     !Array.isArray(dates)||!dates.length||dates.length>7)throw Error('INVALID_LAYER_PROJECTION');
  const all=Array.from({length:7},(_,i)=>plusDays(week,i)),first=all.indexOf(dates[0]);
  if(first<0||dates.some((date,i)=>date!==all[first+i]))throw Error('INVALID_LAYER_PROJECTION');
  if(rows.some(r=>!r||!['KAMAG','KAMAG · fakt'].includes(r.person)||typeof r.ownerKey!=='string'||!r.ownerKey||
      !Number.isSafeInteger(r.start)||!Number.isSafeInteger(r.end)||r.start>=r.end))throw Error('INVALID_LAYER_PROJECTION');
  const marks=project(week,days,times,rows,{withBounds:true});
  const midnight=date=>Date.parse(localIso(date,'00:00')),firstStart=midnight(dates[0]),lastEnd=midnight(plusDays(dates.at(-1),1));
  const result=Object.fromEntries(dates.map(date=>[date,{slots:[[],[]],outside:[]}]));
  const taken=new Map(),keyOf=(owner,label,start,end)=>JSON.stringify([owner,label,start,end]);
  const iso=value=>new Date(value).toISOString();
  function add(date,destination,mark,reason){
    const {ownerKey,person:label,start,end,sourceStart,sourceEnd}=mark;
    const key=keyOf(ownerKey,label,sourceStart,sourceEnd),list=taken.get(key)||[];
    if(list.some(x=>x.start<end&&start<x.end))throw Error('INVALID_LAYER_PROJECTION');
    list.push({start,end});taken.set(key,list);
    const from=warsawFields(start),to=warsawFields(end);
    const item={ownerKey,label,startsAt:iso(start),endsAt:iso(end),sourceStartsAt:iso(sourceStart),sourceEndsAt:iso(sourceEnd),
      time:from.time+'–'+to.time+(to.date!==date?' +1':''),continued:sourceStart<midnight(date),...(reason?{reason}:{})};
    destination.push(item);
  }
  for(const date of dates){
    const i=all.indexOf(date),day=result[date];
    for(const slot of [0,1])for(const mark of marks[i+':'+slot]||[])add(date,day.slots[slot],mark);
    for(const kind of ['carry','gap'])for(const mark of marks[i+':'+kind]||[])add(date,day.outside,mark,kind);
  }
  for(const row of rows){
    const from=Math.max(firstStart,row.start),to=Math.min(lastEnd,row.end);
    if(from>=to)continue;
    const key=keyOf(row.ownerKey,row.person,row.start,row.end),segments=(taken.get(key)||[]).slice().sort((a,b)=>a.start-b.start);
    let cursor=from;
    const missing=[];
    for(const segment of segments){
      if(segment.end<=cursor||segment.start>=to)continue;
      if(segment.start>cursor)missing.push({start:cursor,end:Math.min(to,segment.start)});
      cursor=Math.max(cursor,segment.end);
    }
    if(cursor<to)missing.push({start:cursor,end:to});
    for(const piece of missing){
      if(first===0||piece.start<firstStart||piece.end>midnight(plusDays(dates[0],1)))throw Error('INVALID_LAYER_PROJECTION');
      // A partial month can hide the actual prior date's shift column even
      // when the KAMAG itself starts within the first visible civil day.
      // Require exact coverage by that hidden column, never infer from
      // source start date or from a missing mark.
      const hidden=[0,1].flatMap(slot=>marks[(first-1)+':'+slot]||[])
        .filter(mark=>keyOf(mark.ownerKey,mark.person,mark.sourceStart,mark.sourceEnd)===key&&mark.start<piece.end&&piece.start<mark.end)
        .map(mark=>({start:Math.max(piece.start,mark.start),end:Math.min(piece.end,mark.end)})).sort((a,b)=>a.start-b.start);
      let proven=piece.start;
      for(const segment of hidden){if(segment.start!==proven)throw Error('INVALID_LAYER_PROJECTION');proven=segment.end;}
      if(proven!==piece.end)throw Error('INVALID_LAYER_PROJECTION');
      add(dates[0],result[dates[0]].outside,{...row,sourceStart:row.start,sourceEnd:row.end,...piece},'carry');
    }
  }
  for(const day of Object.values(result))for(const list of [...day.slots,day.outside])list.sort((a,b)=>a.startsAt.localeCompare(b.startsAt)||a.label.localeCompare(b.label));
  return result;
}

// Selected-person tiles are source records, not main-shift intersections.
// The verified planned kind chooses I/II; confirmed actual takes precedence
// and belongs solely to its Warsaw start date. Legacy intervals stay neutral.
export function projectEffectiveKamagTiles(week,rows,dates=Array.from({length:7},(_,i)=>plusDays(week,i))){
  if(!Array.isArray(rows)||!Array.isArray(dates)||!dates.length||dates.length>7)throw Error('INVALID_LAYER_PROJECTION');
  const all=Array.from({length:7},(_,i)=>plusDays(week,i)),first=all.indexOf(dates[0]);
  if(first<0||dates.some((date,i)=>date!==all[first+i]))throw Error('INVALID_LAYER_PROJECTION');
  const result=Object.fromEntries(dates.map(date=>[date,{slots:[[],[]],outside:[]}]));
  const iso=value=>new Date(value).toISOString(),seen=new Set();
  for(const row of rows){
    if(!row||!['KAMAG','KAMAG · fakt'].includes(row.person)||typeof row.ownerKey!=='string'||!row.ownerKey||
      typeof row.effective!=='boolean'||![row.start,row.end,row.plannedStart,row.plannedEnd].every(Number.isSafeInteger)||
      row.start>=row.end||row.plannedStart>=row.plannedEnd||
      row.planKind!==kamagPlanKind(iso(row.plannedStart),iso(row.plannedEnd))||
      (row.person==='KAMAG'&&(row.start!==row.plannedStart||row.end!==row.plannedEnd))||
      (row.person==='KAMAG · fakt'&&!row.effective))throw Error('INVALID_LAYER_PROJECTION');
    if(!row.effective)continue;
    const from=warsawFields(row.start),to=warsawFields(row.end),date=from.date;
    const key=JSON.stringify([row.ownerKey,row.plannedStart,row.plannedEnd]);
    if(seen.has(key))throw Error('INVALID_LAYER_PROJECTION');seen.add(key);
    if(!Object.hasOwn(result,date))continue;
    const item={ownerKey:row.ownerKey,label:row.person,planKind:row.planKind,startsAt:iso(row.start),endsAt:iso(row.end),
      sourceStartsAt:iso(row.start),sourceEndsAt:iso(row.end),planStartsAt:iso(row.plannedStart),planEndsAt:iso(row.plannedEnd),
      time:from.time+'–'+to.time+(to.date!==date?' +'+((Date.parse(to.date+'T00:00:00Z')-Date.parse(date+'T00:00:00Z'))/86400000):''),continued:false};
    if(row.planKind==='day')result[date].slots[0].push(item);
    else if(row.planKind==='night')result[date].slots[1].push(item);
    else result[date].outside.push({...item,reason:'legacy'});
  }
  for(const day of Object.values(result))for(const list of [...day.slots,day.outside])list.sort((a,b)=>a.startsAt.localeCompare(b.startsAt)||a.label.localeCompare(b.label));
  return result;
}

// Presentation only: keep the strict projection exception. A confirmed
// private plan is still readable as its original interval without placing
// it into an ambiguous main schedule cell or changing collision/pay logic.
const dstReasons=new Set(['NONEXISTENT_LOCAL_TIME','AMBIGUOUS_LOCAL_TIME']);
export function confirmedOwnKamagIntervals(scope,rows){
 if(!scope?.admin||!scope.uid||!Array.isArray(rows))return [];
 try{
  const start=Date.parse(localIso(scope.week,'00:00')),end=Date.parse(localIso(plusDays(scope.week,7),'00:00'));
  return rows.filter(r=>r?.person==='KAMAG'&&typeof r.ownerKey==='string'&&!!r.ownerKey.trim()&&(!scope.personKey||scope.personKey===r.ownerKey)&&
   Number.isSafeInteger(r.start)&&Number.isSafeInteger(r.end)&&r.start%60000===0&&r.end%60000===0&&r.start<r.end&&r.start<end&&r.end>start)
   .map(r=>{
    const elapsedMinutes=(r.end-r.start)/60000;if(!Number.isSafeInteger(elapsedMinutes)||elapsedMinutes<=0||elapsedMinutes>1440)return null;
    const startsAt=new Date(r.start).toISOString(),endsAt=new Date(r.end).toISOString();
    const from=warsawFields(startsAt),to=warsawFields(endsAt),kind=kamagPlanKind(startsAt,endsAt);
    return {startDate:from.date,startTime:from.time,endDate:to.date,endTime:to.time,kind:kind==='day'?'D':kind==='night'?'N':null,nominalWallMinutes:kind?720:null,elapsedMinutes};
   }).filter(Boolean);
 }catch{return [];}
}
export function layerPresentation(kind,scope,days,times,rows){
 try{return {marks:project(scope.week,days,times,rows),reason:null,intervals:[]};}
 catch(error){
  const reason=dstReasons.has(error?.message)?error.message:'INVALID_LAYER_PROJECTION';
  return {marks:null,reason,intervals:dstReasons.has(reason)&&kind==='kamag'?confirmedOwnKamagIntervals(scope,rows):[]};
 }
}
export function layerProjectionMessage(reason){
 if(!dstReasons.has(reason))return 'Nie udało się potwierdzić danych';
 const description=reason==='NONEXISTENT_LOCAL_TIME'?'godzina w głównym grafiku nie istnieje':'godzina w głównym grafiku występuje dwa razy i jest dwuznaczna';
 return 'Zmiana czasu (Europe/Warsaw): '+description+'. Nie rozmieszczono oznaczeń w komórkach. Eksport z tą włączoną warstwą jest zablokowany. Wyłączenie warstwy pomija ją w eksporcie; nie wyłącza blokady kolizji.';
}

// Scope and schedule geometry are part of the export contract; a view from a
// previous identity/week or an unfinished refresh must never be exported.
export const layerScopeKey=scope=>JSON.stringify([scope.uid??null,!!scope.admin,scope.personKey??null,scope.week]);
export const layerGeometryKey=(days,times)=>JSON.stringify([days.map(day=>day.shifts.map(s=>[s.startTime??null,s.endTime??null])),times.s1,times.e1,times.s2,times.e2]);
export function makeLayerSnapshot(scope,days,times,layers){
  const kinds=scope.admin?['kamag','availability']:['availability'];
  const selected=kinds.map(kind=>layers.find(layer=>layer.kind===kind));
  const ready=selected.every(layer=>layer&&(layer.enabled===false||layer.enabled===true&&layer.ready===true&&
    (layer.kind!=='kamag'||!Object.prototype.hasOwnProperty.call(layer,'selectedKamag')||!!layer.selectedKamag)));
  const projected=selected.filter(layer=>layer?.enabled===true&&layer.ready===true).map(layer=>({kind:layer.kind,marks:Object.fromEntries(Object.entries(layer.marks||{}).map(([key,rows])=>[key,rows.filter(row=>scope.admin||row.person===scope.personKey).map(row=>({person:row.person,time:row.time,...(layer.kind==='kamag'?{ownerKey:row.ownerKey??null}:{}),...(row.continuation?{continuation:row.continuation}:{})}))])),...(layer.kind==='kamag'&&Object.prototype.hasOwnProperty.call(layer,'selectedKamag')?{selectedKamag:layer.selectedKamag}:{})}));
  return {scope:layerScopeKey(scope),geometry:layerGeometryKey(days,times),ready,projected};
}
export function layerExportReady(snapshot,scope,days,times){
  return !!snapshot&&snapshot.ready===true&&snapshot.scope===layerScopeKey(scope)&&snapshot.geometry===layerGeometryKey(days,times);
}
export function layerBadges(snapshot,day,slot,people,personFilter='all'){
  if(!snapshot)return [];
  return snapshot.projected.flatMap(layer=>{
    if(layer.kind==='kamag'&&Object.prototype.hasOwnProperty.call(layer,'selectedKamag')){
      const date=Object.keys(layer.selectedKamag||{})[day],selected=layer.selectedKamag?.[date];
      const rows=slot==='gap'?selected?.outside:slot===0||slot===1?selected?.slots?.[slot]:[];
      return (rows||[]).filter(row=>personFilter==='all'||row.ownerKey===personFilter).map(row=>{
        const suffix=row.planKind==='day'?' D':row.planKind==='night'?' N':'';
        const fact=row.label==='KAMAG · fakt',a=warsawFields(row.planStartsAt),b=warsawFields(row.planEndsAt);
        return {kind:'kamag',label:row.label+suffix,time:row.time,...(row.reason==='legacy'?{legacy:true}:{}),
          ...(fact&&(row.startsAt!==row.planStartsAt||row.endsAt!==row.planEndsAt)?{planText:'Plan: '+a.date+' '+a.time+' – '+b.date+' '+b.time}:{})};
      });
    }
    return (layer.marks[day+':'+slot]||[]).filter(row=>personFilter==='all'||(layer.kind==='kamag'?row.ownerKey:row.person)===personFilter).map(row=>({
      kind:layer.kind,label:layer.kind==='kamag'?row.person:'N · '+(people[row.person]?.name||'Niedostępność'),time:row.time,
      ...(row.continuation?{continuation:row.continuation}:{})
    }));
  });
}
export function layerBadgeText(badge){
 return (badge.continuation?'Kontynuacja '+(badge.kind==='kamag'?'zmiany ':'niedostępności ')+badge.continuation+' · ':'')+badge.label+' · '+badge.time+(badge.time.endsWith(' +1')?' (+1 = następny dzień)':badge.time.endsWith(' +2')?' (+2 = dwa dni po rozpoczęciu)':'')+(badge.planText?' · '+badge.planText:'');
}
