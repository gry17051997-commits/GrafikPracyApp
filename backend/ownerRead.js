import {isApprovedAccount} from './accountAccess.js';
import {scheduleTransaction,mainState,personOf} from './kamagStore.js';
import {UUID,mainPlan,localWeekBounds,validWeek,overlaps,KamagError} from './kamagPolicy.js';

export const clearOwnerGrants=(c,id)=>c.query(
  'DELETE FROM owner_read_grants WHERE owner_id=$1 OR reader_id=$1',[id]);

function requireAccess(ok){
  if(!ok)throw new KamagError('OWNER_READ_FORBIDDEN',403);
}

async function binding(c,owner){
  const settings=(await c.query("SELECT payload FROM documents WHERE collection_name='settings' AND doc_id='main'")).rows[0]?.payload??{};
  const key=await personOf(c,{id:owner,role:'admin'},settings);
  requireAccess(key);
  return key;
}

async function project(c,owner,key,week){
  const range=localWeekBounds(week);
  // Never spread a plan DTO, which also contains pay.
  const main=mainPlan(await mainState(c),key,[range])
    .filter(row=>overlaps(row,range))
    .map(({date,shift,warehouse,startsAt,endsAt})=>({date,shift,warehouse,startsAt,endsAt}));
  const {rows}=await c.query(`SELECT starts_at,ends_at,actual_starts_at,actual_ends_at
    FROM kamag_shifts WHERE owner_id=$1 AND person_key=$2 AND cancelled_at IS NULL
    AND ((starts_at<$4 AND ends_at>$3) OR (actual_starts_at<$4 AND actual_ends_at>$3))
    ORDER BY starts_at`,[owner,key,new Date(range.start),new Date(range.end)]);
  const visible=(start,end)=>start && end && +start<range.end && +end>range.start;
  const kamag=rows.map(r=>{
    const plan=visible(r.starts_at,r.ends_at),actual=visible(r.actual_starts_at,r.actual_ends_at);
    return {startsAt:plan?r.starts_at:null,endsAt:plan?r.ends_at:null,
      actualStartsAt:actual?r.actual_starts_at:null,actualEndsAt:actual?r.actual_ends_at:null};
  });
  return {main,kamag};
}

export function mountOwnerRead(app,{pool,auth,admin,writeLimit,hashToken}){
  const path='/api/owner-read';
  app.use(path,(_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
  const route=operation=>async(req,res)=>{
    try{
      const data=await scheduleTransaction(pool,async c=>{
        // Authentication may have changed while waiting for the common schedule lock.
        const actor=(await c.query(`SELECT u.id,u.role,u.disabled,u.person_key,to_jsonb(u)->'unlinked_access_approved' AS unlinked_access_approved
          FROM users u JOIN sessions s ON s.user_id=u.id WHERE u.id=$1 AND s.token_hash=$2
          AND s.expires_at>clock_timestamp() FOR SHARE`,
          [req.user.id,hashToken(req.headers.authorization.slice(7).trim())])).rows[0];
        requireAccess(isApprovedAccount(actor));
        const owners=(await c.query("SELECT id FROM users WHERE role='admin' AND NOT disabled")).rows;
        requireAccess(owners.length===1);
        const owner=owners[0].id;
        if(operation==='read'||operation==='check'){
          requireAccess(actor.role==='employee');
          const {week}=req.query;
          if(Object.keys(req.query).length!==1||!validWeek(week))throw new KamagError('INVALID_WEEK',400);
          const grant=(await c.query('SELECT binding_key,xmin::text AS version FROM owner_read_grants WHERE owner_id=$1 AND reader_id=$2',[owner,actor.id])).rows[0];
          requireAccess(grant);
          const profile=await binding(c,owner);
          requireAccess(profile===grant.binding_key);
          // Detect a revoke followed by a new grant even for the same UID.
          // Bind the row version to this session without exposing PostgreSQL IDs.
          if(operation==='check')return {ok:true,revision:hashToken(JSON.stringify([
            req.headers.authorization,owner,profile,grant.version,week
          ]))};
          return project(c,owner,profile,week);
        }
        requireAccess(owner===actor.id);
        if(operation==='list'){
          const {rows}=await c.query('SELECT reader_id FROM owner_read_grants WHERE owner_id=$1',[owner]);
          return {uids:rows.map(r=>r.reader_id)};
        }
        const id=req.params.uid;
        requireAccess(UUID.test(id));
        if(operation==='revoke'){
          await c.query('DELETE FROM owner_read_grants WHERE owner_id=$1 AND reader_id=$2',[owner,id]);
        }else{
          const target=(await c.query("SELECT id,role,person_key,disabled,to_jsonb(u)->'unlinked_access_approved' AS unlinked_access_approved FROM users u WHERE id=$1 FOR SHARE",[id])).rows[0];
          requireAccess(isApprovedAccount(target)&&target.role==='employee');
          const key=await binding(c,owner);
          await c.query(`INSERT INTO owner_read_grants(owner_id,reader_id,binding_key) VALUES($1,$2,$3)
            ON CONFLICT(owner_id,reader_id) DO UPDATE SET binding_key=EXCLUDED.binding_key`,[owner,id,key]);
        }
        return {ok:true};
      });
      res.json(data);
    }catch(error){
      res.status(error instanceof KamagError?error.status:503).json({error:'OWNER_READ_UNAVAILABLE'});
    }
  };
  app.get(path+'/check',auth,route('check'));
  app.get(path,auth,route('read'));
  app.get(path+'/grants',auth,admin,route('list'));
  app.put(path+'/grants/:uid',auth,admin,writeLimit,route('grant'));
  app.delete(path+'/grants/:uid',auth,admin,writeLimit,route('revoke'));
}
