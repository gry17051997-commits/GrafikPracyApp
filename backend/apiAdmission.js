export function createAdmissionLimits(rateLimit,{windowMs=10000,generalMax=300,gpsMax=600}={}) {
  const options={windowMs,standardHeaders:'draft-7',legacyHeaders:false,message:{error:'RATE_LIMITED'}};
  return {
    gps:rateLimit({...options,limit:gpsMax,keyGenerator:()=> 'gps'}),
    general:rateLimit({...options,limit:generalMax,keyGenerator:()=> 'api',skip:req=>req.method==='POST' && ['/gps','/gps/'].includes(req.path.toLowerCase())})
  };
}
