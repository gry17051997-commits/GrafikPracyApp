// The admin panel requires one of these profile keys for every employee.
// Legacy self-enrolled accounts have no profile. Never trust a client-supplied key.
export const isStaffProfile = key => ['P','M','L'].includes(key);

export function isApprovedAccount(user){
  if(!user?.id || user.disabled)return false;
  return user.role==='admin' || user.role==='locator' ||
    (user.role==='employee' && isStaffProfile(user.person_key));
}

export function requireApprovedAccount(req,res,next){
  if(!isApprovedAccount(req.user))return res.status(403).json({error:'ACCOUNT_APPROVAL_REQUIRED'});
  return next();
}
