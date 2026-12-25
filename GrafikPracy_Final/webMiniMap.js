// Validate position and compute visible public raster tile indices locally; no remote code.
const MAX_MERCATOR_LAT = 85.05112878;
function decimal(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function webMapPosition(location) {
  const lat = decimal(location?.latitude), lon = decimal(location?.longitude);
  if (lat === null || lon === null || Math.abs(lat) > MAX_MERCATOR_LAT || Math.abs(lon) > 180) return null;
  return {lat, lon};
}

// A fixed-zoom raster preview using only tiles visible in the measured viewport.
const ZOOM=15, TILE=256, WORLD_TILES=2**ZOOM, WORLD_PIXELS=WORLD_TILES*TILE;
export function visibleWebMapTiles(lat,lon,width,height){
  const position=webMapPosition({latitude:lat,longitude:lon});
  if(!position||!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||width>1024||height>512)return [];
  const sin=Math.sin(position.lat*Math.PI/180);
  const centerX=(position.lon+180)/360*WORLD_PIXELS;
  const centerY=Math.max(0,Math.min(WORLD_PIXELS,(0.5-Math.log((1+sin)/(1-sin))/(4*Math.PI))*WORLD_PIXELS));
  const left=centerX-width/2,top=centerY-height/2,tiles=[];
  for(let y=Math.max(0,Math.floor(top/TILE));y<Math.min(WORLD_TILES,Math.ceil((top+height)/TILE));y++){
    for(let rawX=Math.floor(left/TILE);rawX<Math.ceil((left+width)/TILE);rawX++){
      const x=((rawX%WORLD_TILES)+WORLD_TILES)%WORLD_TILES;
      tiles.push({key:rawX+'_'+y,x,y,left:Math.round(rawX*TILE-left),top:Math.round(y*TILE-top),url:`https://tile.openstreetmap.org/${ZOOM}/${x}/${y}.png`});
    }
  }
  return tiles;
}
