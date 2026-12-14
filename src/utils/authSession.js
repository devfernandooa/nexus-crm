const ROLES_EMPRESARIAIS_VALIDOS = new Set(['admin', 'vendedor', 'leitor']);

/** Resolve o estado da sessão sem conceder acesso por perfil ausente/incompleto. */
export function resolverEstadoSessao({
  user,
  profile,
  superAdminClaim = false,
  pendingSignup = false,
  profileLoaded = false,
  profileError = false,
  empresaIdCarregada = '',
  empresaLoaded = false,
  empresaExists = false,
  empresaError = false,
}) {
  if (!user) return 'unauthenticated';
  if (!profileLoaded) return 'loading';
  if (profileError) return 'error';
  if (!profile) {
    return pendingSignup && user.emailVerified !== true
      ? 'pending_verification'
      : 'pending_provisioning';
  }
  if (profile.ativo !== true) return 'inactive';
  if ((profile.uid && profile.uid !== user.uid) || (profile.id && profile.id !== user.uid)) {
    return 'invalid_profile';
  }
  const empresaId = typeof profile.empresaId === 'string' ? profile.empresaId.trim() : '';
  if (superAdminClaim === true) {
    const rootValido = profile.superAdmin === true && profile.role === 'superadmin' &&
      profile.tipoIdentidade === 'root' && profile.uid === user.uid &&
      (profile.empresaId == null || profile.empresaId === '');
    return rootValido ? 'authenticated' : 'invalid_profile';
  }
  if (profile.superAdmin === true) return 'invalid_profile';

  const role = typeof profile.role === 'string' ? profile.role.trim().toLowerCase() : '';
  if (!empresaId || !ROLES_EMPRESARIAIS_VALIDOS.has(role)) return 'invalid_profile';
  if (empresaIdCarregada !== empresaId || !empresaLoaded) return 'loading';
  if (empresaError) return 'error';
  return empresaExists ? 'authenticated' : 'invalid_profile';
}

export function resolverDestinoPosLogin(cadastroPendente) {
  return cadastroPendente ? '/cadastro?retomar=1' : '/app';
}
