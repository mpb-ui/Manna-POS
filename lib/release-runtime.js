const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function releaseConfiguration(connectionString, env = process.env) {
  if (!env.MANNA_RELEASE_PROFILE) return null;
  const mode = env.MANNA_STORAGE_MODE ?? 'legacy';
  const access = env.MANNA_RELEASE_ACCESS ?? 'public';
  const identity = env.MANNA_RELEASE_DATABASE_ID;
  const database = new URL(connectionString || 'postgres://invalid.invalid');
  const loopback = database.hostname === '127.0.0.1';
  if (env.MANNA_RELEASE_PROFILE !== 'controlled' || !uuid.test(identity || '') ||
      !['legacy','split'].includes(mode) || !['public','validation'].includes(access) ||
      !['postgres:','postgresql:'].includes(database.protocol) || !database.username ||
      !database.password || database.search || database.hash || !/^\/[a-zA-Z0-9_]+$/.test(database.pathname) ||
      (loopback && (env.NODE_ENV === 'production' || env.RENDER || env.RENDER_SERVICE_ID ||
        env.MANNA_PERF_ISOLATED !== '1' || !database.port || !/^\/manna_perf_[a-f0-9]{18}$/.test(database.pathname)))) {
    throw new Error('Invalid controlled storage configuration.');
  }
  if (access === 'validation') {
    const origin = new URL(env.APP_ORIGIN || 'https://invalid.invalid');
    if (mode !== 'split' || origin.hostname !== '127.0.0.1' || !origin.port || origin.username || origin.password ||
        origin.pathname !== '/' || origin.search || origin.hash) throw new Error('Validation runtime requires a private loopback origin.');
  }
  return { mode,access,identity,loopback };
}

export async function releaseIdentity(client, release) {
  const { rows: [row] } = await client.query('SELECT * FROM manna_release.runtime_identity()');
  if (!row || row.database_id !== release.identity.toLowerCase() || row.mode !== release.mode || row.version !== 1 ||
      row.role !== (release.access === 'validation' ? 'validation' : release.mode) || row.verified !== true) {
    throw new Error('The controlled storage identity, role or layout could not be verified.');
  }
  return row;
}

export async function releaseAvailable(client, release) {
  if (!release) return true;
  const { admission } = await releaseIdentity(client,release);
  return admission === (release.access === 'validation' ? 'validation' : 'open');
}

export function releaseAdmission(store) {
  if (!store.release) return null;
  return async (req,res,next)=>{
    const path = req.path.toLowerCase();
    if (!/^\/(?:api|print-helper)(?:\/|$)/.test(path) ||
        path === '/api/health' && ['GET','HEAD'].includes(req.method)) return next();
    try {
      if (await releaseAvailable(store.pool,store.release)) return next();
    } catch { /* Missing or unavailable authority must keep the boundary closed. */ }
    res.set({ 'Cache-Control':'no-store','Retry-After':'60' });
    return res.status(503).json({ error:'Manna POS sedang dalam pemeliharaan.',code:'MAINTENANCE' });
  };
}
