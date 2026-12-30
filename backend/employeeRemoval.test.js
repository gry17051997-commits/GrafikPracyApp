import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('permanent removal is explicit and distinct from the compatibility archive endpoint',async()=>{
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  assert.match(server,/app\.post\('\/api\/users\/:uid\/permanent-delete',auth,admin,/);
  assert.match(server,/app\.delete\('\/api\/users\/:uid',auth,admin,/);
  assert.match(server,/disableUserWithAdminGuard\(\{uid:req.params.uid,actorId:req.user.id\}\)/);
});

test('legacy accounts are never presumed unused by the additive schema',async()=>{
  const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
  assert.match(schema,/ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_eligible BOOLEAN NOT NULL DEFAULT FALSE/i);
});

test('managed profile and locator assignment permanently remove unused provenance',async()=>{
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  assert.match(server,/INSERT INTO users\(id,email,password_hash,display_name,person_key,role,deletion_eligible\)/);
  const migration=await readFile(new URL('./migrations/181-employee-removal.sql',import.meta.url),'utf8');
  assert.match(migration,/UPDATE users SET deletion_eligible=false WHERE id=NEW.user_id/g);
  assert.match(migration,/BEFORE INSERT OR UPDATE OF user_id ON sessions/);
  assert.match(migration,/BEFORE INSERT OR UPDATE OF user_id ON assignments/);
  assert.match(migration,/NOT OLD.deletion_eligible/);
});
