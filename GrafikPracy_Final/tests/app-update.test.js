import test from 'node:test';
import assert from 'node:assert/strict';
import {isNewerAppVersion} from '../appUpdate.js';

test('version comparison handles numeric segments instead of lexical ordering',()=>{
  assert.equal(isNewerAppVersion('1.10.0','1.9.9'),true);
  assert.equal(isNewerAppVersion('1.9.9','1.10.0'),false);
});

test('version comparison accepts an optional v prefix and missing trailing zeroes',()=>{
  assert.equal(isNewerAppVersion('v2.0','1.9.9'),true);
  assert.equal(isNewerAppVersion('1.2','v1.2.0'),false);
});

test('equal and empty versions are not considered newer',()=>{
  assert.equal(isNewerAppVersion('1.2.3','1.2.3'),false);
  assert.equal(isNewerAppVersion('',''),false);
  assert.equal(isNewerAppVersion(null,'0.0.0'),false);
});

test('version parser preserves parseInt fallback behavior for nonnumeric segments',()=>{
  assert.equal(isNewerAppVersion('2-beta.0','1.9.9'),true);
  assert.equal(isNewerAppVersion('1.x.2','1.0.1'),true);
});
