import test from 'node:test';
import assert from 'node:assert/strict';
import {isApprovedAccount,requireApprovedAccount} from './accountAccess.js';
import {canReadVehicleTelemetry} from './gpsAccess.js';

test('unlinked employee access requires explicit server approval at login, session and GPS',()=>{
  for(const grant of [undefined,null,false,1,'true',true]){
    const user={role:'employee',id:'test',person_key:'',unlinked_access_approved:grant};
    const expected=grant===true;
    assert.equal(isApprovedAccount(user),expected);
    let allowed=false;
    requireApprovedAccount({user,body:{unlinked_access_approved:true}},
      {status(code){assert.equal(code,403);return {json(){}}}},()=>{allowed=true});
    assert.equal(allowed,expected);
    assert.equal(canReadVehicleTelemetry({role:user.role,userId:user.id,personKey:'',unlinkedApproved:grant}),expected);
    assert.equal(isApprovedAccount({...user,disabled:true}),false);
    assert.equal(isApprovedAccount({...user,person_key:'invalid'}),false);
    assert.equal(isApprovedAccount({...user,role:'guest'}),false);
    assert.equal(canReadVehicleTelemetry({role:'locator',userId:user.id,personKey:'',unlinkedApproved:grant}),false);
  }
});
