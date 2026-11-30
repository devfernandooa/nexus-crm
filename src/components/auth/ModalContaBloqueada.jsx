import { useState } from 'react';
import { solicitarDesbloqueioConta } from '@/services/equipeService';
import toast from 'react-hot-toast';
import { ShieldAlert, Send, CheckCircle2, LogOut } from 'lucide-react';

export default function ModalContaBloqueada({ isOpen, dadosUsuario, onLogout }) {
    const [mensagem, setMensagem] = useState('');
    const [enviando, setEnviando] = useState(false);
    const [solicitado, setSolicitado] = useState(false);

    if (!isOpen) return null;

    async function handleSolicitar(e) {
        e.preventDefault();
        if (!dadosUsuario?.id || !dadosUsuario?.empresaId) {
            toast.error('Não foi possível identificar os dados da sua conta.');
            return;
        }

        setEnviando(true);
        const res = await solicitarDesbloqueioConta({
            usuarioId: dadosUsuario.id,
            nome: dadosUsuario.nome || '',
            email: dadosUsuario.email || '',
            empresaId: dadosUsuario.empresaId,
            mensagem,
        });

        if (res.sucesso) {
            setSolicitado(true);
            toast.success(
                res.jaPendente
                    ? 'Você já possui uma solicitação de desbloqueio pendente.'
                    : 'Solicitação de desbloqueio enviada para a administração!'
            );
        } else {
            toast.error(res.erro || 'Erro ao enviar solicitação de desbloqueio.');
        }
        setEnviando(false);
    }

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-4">
            <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0b192c] border border-slate-200 dark:border-slate-800 shadow-xl p-6 text-left space-y-4">
                <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/25 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
                        <ShieldAlert size={20} />
                    </div>
                    <div>
                        <h2 className="text-base font-bold text-slate-900 dark:text-white">
                            Conta Inativada
                        </h2>
                        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                            Seu acesso ao <strong>Nexus Hub</strong> foi temporariamente bloqueado pela administração da empresa.
                        </p>
                    </div>
                </div>

                {solicitado ? (
                    <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200">
                        <CheckCircle2 size={18} className="shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                        <p>
                            Sua solicitação de desbloqueio foi registrada. Aguarde a análise do administrador da equipe.
                        </p>
                    </div>
                ) : (
                    <form onSubmit={handleSolicitar} className="space-y-3">
                        <div>
                            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                                Motivo / Observação (opcional)
                            </label>
                            <textarea
                                rows={3}
                                value={mensagem}
                                onChange={(e) => setMensagem(e.target.value)}
                                placeholder="Ex.: Preciso retomar o atendimento aos meus contatos e negócios."
                                className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-all resize-none"
                            />
                        </div>

                        <button
                            type="submit"
                            disabled={enviando}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 disabled:opacity-60 transition-colors"
                        >
                            <Send size={15} />
                            {enviando ? 'Enviando solicitação...' : 'Solicitar desbloqueio'}
                        </button>
                    </form>
                )}

                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                    <button
                        type="button"
                        onClick={() => onLogout?.(false)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                        <LogOut size={15} /> Sair da conta
                    </button>
                </div>
            </div>
        </div>
    );
}