import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';

export default function RotaProtegida({ children }) {
    const { user, dadosUsuario, loading } = useAuth();
    const location = useLocation();

    if (loading) {
        return (
            <div className="flex h-screen items-center justify-center text-sm text-slate-500">
                Carregando sessão...
            </div>
        );
    }

    if (!user) {
        return <Navigate to="/" replace />;
    }

    // Se o documento do usuário já carregou e está explicitamente inativo
    if (dadosUsuario && dadosUsuario.ativo === false && location.pathname !== '/conta-bloqueada') {
        return <Navigate to="/conta-bloqueada" replace />;
    }

    return children;
}