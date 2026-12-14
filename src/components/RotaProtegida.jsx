import { Fragment } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';

function AreaRoot({ handleLogout }) {
    const { pathname } = useLocation();
    if (pathname !== '/app' && pathname !== '/app/') return <Navigate to="/app" replace />;

    return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center dark:bg-slate-950 dark:text-white">
            <h1 className="text-2xl font-semibold">Administração global</h1>
            <p>Esta conta ROOT não está vinculada a uma empresa.</p>
            <button type="button" onClick={() => handleLogout()} className="rounded bg-emerald-700 px-4 py-2 text-white">
                Sair
            </button>
        </main>
    );
}

export default function RotaProtegida({ children }) {
    const {
        user,
        dadosUsuario,
        isSuperAdmin,
        loading,
        authStatus,
        pendingSignup,
        retryProfile,
        handleLogout,
    } = useAuth();

    if (loading) {
        return (
            <div className="flex h-screen items-center justify-center text-sm text-slate-500">
                Carregando sessão...
            </div>
        );
    }

    if (!user || authStatus === 'unauthenticated') {
        return <Navigate to="/" replace />;
    }

    if (authStatus === 'error') {
        return (
            <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center text-slate-600">
                <p>Não foi possível validar seu perfil. Verifique sua conexão e tente novamente.</p>
                <button type="button" onClick={retryProfile} className="rounded bg-emerald-600 px-4 py-2 text-white">
                    Tentar novamente
                </button>
            </div>
        );
    }

    if (authStatus === 'inactive') {
        return <Navigate to="/conta-bloqueada" replace />;
    }

    if (authStatus === 'pending_verification' || authStatus === 'pending_provisioning') {
        if (pendingSignup) return <Navigate to="/cadastro?retomar=1" replace />;
        return (
            <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center text-slate-600">
                <p>O cadastro desta conta ainda não foi concluído. Os dados necessários para retomá-lo não estão disponíveis neste navegador. Entre em contato com o suporte antes de iniciar outro cadastro.</p>
                <button type="button" onClick={() => handleLogout()} className="rounded border border-slate-300 px-4 py-2">
                    Sair
                </button>
            </div>
        );
    }

    if (authStatus !== 'authenticated' || (!isSuperAdmin && !dadosUsuario?.empresaId)) {
        return (
            <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center text-slate-600">
                <p>O perfil desta conta está incompleto ou inconsistente. O acesso empresarial foi bloqueado. Entre em contato com o suporte.</p>
                <button type="button" onClick={() => handleLogout()} className="rounded border border-slate-300 px-4 py-2">
                    Sair
                </button>
            </div>
        );
    }

    // O layout empresarial e suas rotas só montam no escopo da sessão atual.
    if (isSuperAdmin) return <AreaRoot handleLogout={handleLogout} />;
    return <Fragment key={JSON.stringify([user.uid, dadosUsuario.empresaId])}>{children}</Fragment>;
}
