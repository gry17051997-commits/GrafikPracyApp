import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canCreateUserWithRole,
  canChangeUserRole,
  wouldRemoveLastActiveAdmin,
  wouldCreateSecondActiveAdmin
} from './adminPolicy.js';

test('admin role cannot be created through the normal user-management endpoint', () => {
  assert.equal(canCreateUserWithRole('admin'), false);
  assert.equal(canCreateUserWithRole('employee'), true);
  assert.equal(canCreateUserWithRole('locator'), true);
});

test('only an existing administrator may retain the administrator role', () => {
  assert.equal(canChangeUserRole('employee', 'admin'), false);
  assert.equal(canChangeUserRole('locator', 'admin'), false);
  assert.equal(canChangeUserRole('admin', 'admin'), true);
  assert.equal(canChangeUserRole('admin', 'employee'), true);
});

test('the last active administrator cannot be demoted or disabled', () => {
  assert.equal(wouldRemoveLastActiveAdmin({
    currentRole:'admin',currentDisabled:false,nextRole:'employee',nextDisabled:false,activeAdminCount:1
  }), true);
  assert.equal(wouldRemoveLastActiveAdmin({
    currentRole:'admin',currentDisabled:false,nextRole:'admin',nextDisabled:true,activeAdminCount:1
  }), true);
  assert.equal(wouldRemoveLastActiveAdmin({
    currentRole:'admin',currentDisabled:false,nextRole:'employee',nextDisabled:false,activeAdminCount:2
  }), false);
  assert.equal(wouldRemoveLastActiveAdmin({
    currentRole:'employee',currentDisabled:false,nextRole:'employee',nextDisabled:true,activeAdminCount:1
  }), false);
});

test('a disabled administrator cannot be reactivated when another active administrator exists', () => {
  assert.equal(wouldCreateSecondActiveAdmin({
    currentRole:'admin',currentDisabled:true,nextRole:'admin',nextDisabled:false,activeAdminCount:1
  }), true);
  assert.equal(wouldCreateSecondActiveAdmin({
    currentRole:'admin',currentDisabled:true,nextRole:'admin',nextDisabled:false,activeAdminCount:0
  }), false);
  assert.equal(wouldCreateSecondActiveAdmin({
    currentRole:'admin',currentDisabled:true,nextRole:'employee',nextDisabled:false,activeAdminCount:1
  }), false);
});
