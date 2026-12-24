// The admin panel requires one of these profile keys for new employees.
// Legacy self-enrolled accounts have no profile. Never trust a client-supplied key.
export const isStaffProfile = key => ['P','M','L'].includes(key);

// Only a database grant on the existing user row can approve an unlinked employee.
export function approvedEmployee(key,grant){
  return isStaffProfile(key) || (key==='' && grant===true);
}

export function isApprovedAccount(user){
  if(!user?.id || user.disabled)return false;
  return user.role==='admin' || user.role==='locator' ||
    (user.role==='employee' && approvedEmployee(user.person_key,user.unlinked_access_approved));
}

export function requireApprovedAccount(req,res,next){
  if(!isApprovedAccount(req.user))return res.status(403).json({error:'ACCOUNT_APPROVAL_REQUIRED'});
  return next();
}
