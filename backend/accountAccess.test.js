import test from 'node:test';
import assert from 'node:assert/strict';
import {isApprovedAccount,requireApprovedAccount} from './accountAccess.js';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const server=readFileSync(new URL('./server.js',import.meta.url),'utf8');
const slice=(from,to)=>server.slice(server.indexOf(from),server.indexOf(to,server.indexOf(from)));
function harness(user){
  const routes=new Map(),queries=[];
  const res={status(code){this.code=code;return this;},json(data){this.data=data;}};
  const ctx={isApprovedAccount,requireApprovedAccount,
    app:{post:(route,...handlers)=>routes.set(route,handlers)},
    hashToken:()=> 'synthetic', verifyPassword:()=>true,
    q:async sql=>{queries.push(sql);return {rows:[user]};}};
  runInNewContext(slice('async function authenticateSession(', 'function admin(')+
    slice("app.post('/api/auth/login'", "app.get('/api/me'"),ctx);
  const req={headers:{authorization:'Bearer synthetic'},body:{personKey:'P'},params:{collection:'chatMessages'}};
  return {ctx,req,res,routes,queries};
}

test('existing employee session cannot reach protected store handlers without a staff profile',async()=>{
  for(const key of [null,undefined,'','other']){
    const {ctx,req,res}=harness({id:'old',role:'employee',person_key:key});
    let reached=false;
    await ctx.auth(req,res,()=>{reached=true;});
    assert.equal(reached,false);
    assert.equal(res.code,403);
  }
  const routes=server.split('\n').filter(line=>line.includes("('/api/store/"));
  assert.equal(routes.length,5);
  for(const line of routes)assert.match(line,/',auth,/);
});

test('legacy employee cannot open a new session but can revoke the current one',async()=>{
  const {req,res,routes,queries}=harness({id:'old',role:'employee',person_key:''});
  await routes.get('/api/auth/login')[0](req,res);
  assert.equal(res.code,401);
  assert.equal(queries.length,1);
  const [authenticate,logout]=routes.get('/api/auth/logout');
  let done;
  await authenticate(req,res,()=>{done=logout(req,res);});
  await done;
  assert.ok(queries.at(-1).startsWith('DELETE FROM sessions'));
  assert.equal(res.data.ok,true);
});

test('approved roles retain access and a removed profile takes effect on the next request',async()=>{
  for(const role of ['admin','locator','employee']){
    const user={role,id:'active',person_key:role==='employee'?'P':''};
    const {ctx,req,res}=harness(user);
    let count=0;
    await ctx.auth(req,res,()=>count++);
    assert.equal(count,1);
    user.person_key='';
    if(role==='employee'){
      await ctx.auth(req,res,()=>count++);
      assert.equal(count,1);
      assert.equal(res.code,403);
    }
    user.disabled=true;
    assert.equal(isApprovedAccount(user),false);
  }
  for(const role of ['guest','unknown'])assert.equal(isApprovedAccount({id:'x',role}),false);
});
