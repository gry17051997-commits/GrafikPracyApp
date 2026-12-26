// The authorized fleet list is independent of whether gps_current exists.
const normalizeRegistration=value=>String(value||'').trim().toUpperCase().replace(/[^A-Z0-9ĄĆĘŁŃÓŚŹŻ]+/gi,'_').slice(0,40);
const vehicleId=row=>String(row?.vehicle_id??row?.id??'');
const validCoordinate=(value,maximum)=>value!=null&&String(value).trim()!==''&&Number.isFinite(Number(value))&&Math.abs(Number(value))<=maximum;
const hasPosition=row=>validCoordinate(row.latitude,90)&&validCoordinate(row.longitude,180);
export function resolveHistoryVehicles(rows,registration,previousVehicleId=''){
  const ids=new Set();
  const validId=value=>typeof value==='string'&&value.length>0&&value.trim()===value;
  if(!Array.isArray(rows)||rows.some(row=>{
    if(!row||!validId(row.vehicle_id??row.id))return true;
    if(row.vehicle_id!=null&&row.id!=null&&row.vehicle_id!==row.id)return true;
    const id=vehicleId(row);
    if(ids.has(id))return true;
    ids.add(id);
    return false;
  }))throw new Error('FLEET_INVALID_RESPONSE');
  const authorized=rows.map(row=>({...row,updatedAt:row.observed_at}));
  const requested=normalizeRegistration(registration);
  const historyVehicle=authorized.find(row=>requested&&normalizeRegistration(row.registration||vehicleId(row))===requested)
    ||authorized.find(row=>vehicleId(row)===String(previousVehicleId))||authorized[0]||null;
  const fleet=authorized.filter(hasPosition).sort((a,b)=>(Date.parse(b.updatedAt)||0)-(Date.parse(a.updatedAt)||0));
  const location=historyVehicle&&hasPosition(historyVehicle)?historyVehicle:(fleet[0]||null);
  return {historyVehicle,location,fleet,authorized};
}
export function fleetFailureState(error){
  if(error?.message==='FLEET_INVALID_RESPONSE')return {clear:true,message:'Nieprawidłowa lista pojazdów. Spróbuj ponownie.'};
  const clear=error?.status===401||error?.status===403;
  return {clear,message:clear?'Brak dostępu do historii tras.':'Nie udało się pobrać listy pojazdów. Spróbuj ponownie.'};
}

// The automatic vehicle continues to drive the live map and report suggestion. The
// manual history selection is only valid while its ID is in the authorized list.
export function updateHistorySelection(previous,{authorized,historyVehicle:automaticVehicle},requestedId=previous.manualVehicleId){
  const manual=authorized.find(row=>vehicleId(row)===String(requestedId??''));
  const historyVehicle=manual||automaticVehicle||null;
  return {authorized,automaticVehicle,historyVehicle,manualVehicleId:vehicleId(manual),
    revision:(previous.revision||0)+(vehicleId(previous.historyVehicle)!==vehicleId(historyVehicle)?1:0)};
}
export function chooseHistoryVehicle(previous,id){
  if(!previous.authorized?.some(row=>vehicleId(row)===String(id??'')))return previous;
  return updateHistorySelection(previous,{authorized:previous.authorized,historyVehicle:previous.automaticVehicle},id);
}
