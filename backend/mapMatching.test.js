import test from 'node:test';
import assert from 'node:assert/strict';
import {matchGpsPoints,clearMapMatchingCache} from './mapMatching.js';
const points=(n)=>Array.from({length:n},(_,i)=>({latitude:51+i*.0001,longitude:16+i*.0001,accuracy:8,observed_at:new Date(Date.UTC(2026,0,1)+i*10000).toISOString()}));
const ok=url=>{const coords=decodeURIComponent(new URL(url).pathname.split('/').pop()).split(';').map(p=>p.split(',').map(Number));return {ok:true,json:async()=>({code:'Ok',matchings:[{confidence:.95,geometry:{coordinates:coords}}]})};};
test('OSRM chunks max 100 points and overlap one point',async()=>{clearMapMatchingCache();const calls=[];const result=await matchGpsPoints(points(205),{vehicleId:'V1',tripId:'T1',fetchImpl:async url=>{calls.push(url);return ok(url);}});assert.equal(calls.length,3);const parts=calls.map(url=>decodeURIComponent(new URL(url).pathname.split('/').pop()).split(';'));assert.deepEqual(parts.map(p=>p.length),[100,100,7]);assert.equal(parts[0].at(-1),parts[1][0]);assert.equal(result.matched,true);});
test('OSRM failure and low confidence do not claim road matching',async()=>{clearMapMatchingCache();const p=points(4);const failed=await matchGpsPoints(p,{vehicleId:'V2',tripId:'fail',fetchImpl:async()=>{throw Error('offline');}});assert.equal(failed.matched,false);assert.deepEqual(failed.matchedSegments,[]);clearMapMatchingCache();const low=await matchGpsPoints(p,{vehicleId:'V2',tripId:'low',fetchImpl:async()=>({ok:true,json:async()=>({code:'Ok',matchings:[{confidence:.2,geometry:{coordinates:[[16,51],[16.1,51.1]]}}]})})});assert.equal(low.matched,false);assert.deepEqual(low.matchedSegments,[]);});
test('accuracy above 100 metres is excluded before OSRM matching',async()=>{clearMapMatchingCache();const p=points(3);p[1].accuracy=101;let count=0;const result=await matchGpsPoints(p,{vehicleId:'V3',tripId:'acc',fetchImpl:async url=>{count=decodeURIComponent(new URL(url).pathname.split('/').pop()).split(';').length;return ok(url);}});assert.equal(count,2);assert.equal(result.matched,true);});
test('partial OSRM failures do not produce a falsely complete road-matched route',async()=>{clearMapMatchingCache();let calls=0;const result=await matchGpsPoints(points(205),{vehicleId:'V4',tripId:'partial',fetchImpl:async url=>{calls++;return calls===2?{ok:false}:ok(url);}});assert.equal(calls,3);assert.equal(result.matched,false);assert.deepEqual(result.matchedSegments,[]);});
test('the total matching deadline covers all chunks and returns GPS fallback',async()=>{
  clearMapMatchingCache();
  let calls=0;
  const result=await matchGpsPoints(points(300),{vehicleId:'budget',tripId:'long',timeoutMs:100,totalTimeoutMs:30,
    fetchImpl:async url=>{calls++;await new Promise(resolve=>setTimeout(resolve,20));return ok(url);}
  });
  assert.equal(result.matched,false);
  assert.deepEqual(result.matchedSegments,[]);
  assert.ok(calls<4,'expired budget must not launch remaining chunks');
});
test('the timeout also bounds a stalled OSRM response body',async()=>{
  clearMapMatchingCache();
  let receivedSignal;
  const result=await matchGpsPoints(points(4),{vehicleId:'budget',tripId:'body',timeoutMs:15,totalTimeoutMs:100,
    fetchImpl:async(url,{signal})=>{receivedSignal=signal;return{ok:true,json:async()=>{await new Promise(resolve=>setTimeout(resolve,40));return ok(url).json();}};}
  });
  assert.deepEqual(result,{matched:false,matchedSegments:[]});
  assert.equal(receivedSignal.aborted,true);
});
test('a budget fallback does not permanently cache a timed-out route',async()=>{
  clearMapMatchingCache();
  const options={vehicleId:'budget',tripId:'retry',timeoutMs:10,totalTimeoutMs:20};
  const first=await matchGpsPoints(points(4),{...options,fetchImpl:()=>new Promise(()=>{})});
  assert.equal(first.matched,false);
  const retry=await matchGpsPoints(points(4),{...options,fetchImpl:async url=>ok(url)});
  assert.equal(retry.matched,true);
});
