// No device operations here. All effects are explicitly injected by the range
// panel so synthetic tests can exercise stale and partial export boundaries.
export async function captureVerifiedScheduleRange({snapshot,pages,viewCurrent,fresh,capture,save,name}){
 const result=(status,saved=0)=>({status,saved,total:Array.isArray(pages)?pages.length:0});
 if(!snapshot?.ready||!Array.isArray(pages)||!pages.length||pages.length>31||
   typeof viewCurrent!=='function'||typeof fresh!=='function'||typeof capture!=='function'||typeof save!=='function'||
   typeof name!=='string'||!/^Grafik_[0-9A-Za-z_-]+$/.test(name))return result('unavailable');
 const fingerprint=JSON.stringify(snapshot);
 const current=()=>viewCurrent()===true;
 const verify=async()=>{
  if(!current())return false;
  try{const next=await fresh();return current()&&next?.ready===true&&JSON.stringify(next)===fingerprint;}
  catch{return false;}
 };
 if(!await verify())return result('stale');
 const files=[];
 for(let i=0;i<pages.length;i++){
  if(!current())return result('stale');
  try{const uri=await capture(pages[i]);if(!current()||typeof uri!=='string'||!uri)return result('stale');files.push(uri);}
  catch{return result('capture-error');}
 }
 // No file is handed off until every page is captured, the exact range was
 // checked again, and the same session/filter/measurements still apply.
 if(!await verify())return result('stale');
 let saved=0;
 for(let i=0;i<files.length;i++){
  if(!await verify())return result(saved?'partial':'stale',saved);
  const suffix=files.length===1?'':'_'+String(i+1).padStart(2,'0')+'-z-'+String(files.length).padStart(2,'0');
  try{
   if(!current())return result(saved?'partial':'stale',saved);
   const completed=await save(files[i],name+suffix+'.jpg',{authorize:current,authorizeFresh:verify});
   if(completed!==true)return result(saved?'partial':'save-unconfirmed',saved);
   saved++;
  }catch{return result(saved?'partial':'save-unconfirmed',saved);}
 }
 return result('saved',saved);
}
