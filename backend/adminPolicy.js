export function canCreateUserWithRole(role) {
  return role !== 'admin';
}

export function canChangeUserRole(currentRole, nextRole) {
  return nextRole !== 'admin' || currentRole === 'admin';
}

export function wouldRemoveLastActiveAdmin({
  currentRole,
  currentDisabled,
  nextRole,
  nextDisabled,
  activeAdminCount
} = {}) {
  const isActiveAdmin = currentRole === 'admin' && !currentDisabled;
  const remainsActiveAdmin = nextRole === 'admin' && !nextDisabled;
  return isActiveAdmin && !remainsActiveAdmin && Number(activeAdminCount) <= 1;
}

export function wouldCreateSecondActiveAdmin({
  currentRole,
  currentDisabled,
  nextRole,
  nextDisabled,
  activeAdminCount
} = {}) {
  return currentRole === 'admin'
    && !!currentDisabled
    && nextRole === 'admin'
    && !nextDisabled
    && Number(activeAdminCount) > 0;
}
