/* eslint-disable react-refresh/only-export-components */
import { createContext, useState, useEffect, useMemo } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth, db } from '@/firebase-config';
import { doc, onSnapshot } from 'firebase/firestore';
import { useInactivityLogout } from '@/hooks/useInactivityLogout';
import toast from 'react-hot-toast';

export const AuthContext = createContext({});

function verificarCadastroEmpresaCompleto(empresa) {
  if (!empresa) return true;
  if (empresa.cadastroCompleto === true) return true;
  return Boolean(empresa.cnpj && empresa.formaPagamento);
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [dadosUsuario, setDadosUsuario] = useState(null);
  const [dadosEmpresa, setDadosEmpresa] = useState(null);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [loading, setLoading] = useState(true);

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

  useEffect(() => {
    if (!user) return;

    const userRef = doc(db, 'usuarios', user.uid);
    let unsubscribeUser = null;

    const timeoutId = setTimeout(() => {
      unsubscribeUser = onSnapshot(
        userRef,
        (snapshot) => {
          if (snapshot.exists()) {
            setDadosUsuario({ id: snapshot.id, ...snapshot.data() });
          } else {
            console.warn('Documento do usuário não encontrado no Firestore.');
            setDadosUsuario(null);
          }
          setLoading(false);
        },
        (error) => {
          console.error('Erro ao buscar usuário:', error.message);
          setLoading(false);
        }
      );
    }, 500);

    return () => {
      clearTimeout(timeoutId);
      if (unsubscribeUser) unsubscribeUser();
    };
  }, [user]);

  useEffect(() => {
    if (!dadosUsuario?.empresaId) return;

    const empresaRef = doc(db, 'empresas', dadosUsuario.empresaId);
    const unsubscribeEmpresa = onSnapshot(
      empresaRef,
      (snapshot) => {
        if (snapshot.exists()) {
          setDadosEmpresa({ id: snapshot.id, ...snapshot.data() });
        }
      },
      (error) => {
        console.error('Erro ao buscar empresa:', error.message);
      }
    );

    return () => unsubscribeEmpresa();
  }, [dadosUsuario?.empresaId]);

  const handleLogout = async (isInatividade = false) => {
    try {
      await signOut(auth);
      setIsSuperAdmin(false);
      if (isInatividade) {
        toast.error('Sua sessão expirou por inatividade. Faça login novamente.', { duration: 5000 });
      } else {
        toast.success('Você saiu da conta.');
      }
    } catch (error) {
      console.error('Erro ao fazer logout:', error);
    }
  };

  useInactivityLogout(() => handleLogout(true), 30 * 60 * 1000);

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