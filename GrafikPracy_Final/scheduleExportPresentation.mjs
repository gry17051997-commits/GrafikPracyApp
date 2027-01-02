import {localIso,warsawFields,kamagPlanKind} from './kamagViewModel.mjs';
// Pure presentation only. Caller must independently prove current range, role,
// selected layers, revisions and export admission through capture/save/share.
// This module cannot authorize export, fetch data, change roster or infer slots.
const fail=()=>{throw new Error('SCHEDULE_EXPORT_UNAVAILABLE');};
const freeze=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){Object.freeze(o);for(const v of Object.values(o))freeze(v);}return o;};
export const SCHEDULE_PRINT_PRESETS=freeze({
 'print-clear':{label:'Czytelny druk',background:'#ffffff',surface:'#f1f5f9',text:'#172033',muted:'#475569',line:'#cbd5e1',header:'#111827',headerText:'#ffffff',accent:'#334155'},
 'print-modern':{label:'Nowoczesny',background:'#151922',surface:'#222936',text:'#f8fafc',muted:'#cbd5e1',line:'#64748b',header:'#303745',headerText:'#ffffff',accent:'#94a3b8'},
 'print-planner':{label:'Planer wielotygodniowy',background:'#ffffff',surface:'#e8eef5',text:'#172033',muted:'#475569',line:'#94a3b8',header:'#1f2937',headerText:'#ffffff',accent:'#475569'},
});
const verifiedModels=new WeakSet();
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o??{},k);
const isDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const dateAdd=(v,n)=>{const d=new Date(v+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
const monday=v=>dateAdd(v,-((new Date(v+'T00:00:00Z').getUTCDay()+6)%7));
const weekdays=['Niedziela','Poniedziałek','Wtorek','Środa','Czwartek','Piątek','Sobota'];
const dayName=v=>weekdays[new Date(v+'T00:00:00Z').getUTCDay()];
const lastOfMonth=v=>{const d=new Date(v+'T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1,1);return d.toISOString().slice(0,10);};
const bounded=(s,max=160,empty=false)=>{if(typeof s!=='string'||s.length>max||/[\u0000-\u001f\u007f-\u009f]/.test(s)||(!empty&&!s.trim()))fail();return s;};
const clock=s=>{if(typeof s!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(s))fail();return s;};
const color=s=>typeof s==='string'&&/^#[a-fA-F0-9]{6}$/.test(s)?s:'#64748b';
const exactDates=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
const instant=value=>{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))fail();
 const ms=Date.parse(value);if(!Number.isSafeInteger(ms)||new Date(ms).toISOString()!==value)fail();return ms;
};
export function selectedKamagCells(day,date,person,selection,seen=new Map()){
 if(person==='all'||!selection.kamag)return null;
 const cells=day.kamagCells;
 if(!cells||!Array.isArray(cells.slots)||cells.slots.length!==2||cells.slots.some(list=>!Array.isArray(list))||!Array.isArray(cells.outside))fail();
 const decode=(line,slot)=>{
  if(!line||typeof line.ownerKey!=='string'||!line.ownerKey||!['KAMAG','KAMAG · fakt'].includes(line.label))fail();
  bounded(line.ownerKey,128);
  if(line.ownerKey!==person)return null;
  const a=instant(line.startsAt),b=instant(line.endsAt),sourceStart=instant(line.sourceStartsAt),sourceEnd=instant(line.sourceEndsAt);
  const pa=instant(line.planStartsAt),pb=instant(line.planEndsAt);
  if(a>=b||sourceStart!==a||sourceEnd!==b||pa>=pb||line.continued!==false||line.planKind!==kamagPlanKind(line.planStartsAt,line.planEndsAt))fail();
  const effectiveFact=line.label==='KAMAG · fakt';
  if(!effectiveFact&&(a!==pa||b!==pb))fail();
  if(slot===null){if(line.planKind!==null||line.reason!=='legacy')fail();}
  else if(line.reason!==undefined||line.planKind!==(slot===0?'day':'night'))fail();
  const from=warsawFields(a),to=warsawFields(b),planFrom=warsawFields(pa),planTo=warsawFields(pb);
  if(from.date!==date)fail();
  const time=from.time+'–'+to.time+(to.date!==date?' +'+((Date.parse(to.date+'T00:00:00Z')-Date.parse(date+'T00:00:00Z'))/86400000):'');
  if(line.time!==time)fail();
  const key=JSON.stringify([pa,pb]);if(seen.has(key))fail();seen.set(key,[[a,b]]);
  const kind=line.planKind==='day'?' D':line.planKind==='night'?' N':'';
  return {label:line.label+kind,time,intervalText:from.date+' '+from.time+' – '+to.date+' '+to.time,
    continued:false,...(effectiveFact&&(a!==pa||b!==pb)?{planText:'Plan: '+planFrom.date+' '+planFrom.time+' – '+planTo.date+' '+planTo.time}:{}),
    ...(slot===null?{reason:'legacy'}:{})};
 };
 return {slots:cells.slots.map((list,i)=>list.map(line=>decode(line,i)).filter(Boolean)),outside:cells.outside.map(line=>decode(line,null)).filter(Boolean)};
}

// Confirmed all-person range chips share the exact weekly slot projection.
// The DTO contains no employee binding, raw interval IDs or rates; it is
// independent of selected-person effective source tiles.
export function allKamagRangeMarks(day,selection){
 if(!selection?.kamag)return null;
 const marks=day?.allKamagMarks;if(!marks||!Array.isArray(marks.slots)||marks.slots.length!==2||
  marks.slots.some(list=>!Array.isArray(list))||!Array.isArray(marks.outside)||
  marks.slots.flat().length+marks.outside.length>100)fail();
 function item(line,outside){
  if(!line||!['KAMAG','KAMAG · fakt'].includes(line.label)||
   typeof line.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d–([01]\d|2[0-3]):[0-5]\d(?: \+1)?$/.test(line.time))fail();
  if(outside?!['gap','carry','hidden'].includes(line.reason):line.reason!==undefined)fail();
  if(line.reason==='carry'?typeof line.continuation!=='string'||!/^\d{2}\.\d{2}\/\d{2}\.\d{2}$/.test(line.continuation):line.continuation!==undefined)fail();
  if(Object.keys(line).some(key=>!['label','time','reason','continuation'].includes(key)))fail();
  return {label:line.label,time:line.time,...(outside?{reason:line.reason}:{}),...(line.continuation?{continuation:line.continuation}:{})};
 }
 return {slots:marks.slots.map(list=>list.map(line=>item(line,false))),outside:marks.outside.map(line=>item(line,true))};
}
// A filtered layer must carry a server-verified person binding before a
// person-specific renderer can include it. The verified range DTO has ownerKey.
// Do NOT infer identity from display label; reject a missing binding.
export function buildScheduleExportPresentation(snapshot,{preset='print-clear',person='all',personLabel='Cały grafik'}={}){
 const p=snapshot?.plan, weeks=snapshot?.weeks, selection=snapshot?.layerSelection;
 if(!own(SCHEDULE_PRINT_PRESETS,preset)||snapshot?.ready!==true||!p||!Array.isArray(weeks)||!Array.isArray(p.weeks)||!selection||typeof selection.kamag!=='boolean'||typeof selection.availability!=='boolean'||!isDate(p.start)||!isDate(p.end)||!isDate(p.anchor)||!['week','two','month'].includes(p.mode)||!Number.isInteger(p.dayCount)||p.dayCount<1||p.dayCount>31||dateAdd(p.start,p.dayCount)!==p.end)fail();
 if(p.mode==='week'&&(p.dayCount!==7||p.start!==monday(p.start))||p.mode==='two'&&(p.dayCount!==14||p.start!==monday(p.start))||p.mode==='month'&&(!p.start.endsWith('-01')||p.end!==lastOfMonth(p.start)))fail();
 if(person!=='all'){bounded(person,128);bounded(personLabel,160);}else personLabel='Cały grafik';
 const expected=[];for(let i=0;i<p.dayCount;i++){const day=dateAdd(p.start,i),week=monday(day);if(expected.at(-1)?.week!==week)expected.push({week,dates:[]});expected.at(-1).dates.push(day);}
 if(expected.length!==weeks.length||expected.length!==p.weeks.length||expected.length>6)fail();
 const seenKamag=new Map();
 const pages=expected.map(({week,dates},i)=>{
  const planWeek=p.weeks[i],w=weeks[i];if(planWeek?.week!==week||!exactDates(planWeek.dates,dates)||w?.week!==week||!exactDates(w.dates,dates)||w.status!=='confirmed'||w.layerReady!==true||!Number.isInteger(w.hours)||![8,10,12].includes(w.hours)||!Array.isArray(w.days)||w.days.length!==dates.length)fail();
  const days=dates.map((date,j)=>{
   const d=w.days[j];if(d?.date!==date||!Array.isArray(d.shifts)||d.shifts.length!==2||!Array.isArray(d.layers)||d.layers.length>100)fail();
   const shifts=d.shifts.map((s,k)=>{
    if(!s||s.shift!==k+1||!own(s,'person')||s.person!==null&&typeof s.person!=='string')fail();
    const startTime=clock(s.startTime),endTime=clock(s.endTime);
    if(s.person===null)return {shift:k+1,status:'free',name:'Wolna',time:null,warehouse:null,accent:null};
    bounded(s.person,128);
    if(person!=='all'&&s.person!==person)return {shift:k+1,status:'filtered',name:'Poza wybraną osobą',time:null,warehouse:null,accent:null};
    return {shift:k+1,status:'occupied',name:bounded(s.name,160),time:`${startTime}–${endTime}${endTime<startTime?' +1':''}`,warehouse:bounded(s.warehouse,120,true),accent:color(s.color)};
   });
   const layers=d.layers.flatMap(l=>{
    if(!l||!['kamag','availability'].includes(l.kind)||!selection[l.kind]||typeof l.continued!=='boolean'||typeof l.ownerKey!=='string'||!l.ownerKey)fail();
    bounded(l.ownerKey,128);
    if(person!=='all'&&l.ownerKey!==person)return [];
    const label=bounded(l.label,180);
    const line={kind:l.kind,label:person!=='all'&&l.kind==='availability'?'Niedostępność':label,time:bounded(l.time,80),continued:l.continued};
    if(person!=='all'&&l.kind==='kamag'&&l.interval){
     const x=l.interval;if(!isDate(x.startDate)||!isDate(x.endDate)||x.endDate<x.startDate)fail();
     const startTime=clock(x.startTime),endTime=clock(x.endTime);
     if(x.startDate===x.endDate&&endTime<=startTime||date<x.startDate||date>x.endDate)fail();
     const kind=l.label==='KAMAG'&&startTime==='06:00'&&endTime==='18:00'&&x.startDate===x.endDate?' D':l.label==='KAMAG'&&startTime==='18:00'&&endTime==='06:00'&&dateAdd(x.startDate,1)===x.endDate?' N':'';
     line.label=l.label+kind;line.intervalText=x.startDate+' '+startTime+' – '+x.endDate+' '+endTime;
    }
    return [line];
   });
   const kamagCells=selectedKamagCells(d,date,person,selection,seenKamag);
   const allKamagMarks=person==='all'&&p.mode!=='week'?allKamagRangeMarks(d,selection):null;
   // Selected text/PDF/share use the same source records as the JPG table.
   // Unfiltered longer ranges place verified ordinary marks in their slots.
   const visibleLayers=kamagCells?[...layers.filter(l=>l.kind!=='kamag'),...[...kamagCells.slots.flat(),...kamagCells.outside].map(l=>({kind:'kamag',...l}))]:allKamagMarks?layers.filter(l=>l.kind!=='kamag'):layers;
    return {date,dayName:dayName(date),shifts,layers:visibleLayers,...(kamagCells?{kamagCells}:{}),...(allKamagMarks?{allKamagMarks}:{})};
  });
  return {week,start:dates[0],end:dates.at(-1),hours:w.hours,pageNumber:i+1,days};
 });
 const model=freeze({preset,mode:p.mode,personal:person!=='all',personLabel,start:p.start,end:dateAdd(p.end,-1),dayCount:p.dayCount,pages});
 verifiedModels.add(model);return model;
}
// Adaptive JPG pagination keeps the branded, verified model immutable.
// Split only measured oversize semantic week sections, never omit a day.
const chunkId=(week,days)=>week+':'+days[0].date+':'+days.at(-1).date;
const finalizeChunks=chunks=>freeze(chunks.map((p,i)=>({...p,chunkId:chunkId(p.week,p.days),pageNumber:i+1,totalPages:chunks.length})));
export function initialScheduleExportPages(model){
 if(!verifiedModels.has(model))fail();
 if(model.personal&&model.mode==='week'){const first=model.pages[0],last=model.pages.at(-1);return finalizeChunks([{week:first.week,weekStart:first.start,weekEnd:last.end,weekNumber:1,hours:null,start:first.start,end:last.end,days:model.pages.flatMap(p=>p.days)}]);}
 return finalizeChunks(model.pages.map(p=>({week:p.week,weekStart:p.start,weekEnd:p.end,weekNumber:p.pageNumber,hours:p.hours,start:p.start,end:p.end,days:p.days})));
}
export function splitScheduleExportPages(model,current,oversized){
 if(!verifiedModels.has(model)||!Array.isArray(current)||!Array.isArray(oversized)||current.length>31)fail();
 const expected=model.pages.flatMap(p=>p.days),actual=current.flatMap(p=>p.days||[]);
 if(expected.length!==actual.length||expected.some((day,i)=>day!==actual[i]))fail();
 const ids=new Set(current.map(p=>p.chunkId));if(ids.size!==current.length||oversized.some(id=>!ids.has(id)))fail();
 const split=new Set(oversized),next=[];
 for(const p of current){
  if(split.has(p.chunkId)&&p.days.length>1){
   const cut=Math.ceil(p.days.length/2);
   for(const days of [p.days.slice(0,cut),p.days.slice(cut)])next.push({...p,start:days[0].date,end:days.at(-1).date,days});
  }else next.push(p);
 }
 if(next.length===current.length)return current;
 if(next.length>31)fail();
 return finalizeChunks(next);
}

export const allKamagOutsideText=line=>line.reason==='carry'?'Kontynuacja zmiany '+line.continuation:line.reason==='hidden'?'Fragment z kolumny poprzedniego dnia spoza zakresu':'Poza godzinami zmian';
const esc=s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
// Pages are semantic week sections. The print engine may split an unusually
// dense week, but must repeat the table header and never clip/scale to fit.
export function renderSchedulePrintHtml(model){
 if(!model||!own(SCHEDULE_PRINT_PRESETS,model.preset)||!Array.isArray(model.pages)||!verifiedModels.has(model))fail();
 if(model.personal&&model.mode==='week'){
  const sections=initialScheduleExportPages(model).map(page=>`<section class="week-page"><header><h1>${esc(model.personLabel)}</h1><p>${esc(page.start)} — ${esc(page.end)}</p></header><table><tbody>${page.days.map(d=>`<tr><th>${esc(d.dayName.slice(0,3))} · ${esc(d.date.slice(8))}.${esc(d.date.slice(5,7))}</th><td>${d.shifts.filter(s=>s.status==='occupied').map(s=>`<div class="own"><strong>${esc(s.time)}</strong> · ${esc(s.warehouse)}</div>`).join('')||'<span>Brak własnej zmiany w grafiku</span>'}${d.layers.map(l=>`<div class="${l.kind==='kamag'?'kamag':'neutral'}"><b>${esc(l.label)}</b> · ${esc(l.intervalText||l.time)}${l.planText?' · '+esc(l.planText):''}${l.continued?' · kontynuacja':''}</div>`).join('')}</td></tr>`).join('')}</tbody></table></section>`).join('');
  return `<!doctype html><html lang="pl"><head><meta charset="utf-8"><style>@page{size:A4 portrait;margin:8mm}body{font-family:Arial,sans-serif;color:#172033;background:white;font-size:12pt}header{border-bottom:2px solid #334155}h1{font-size:20pt;margin:0}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:4px;border-bottom:1px solid #cbd5e1}th{width:23%}.own{color:#174c85;font-size:14pt}.kamag{border:2px solid #92400e;background:#fff3d6;padding:3px;color:#78350f}tr{break-inside:avoid}.week-page{break-after:page}.week-page:last-child{break-after:auto}</style></head><body>${sections}</body></html>`;
 }
 const c=SCHEDULE_PRINT_PRESETS[model.preset];
 const sheet=model.pages.map(p=>`<section class="week-page"><header><p class="eyebrow">GRAFIK PRACY · ${esc(model.personLabel)}</p><h1>${esc(p.start)} — ${esc(p.end)}</h1><p class="sub">Zakres: ${esc(model.start)} — ${esc(model.end)} · System tygodnia: ${esc(p.hours)} h · Tydzień ${esc(p.pageNumber)} z ${esc(model.pages.length)}</p></header><table><thead><tr><th scope="col">Dzień</th><th scope="col">I zmiana</th><th scope="col">II zmiana</th></tr></thead><tbody>${p.days.map(d=>`<tr><th scope="row"><b>${esc(d.dayName)}</b><br><span>${esc(d.date)}</span></th>${d.shifts.map((s,i)=>`<td class="shift ${esc(s.status)}"${s.status==='occupied'?` style="border-left:4px solid ${color(s.accent)}"`:''}><b>${esc(s.name)}</b>${s.time?`<br><strong class="time">${esc(s.time)}</strong>`:''}${s.warehouse?`<br><span>${esc(s.warehouse)}</span>`:''}${(d.allKamagMarks?.slots[i]||[]).map(l=>`<div class="kamag-slot"><b>${esc(l.label)}</b><br>${esc(l.time)}</div>`).join('')}</td>`).join('')}</tr>${d.allKamagMarks?.outside.length?`<tr class="layer"><td colspan="3">${d.allKamagMarks.outside.map(l=>`<div class="kamag-slot">${esc(allKamagOutsideText(l))} · <b>${esc(l.label)}</b> · ${esc(l.time)}</div>`).join('')}</td></tr>`:''}${d.layers.length?`<tr class="layer"><td colspan="3">${d.layers.map(l=>`<div><b>${l.kind==='kamag'?'KAMAG':'Niedostępność'}</b> · ${esc(l.label)} · ${esc(l.time)}${l.continued?' · kontynuacja':''}</div>`).join('')}</td></tr>`:''}`).join('')}</tbody></table><footer>+1 = następny dzień · ${esc(model.personLabel)}</footer></section>`).join('');
 return `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>@page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:${c.text};background:${c.background};margin:0;line-height:1.35;font-size:12pt}.week-page{break-after:page;page-break-after:always;padding:10px 12px}.week-page:last-child{break-after:auto;page-break-after:auto}header{border-bottom:3px solid ${c.accent};padding-bottom:8px;margin-bottom:12px;break-after:avoid}.eyebrow{font-size:10pt;font-weight:bold;letter-spacing:1px;color:${c.muted};margin:0}h1{font-size:26pt;margin:4px 0}.sub,footer{font-size:10pt;color:${c.muted};margin:5px 0}table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group}thead th{background:${c.header};color:${c.headerText};text-align:left;padding:9px 10px}thead th:first-child{width:26%}tbody th,td{font-size:11pt;text-align:left;vertical-align:top;padding:8px 10px;border:1px solid ${c.line};overflow-wrap:anywhere;white-space:normal}tbody th{background:${c.surface}}tbody tr{break-inside:avoid;page-break-inside:avoid}td b{font-size:12pt}td .time{font-size:11pt}span{color:${c.muted}}.layer td{background:${c.surface};font-size:10pt}.layer div{margin:2px 0;overflow-wrap:anywhere}${!model.personal&&model.mode!=='week'?'.kamag-slot{background:#fef3c7;color:#78350f;padding:3px;border-radius:4px;margin-top:3px;overflow-wrap:anywhere}':''}.filtered,.free{color:${c.muted}}footer{margin-top:10px} @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body>${sheet}</body></html>`;
}
// Caller supplies actual laid-out dimensions in the same units; no viewport
// dependency and no scaling below the design width. Refuse rather than crop.
export function planScheduleJpgCapture({width,height,pixelRatio=1}={}){
 if(!Number.isFinite(width)||!Number.isFinite(height)||!Number.isFinite(pixelRatio)||width<=0||height<=0||pixelRatio<=0)return {ok:false,reason:'INVALID_MEASUREMENT'};
 // Android view-shot allocates the raw native view bitmap before scaling.
 // Bound both the actual backing size and requested output, never crop.
 const rawWidth=Math.ceil(width*pixelRatio),rawHeight=Math.ceil(height*pixelRatio);
 const targetWidth=1440,targetHeight=Math.ceil(height*targetWidth/width);
 if(rawWidth>4096||rawHeight>4096||rawWidth*rawHeight>5184000||targetHeight>3600||targetWidth*targetHeight>5184000)return {ok:false,reason:'PAGE_REQUIRED'};
 return {ok:true,width:targetWidth,height:targetHeight};
}
