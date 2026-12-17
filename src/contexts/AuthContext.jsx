/**
 * @fileoverview Contexto global de autenticação, perfil de usuário (`usuarios`)
 * e dados da empresa (`empresas`) no Nexus CRM via Firebase Auth e Firestore.
 *
 * @module contexts/AuthContext
 */

/* eslint-disable react-refresh/only-export-components */
import { createContext, useState, useEffect, useMemo, useCallback } from 'react';
import { onIdTokenChanged, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { auth, db } from '@/firebase-config';
import { useInactivityLogout } from '@/hooks/useInactivityLogout';
import { consultarOnboardingStatus, obterCadastroPendente } from '@/services/authService';
import { resolverEstadoSessao } from '@/utils/authSession';

/**
 * Tempo limite de inatividade antes de encerrar a sessão automaticamente (30 minutos).
 * @type {number}
 */
const TEMPO_INATIVIDADE_MS = 30 * 60 * 1000;

/**
 * Contexto de autenticação e sessão da aplicação.
 * @type {import('react').Context<Object>}
 */
export const AuthContext = createContext({});

/**
 * Verifica se os dados cadastrais mínimos da empresa estão preenchidos.
 *
 * @param {Object|null} empresa - Documento da empresa no Firestore.
 * @returns {boolean} `true` quando o cadastro é considerado completo ou não há empresa carregada.
 */
function verificarCadastroEmpresaCompleto(empresa) {
  if (!empresa) return true;
  if (empresa.cadastroCompleto === true) return true;
  return Boolean(empresa.cnpj && empresa.formaPagamento);
}

/**
 * Provedor de estado de autenticação, perfil do usuário e empresa ativa.
 *
 * @param {Object} props - Propriedades do provedor.
 * @param {import('react').ReactNode} props.children - Componentes filhos da aplicação.
 * @returns {JSX.Element}
 */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [dadosUsuario, setDadosUsuario] = useState(null);
  const [dadosEmpresa, setDadosEmpresa] = useState(null);
  const [estadoEmpresa, setEstadoEmpresa] = useState({
    empresaId: '',
    loaded: false,
    exists: false,
    error: false,
  });
  const [superAdminClaim, setSuperAdminClaim] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [authReady, setAuthReady] = useState(false);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profileError, setProfileError] = useState(false);
  const [claimsLoading, setClaimsLoading] = useState(false);
  const [pendingSignup, setPendingSignup] = useState(false);
  const [profileAttempt, setProfileAttempt] = useState(0);
  const [empresaAttempt, setEmpresaAttempt] = useState(0);
  const [onboardingStatus, setOnboardingStatus] = useState(null);
  const [onboardingLoading, setOnboardingLoading] = useState(false);
  const [onboardingError, setOnboardingError] = useState(false);
  const [onboardingAttempt, setOnboardingAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let authEventId = 0;
    let currentUid = null;

    const unsubscribeAuth = onIdTokenChanged(auth, async (usuario) => {
      if (!active) return;
      const currentEventId = ++authEventId;
      const nextUid = usuario?.uid || null;
      const identidadeAlterada = nextUid !== currentUid;
      currentUid = nextUid;

      setUser(usuario);
      setAuthLoading(false);

      if (!usuario) {
        setDadosUsuario(null);
        setDadosEmpresa(null);
        setEstadoEmpresa({ empresaId: '', loaded: true, exists: false, error: false });
        setSuperAdminClaim(false);
        setPendingSignup(false);
        setProfileLoaded(true);
        setProfileError(false);
        setClaimsLoading(false);
        setOnboardingStatus(null);
        setOnboardingLoading(false);
        setOnboardingError(false);
        return;
      }

      if (identidadeAlterada) {
        setDadosUsuario(null);
        setDadosEmpresa(null);
        setEstadoEmpresa({ empresaId: '', loaded: false, exists: false, error: false });
        setSuperAdminClaim(false);
        setPendingSignup(Boolean(obterCadastroPendente(usuario.uid)));
        setProfileLoaded(false);
        setProfileError(false);
        setOnboardingStatus(null);
        setOnboardingError(false);
      }
      setClaimsLoading(true);

      try {
        const tokenResult = await usuario.getIdTokenResult();
        if (active && currentEventId === authEventId) {
          setSuperAdminClaim(tokenResult.claims?.superAdmin === true);
        }
      } catch (error) {
        console.error('Erro ao atualizar token de autenticação:', error);
        if (active && currentEventId === authEventId) setSuperAdminClaim(false);
      } finally {
        if (active && currentEventId === authEventId) setClaimsLoading(false);
      }
    });

    return () => {
      active = false;
      unsubscribeAuth();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const ready = typeof auth.authStateReady === 'function'
      ? auth.authStateReady()
      : Promise.resolve();
    ready.catch(() => undefined).finally(() => {
      if (active) setAuthReady(true);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const uid = user?.uid || '';
    const controller = new AbortController();
    if (!uid || !authReady) {
      return () => {
        active = false;
        controller.abort();
      };
    }

    queueMicrotask(() => {
      if (!active) return;
      setOnboardingLoading(true);
      setOnboardingError(false);
    });
    consultarOnboardingStatus(user, { signal: controller.signal })
      .then((resultado) => {
        if (!active || auth.currentUser !== user) return;
        if (resultado.sucesso) {
          setOnboardingStatus(resultado.estado);
          setOnboardingError(false);
        } else {
          setOnboardingStatus(null);
          setOnboardingError(true);
        }
      })
      .catch((error) => {
        if (!active || auth.currentUser !== user || error?.name === 'AbortError') return;
        setOnboardingStatus(null);
        setOnboardingError(true);
      })
      .finally(() => {
        if (active) setOnboardingLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [user, authReady, onboardingAttempt]);

  useEffect(() => {
    let ativo = true;

    if (!user?.uid) {
      queueMicrotask(() => {
        if (!ativo) return;
        setDadosUsuario(null);
        setDadosEmpresa(null);
      });
      return () => {
        ativo = false;
      };
    }

    const userRef = doc(db, 'usuarios', user.uid);

    const unsubscribeUser = onSnapshot(
      userRef,
      (snapshot) => {
        if (!ativo) return;
        if (snapshot.exists()) {
          const data = snapshot.data();
          setDadosUsuario({
            ...data,
            id: snapshot.id,
          });
        } else {
          console.warn('Documento do usuário não encontrado no Firestore.');
          setDadosUsuario(null);
          setDadosEmpresa(null);
        }
        setProfileError(false);
        setProfileLoaded(true);
      },
      (error) => {
        if (!ativo) return;
        console.error('Erro ao buscar usuário:', error.message);
        setDadosUsuario(null);
        setDadosEmpresa(null);
        setProfileError(true);
        setProfileLoaded(true);
      }
    );

    return () => {
      ativo = false;
      unsubscribeUser();
    };
  }, [user?.uid, profileAttempt]);

  useEffect(() => {
    let ativo = true;
    const empresaId = typeof dadosUsuario?.empresaId === 'string'
      ? dadosUsuario.empresaId.trim()
      : '';

    if (!empresaId || dadosUsuario?.ativo !== true || superAdminClaim) {
      queueMicrotask(() => {
        if (ativo) {
          setDadosEmpresa(null);
          setEstadoEmpresa({ empresaId, loaded: true, exists: false, error: false });
        }
      });
      return () => {
        ativo = false;
      };
    }

    queueMicrotask(() => {
      if (ativo) setDadosEmpresa(null);
    });
    const empresaRef = doc(db, 'empresas', empresaId);

    const unsubscribeEmpresa = onSnapshot(
      empresaRef,
      (snapshot) => {
        if (!ativo) return;
        if (snapshot.exists()) {
          setDadosEmpresa({ id: snapshot.id, ...snapshot.data() });
        } else {
          setDadosEmpresa(null);
        }
        setEstadoEmpresa({ empresaId, loaded: true, exists: snapshot.exists(), error: false });
      },
      (error) => {
        if (!ativo) return;
        console.error('Erro ao buscar empresa:', error.message);
        setDadosEmpresa(null);
        setEstadoEmpresa({ empresaId, loaded: true, exists: false, error: true });
      }
    );

    return () => {
      ativo = false;
      unsubscribeEmpresa();
    };
  }, [dadosUsuario?.empresaId, dadosUsuario?.ativo, superAdminClaim, empresaAttempt]);

  const retryProfile = useCallback(() => {
    setProfileError(false);
    setProfileLoaded(false);
    setProfileAttempt((attempt) => attempt + 1);
    setEmpresaAttempt((attempt) => attempt + 1);
    setEstadoEmpresa((estado) => ({ ...estado, loaded: false, error: false }));
  }, []);

  const refreshOnboardingStatus = useCallback(() => {
    setOnboardingAttempt((attempt) => attempt + 1);
  }, []);

  /**
   * Encerra a sessão no Firebase Auth e exibe feedback apropriado ao usuário.
   *
   * @async
   * @param {boolean} [isInatividade=false] - Indica se o logout ocorreu por expiração de inatividade.
   * @returns {Promise<void>}
   */
  const handleLogout = useCallback(async (isInatividade = false) => {
    try {
      await signOut(auth);
      setDadosUsuario(null);
      setDadosEmpresa(null);
      setSuperAdminClaim(false);
      setPendingSignup(false);

      if (isInatividade) {
        toast.error('Sua sessão expirou por inatividade. Faça login novamente.', {
          duration: 5000,
        });
      } else {
        toast.success('Você saiu da conta.');
      }
    } catch (error) {
      console.error('Erro ao fazer logout:', error);
    }
  }, []);

  useInactivityLogout(() => handleLogout(true), TEMPO_INATIVIDADE_MS);

  const cadastroEmpresaCompleto = useMemo(
    () => verificarCadastroEmpresaCompleto(dadosEmpresa),
    [dadosEmpresa]
  );

  const authStatus = resolverEstadoSessao({
    user,
    profile: dadosUsuario,
    superAdminClaim,
    pendingSignup,
    profileLoaded: !authLoading && profileLoaded && !claimsLoading,
    profileError,
    empresaIdCarregada: estadoEmpresa.empresaId,
    empresaLoaded: estadoEmpresa.loaded,
    empresaExists: estadoEmpresa.exists,
    empresaError: estadoEmpresa.error,
  });
  const loading = authLoading || !authReady || authStatus === 'loading';
  const isSuperAdmin = authStatus === 'authenticated' && superAdminClaim;

  return (
    <AuthContext.Provider
      value={{
        user,
        dadosUsuario,
        dadosEmpresa,
        cadastroEmpresaCompleto,
        isSuperAdmin,
        loading,
        authReady,
        authStatus,
        profileError,
        pendingSignup,
        retryProfile,
        onboardingStatus,
        onboardingLoading,
        onboardingError,
        refreshOnboardingStatus,
        handleLogout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
