// Dedicated read-only pool: do not change the GPS ingest/write pool's behaviour.
// Each request retains its lease until COMMIT succeeds or its client is destroyed.
export class TripReadUnavailable extends Error {
  constructor(cause){
    super('GPS_TRIP_READ_UNAVAILABLE',{cause});
    this.name='TripReadUnavailable';
  }
}
export function createTripReadDb(Pool,connectionOptions,{
  budgetMs=6500,acquireMs=1500,statementMs=4500
}={}){
  const pool=new Pool({...connectionOptions,max:2,connectionTimeoutMillis:acquireMs,idleTimeoutMillis:10000});
  pool.on('error',()=>console.warn('GPS trip read pool: idle connection closed'));
  const read=async(work)=>{
    const deadline=performance.now()+budgetMs;
    const remaining=()=>Math.floor(deadline-performance.now());
    let client;
    try{client=await pool.connect();}
    catch(error){throw new TripReadUnavailable(error);}
    let reusable=false;
    const execute=(text,values=[],limit=remaining())=>{
      const timeout=Math.min(limit,remaining());
      if(timeout<=0)throw new TripReadUnavailable();
      return client.query({text,values,query_timeout:timeout});
    };
    try{
      await execute('BEGIN READ ONLY');
      const query=async(text,values=[])=>{
        // SET LOCAL works even on transaction-pooling PostgreSQL connections.
        // Leave time for the server cancellation to reach the client.
        const serverTimeout=Math.min(statementMs,remaining()-500);
        if(serverTimeout<=0)throw new TripReadUnavailable();
        await execute("SELECT set_config('statement_timeout',$1,true)",[String(serverTimeout)]);
        if(remaining()<serverTimeout+200)throw new TripReadUnavailable();
        return execute(text,values);
      };
      const result=await work(query);
      await execute('COMMIT');
      reusable=true;
      return result;
    }catch(error){
      if(error instanceof TripReadUnavailable)throw error;
      if(error?.code==='57014'||error?.message==='Query read timeout')throw new TripReadUnavailable(error);
      throw error;
    }finally{
      // pg destroys the connection on release(true), including an active query.
      // Never return a possibly busy/aborted transaction to the idle pool.
      // The server-side statement_timeout also bounds work if the peer is slow
      // to notice a disconnected client.
      client.release(!reusable);
    }
  };
  return {read,close:()=>pool.end()};
}
