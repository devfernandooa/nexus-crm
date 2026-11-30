import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import ModalContaBloqueada from '@/components/auth/ModalContaBloqueada';

export default function ContaBloqueada() {
    const { user, dadosUsuario, loading, handleLogout } = useAuth();
    const navigate = useNavigate();

    useEffect(() => {
        if (loading) return;
        if (!user) {
            navigate('/', { replace: true });
            return;
        }
        if (dadosUsuario && dadosUsuario.ativo !== false) {
            navigate('/app', { replace: true });
        }
    }, [user, dadosUsuario, loading, navigate]);

    return (
        <div className="min-h-screen bg-slate-100 dark:bg-slate-950">
            <ModalContaBloqueada
                isOpen={true}
                dadosUsuario={dadosUsuario}
                onLogout={handleLogout}
            />
        </div>
    );
}