import { Navigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';

export default function RotaProtegida({ children }) {
    const {
        user,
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

    if (authStatus !== 'authenticated') {
        return (
            <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center text-slate-600">
                <p>O perfil desta conta está incompleto ou inconsistente. O acesso empresarial foi bloqueado. Entre em contato com o suporte.</p>
                <button type="button" onClick={() => handleLogout()} className="rounded border border-slate-300 px-4 py-2">
                    Sair
                </button>
            </div>
        );
    }

    return children;
}
