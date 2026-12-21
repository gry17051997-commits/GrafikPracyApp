import {validateWarehouseBoundary,warehouseBoundariesOverlap} from '../GrafikPracy_Final/warehouseLocations.js';

export function validateWarehouseGeoPayload(payload){
  if(!payload||typeof payload!=='object'||Array.isArray(payload)){
    return {valid:false,reason:'INVALID_WAREHOUSE_PAYLOAD'};
  }
  if(payload.warehouseGeo===undefined)return {valid:true,reason:null};
  const warehouseGeo=payload.warehouseGeo;
  if(!warehouseGeo||typeof warehouseGeo!=='object'||Array.isArray(warehouseGeo)){
    return {valid:false,reason:'INVALID_WAREHOUSE_GEO'};
  }
  for(const [name,warehouse] of Object.entries(warehouseGeo)){
    if(!warehouse||typeof warehouse!=='object'||Array.isArray(warehouse)){
      return {valid:false,reason:'INVALID_WAREHOUSE_ENTRY',warehouse:name};
    }
    if(warehouse.boundary===undefined||warehouse.boundary===null)continue;
    const result=validateWarehouseBoundary(warehouse.boundary);
    if(!result.valid)return {valid:false,reason:result.reason,warehouse:name};
  }
  const boundaries=Object.entries(warehouseGeo)
    .filter(([,warehouse])=>Array.isArray(warehouse?.boundary))
    .map(([name,warehouse])=>({name:String(name).trim().toUpperCase(),boundary:warehouse.boundary}));
  for(let i=0;i<boundaries.length;i++){
    for(let j=i+1;j<boundaries.length;j++){
      const first=boundaries[i],second=boundaries[j];
      if(first.name!==second.name&&warehouseBoundariesOverlap(first.boundary,second.boundary)){
        return {valid:false,reason:'WAREHOUSE_GEOFENCE_OVERLAP',warehouses:[first.name,second.name].sort()};
      }
    }
  }
  return {valid:true,reason:null};
}
