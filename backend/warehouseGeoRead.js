// A missing configuration after a successful query uses the built-in zones.
// A failed query must not look like successfully computed empty trip history.
export async function readWarehouseGeo(query,{strict=false}={}){
  let result;
  try{result=await query("SELECT payload FROM documents WHERE collection_name='warehouseZones' AND doc_id='main' LIMIT 1");}
  catch(error){if(strict)throw error;return {};}
  const value=result.rows[0]?.payload?.warehouseGeo;
  return value&&typeof value==='object'&&!Array.isArray(value)?value:{};
}
