// The authorized fleet list is independent of whether gps_current exists.
const normalizeRegistration=value=>String(value||'').trim().toUpperCase().replace(/[^A-Z0-9ĄĆĘŁŃÓŚŹŻ]+/gi,'_').slice(0,40);
const vehicleId=row=>String(row?.vehicle_id??row?.id??'');
const validCoordinate=(value,maximum)=>value!=null&&String(value).trim()!==''&&Number.isFinite(Number(value))&&Math.abs(Number(value))<=maximum;
const hasPosition=row=>validCoordinate(row.latitude,90)&&validCoordinate(row.longitude,180);
export function resolveHistoryVehicles(rows,registration,previousVehicleId=''){
  if(!Array.isArray(rows)||rows.some(row=>!row||!vehicleId(row)))throw new Error('FLEET_INVALID_RESPONSE');
  const authorized=rows.map(row=>({...row,updatedAt:row.observed_at}));
  const requested=normalizeRegistration(registration);
  const historyVehicle=authorized.find(row=>requested&&normalizeRegistration(row.registration||vehicleId(row))===requested)
    ||authorized.find(row=>vehicleId(row)===String(previousVehicleId))||authorized[0]||null;
  const fleet=authorized.filter(hasPosition).sort((a,b)=>(Date.parse(b.updatedAt)||0)-(Date.parse(a.updatedAt)||0));
  const location=historyVehicle&&hasPosition(historyVehicle)?historyVehicle:(fleet[0]||null);
  return {historyVehicle,location,fleet};
}
export function fleetFailureState(error){
  const clear=error?.status===401||error?.status===403;
  return {clear,message:clear?'Brak dostępu do historii tras.':'Nie udało się pobrać listy pojazdów. Spróbuj ponownie.'};
}
