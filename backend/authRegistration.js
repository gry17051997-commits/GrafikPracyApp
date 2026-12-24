// One transaction-scoped lock serializes first-account bootstrap across API instances.
const FIRST_ADMIN_BOOTSTRAP_LOCK_KEY = 824756129;

export async function registerUserTransaction({pool,userId,email,passwordHash,displayName,tokenHash,sessionDays}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [FIRST_ADMIN_BOOTSTRAP_LOCK_KEY]);
    const count = await client.query('SELECT COUNT(*)::int AS n FROM users');
    // Further accounts are provisioned by the authenticated admin endpoint.
    if (count.rows[0]?.n !== 0) {
      throw Object.assign(new Error('REGISTRATION_CLOSED'), {code:'REGISTRATION_CLOSED'});
    }
    const role = 'admin';
    const inserted = await client.query(
      'INSERT INTO users(id,email,password_hash,display_name,role) VALUES($1,$2,$3,$4,$5) RETURNING *',
      [userId,email,passwordHash,displayName,role]
    );
    await client.query(
      "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+($3 || ' days')::interval)",
      [tokenHash,userId,sessionDays]
    );
    await client.query('COMMIT');
    return inserted.rows[0];
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}
