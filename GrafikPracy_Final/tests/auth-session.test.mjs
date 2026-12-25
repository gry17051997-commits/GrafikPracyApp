import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const client=read('apiClient.js');
const clientBody=client.slice(client.indexOf('export const API_TOKEN_KEY'),client.indexOf('export async function apiPatchSchedule')).replace(/^export /gm,'');
const runtime=read('AppRuntime.js');
const handlers=runtime.slice(runtime.indexOf('  const cloudLogin = '),runtime.indexOf('  useEffect(() => {',runtime.indexOf('  const cloudLogout = ')));
const TOKEN='grafik-pracy-api-token-v1',REMEMBER='grafik-pracy-remember-login-v1';
const user={uid:'synthetic-admin',role:'admin',email:'qa@fixture.invalid'};
function make({storage=new Map(),remember=true,loginStatus=200,logoutStatus=200,stopFails=false,oldUser=null,failWrite=false}={}){
 const calls=[];let currentUser=oldUser,checked=remember,error='',role='employee';
 const AsyncStorage={getItem:async k=>storage.get(k)??null,setItem:async(k,v)=>{if(failWrite)throw Error('STORAGE_WRITE_FAILED');storage.set(k,v)},removeItem:async k=>storage.delete(k)};
 async function fetch(url,opts){const path=new URL(url).pathname;calls.push({path,authorization:opts.headers.Authorization??null});let status=path.endsWith('/logout')?logoutStatus:path.endsWith('/login')?loginStatus:200;if(path.endsWith('/me')&&!opts.headers.Authorization)status=401;return {ok:status===200,status,json:async()=>status===200?{user,token:'synthetic-token'}:{error:status===401?'INVALID_CREDENTIALS':'TEMPORARY_ERROR'}};}
 const api=new Function('AsyncStorage','fetch','API_BASE_URL',clientBody+'; return {api,apiLogin,apiLogout,apiMe,apiRegister:typeof apiRegister===\'function\'?apiRegister:undefined,getRememberLoginPreference:typeof getRememberLoginPreference===\'function\'?getRememberLoginPreference:undefined};')(AsyncStorage,fetch,'https://fixture.invalid/api');
 const scope={AsyncStorage,...api,REMEMBER_LOGIN_KEY:REMEMBER,rememberLogin:remember,authEmail:'qa@fixture.invalid',authPassword:'synthetic-password',authEpochRef:{current:0},setAuthBusy(){},setCloudError(v){error=v},setRememberLogin(v){checked=v},setCloudUser(v){currentUser=v},setCloudRole(v){role=v},setGuestMode(){},setAuthPassword(){},setCloudReady(){},stopVehicleLocationTracking:async()=>{if(stopFails)throw Error('STOP_FAILED');}};
 const ui=new Function(...Object.keys(scope),handlers+';return {cloudLogin,cloudRegister,cloudLogout};')(...Object.values(scope));
 return{api,ui,storage,calls,state:()=>({currentUser,checked,error,role})};
}
for(const method of ['cloudLogin','cloudRegister']) for(const remember of [true,false])test(`${method} remember=${remember}: current session and cold restart`,async()=>{
 const c=make({remember});await c.ui[method]();assert.deepEqual(c.state().currentUser,user);assert.equal(c.state().checked,remember);assert.equal(c.storage.get(REMEMBER),remember?'1':'0');assert.equal(c.storage.get(TOKEN),remember?'synthetic-token':undefined);await c.api.api('/protected');assert.equal(c.calls.at(-1).authorization,'Bearer synthetic-token');
 const cold=make({storage:c.storage});const loaded=await cold.api.apiMe().catch(()=>null);assert.deepEqual(loaded,remember?user:null);if(!remember)assert.ok(cold.calls.every(r=>!r.authorization));
});
test('unchecked sign in removes prior persistent token and does not restore after restart',async()=>{const c=make({storage:new Map([[TOKEN,'old-token'],[REMEMBER,'1']]),remember:false});await c.ui.cloudLogin();assert.equal(c.storage.has(TOKEN),false);assert.equal(c.storage.get(REMEMBER),'0');await c.api.api('/protected');assert.equal(c.calls.at(-1).authorization,'Bearer synthetic-token');assert.equal(await make({storage:c.storage}).api.apiMe().catch(()=>null),null);});
test('failed login preserves unchecked choice and no token',async()=>{const c=make({remember:false,loginStatus:401});await c.ui.cloudLogin();assert.equal(c.state().checked,false);assert.equal(c.state().currentUser,null);assert.equal(c.storage.has(TOKEN),false);assert.notEqual(c.storage.get(REMEMBER),'1');});
for(const status of [200,503]) for(const remember of [true,false])test(`logout ${status} from remember=${remember} ends local session`,async()=>{
 const c=make({remember,logoutStatus:status});await c.ui.cloudLogin();assert.ok(c.state().currentUser);await c.ui.cloudLogout();assert.equal(c.state().currentUser,null);assert.equal(c.state().role,'employee');assert.equal(c.storage.has(TOKEN),false);assert.equal(c.storage.get(REMEMBER),'0');assert.equal(c.calls.find(x=>x.path.endsWith('/logout')).authorization,'Bearer synthetic-token');await c.api.api('/protected');assert.equal(c.calls.at(-1).authorization,null);
});
test('failed STOP remains visible and does not silently log out a transmitting device',async()=>{const c=make({remember:true,stopFails:true});await c.ui.cloudLogin();await c.ui.cloudLogout();assert.deepEqual(c.state().currentUser,user);assert.equal(c.storage.get(TOKEN),'synthetic-token');assert.ok(c.state().error);assert.equal(c.calls.some(x=>x.path.endsWith('/logout')),false);});
for(const flag of [null,'0'])test(`cold boot does not reuse legacy token without positive remember preference (${flag})`,async()=>{const storage=new Map([[TOKEN,'stale-token']]);if(flag!==null)storage.set(REMEMBER,flag);const c=make({storage});assert.equal(await c.api.apiMe().catch(()=>null),null);assert.ok(c.calls.every(r=>!r.authorization));});
test('credential persistence failure does not show authenticated UI or leak token into RAM',async()=>{const c=make({remember:true,failWrite:true});await c.ui.cloudLogin();assert.equal(c.state().currentUser,null);assert.ok(c.state().error);await c.api.api('/protected');assert.equal(c.calls.at(-1).authorization,null);});
