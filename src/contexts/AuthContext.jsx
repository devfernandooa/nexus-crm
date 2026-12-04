/**
 * @fileoverview Contexto global de autenticação, perfil de usuário (`usuarios`)
 * e dados da empresa (`empresas`) no Nexus CRM via Firebase Auth e Firestore.
 *
 * @module contexts/AuthContext
 */

/* eslint-disable react-refresh/only-export-components */
import { createContext, useState, useEffect, useMemo, useCallback } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { auth, db } from '@/firebase-config';
import { useInactivityLogout } from '@/hooks/useInactivityLogout';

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
 * @param {Object} props
 * @param {import('react').ReactNode} props.children - Componentes filhos da aplicação.
 * @returns {JSX.Element}
 */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [dadosUsuario, setDadosUsuario] = useState(null);
  const [dadosEmpresa, setDadosEmpresa] = useState(null);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

  // Escuta mudanças no estado de autenticação do Firebase Auth e atualiza custom claims
  useEffect(() => {
    let active = true;

    const unsubscribeAuth = onAuthStateChanged(auth, async (usuario) => {
      if (!active) return;

      setUser(usuario);

      if (!usuario) {
        setDadosUsuario(null);
        setDadosEmpresa(null);
        setIsSuperAdmin(false);
        setLoading(false);
        return;
      }

      setLoading(true);

      try {
        const tokenResult = await usuario.getIdTokenResult(true);
        if (active) {
          setIsSuperAdmin(Boolean(tokenResult.claims?.superAdmin));
        }
      } catch (error) {
        console.error('Erro ao atualizar token de autenticação:', error);
        if (active) {
          setIsSuperAdmin(false);
        }
      }
    });

    return () => {
      active = false;
      unsubscribeAuth();
    };
  }, []);

  // Escuta em tempo real o documento do usuário autenticado em `usuarios/{uid}`
  useEffect(() => {
    if (!user?.uid) {
      setDadosUsuario(null);
      return;
    }

    const userRef = doc(db, 'usuarios', user.uid);

    const unsubscribeUser = onSnapshot(
      userRef,
      (snapshot) => {
        if (snapshot.exists()) {
          setDadosUsuario({ id: snapshot.id, ...snapshot.data() });
        } else {
          console.warn('Documento do usuário não encontrado no Firestore.');
          setDadosUsuario(null);
          setDadosEmpresa(null);
        }
        setLoading(false);
      },
      (error) => {
        console.error('Erro ao buscar usuário:', error.message);
        setDadosUsuario(null);
        setLoading(false);
      }
    );

    return () => unsubscribeUser();
  }, [user?.uid]);

  // Escuta em tempo real o documento da empresa vinculada a `dadosUsuario.empresaId`
  useEffect(() => {
    const empresaId = dadosUsuario?.empresaId;
    if (!empresaId) {
      setDadosEmpresa(null);
      return;
    }

    const empresaRef = doc(db, 'empresas', empresaId);

    const unsubscribeEmpresa = onSnapshot(
      empresaRef,
      (snapshot) => {
        if (snapshot.exists()) {
          setDadosEmpresa({ id: snapshot.id, ...snapshot.data() });
        } else {
          setDadosEmpresa(null);
        }
      },
      (error) => {
        console.error('Erro ao buscar empresa:', error.message);
      }
    );

    return () => unsubscribeEmpresa();
  }, [dadosUsuario?.empresaId]);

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
      setIsSuperAdmin(false);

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

  if (loading) {
    return <div className="flex h-screen items-center justify-center">Carregando sessão...</div>;
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        dadosUsuario,
        dadosEmpresa,
        cadastroEmpresaCompleto,
        isSuperAdmin,
        loading,
        handleLogout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}