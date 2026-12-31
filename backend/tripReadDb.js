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
  const read=async(work,{repeatableRead=false,routeSchemaBeforeSnapshot=false}={})=>{
    const deadline=performance.now()+budgetMs;
    const remaining=()=>Math.floor(deadline-performance.now());
    let lease;
    try{
      // pg-pool removes its idle 'error' listener on checkout. Install the
      // lease listener synchronously in the checkout callback, before the next
      // event-loop/microtask turn can deliver a socket error.
      lease=await new Promise((resolve,reject)=>{
        pool.connect((error,client)=>{
          if(error)return reject(error);
          let connectionError=null;
          const onClientError=error=>{connectionError=error;};
          client.on('error',onClientError);
          resolve({client,onClientError,getConnectionError:()=>connectionError});
        });
      });
    }catch(error){throw new TripReadUnavailable(error);}
    const {client,onClientError,getConnectionError}=lease;
    let reusable=false;
    const execute=(text,values=[],limit=remaining())=>{
      if(getConnectionError())throw new TripReadUnavailable(getConnectionError());
      const timeout=Math.min(limit,remaining());
      if(timeout<=0)throw new TripReadUnavailable();
      return client.query({text,values,query_timeout:timeout});
    };
    try{
      await execute(repeatableRead?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN READ ONLY');
      // A SELECT (including SELECT set_config) can establish an RR snapshot.
      // Route readers must take the schema barrier on users before any SELECT,
      // then the callback tries the shared advisory lock without waiting.
      // Operator migration takes exclusive advisory then users AX; either
      // ordering cannot leave a newly acquired shared lock on a stale catalog.
      if(routeSchemaBeforeSnapshot){
        if(!repeatableRead)throw new TripReadUnavailable();
        const serverTimeout=Math.floor(Math.min(statementMs,remaining()-500));
        if(!Number.isSafeInteger(serverTimeout)||serverTimeout<=0)throw new TripReadUnavailable();
        await execute("SET LOCAL statement_timeout = '"+serverTimeout+"ms'");
        await execute('LOCK TABLE users IN ACCESS SHARE MODE');
      }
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
      if(getConnectionError())throw new TripReadUnavailable(getConnectionError());
      reusable=true;
      return result;
    }catch(error){
      if(error instanceof TripReadUnavailable)throw error;
      if(getConnectionError())throw new TripReadUnavailable(getConnectionError());
      const code=String(error?.code||'');
      if(code==='57014'||code.startsWith('08')||['57P01','57P02','57P03','ECONNRESET','EPIPE','ETIMEDOUT'].includes(code)||
         error?.message==='Query read timeout'||error?.message==='Connection terminated unexpectedly')throw new TripReadUnavailable(error);
      throw error;
    }finally{
      // pg destroys the connection on release(true), including an active query.
      // Never return a possibly busy/aborted transaction to the idle pool.
      // The server-side statement_timeout also bounds work if the peer is slow
      // to notice a disconnected client.
      try{client.release(!reusable||!!getConnectionError());}
      finally{client.removeListener('error',onClientError);}
    }
  };
  return {read,close:()=>pool.end()};
}
