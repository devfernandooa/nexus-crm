import { useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '@/firebase-config';
import { X, LifeBuoy, Send } from 'lucide-react';
import toast from 'react-hot-toast';

const MODULOS_CHAMADO = [
    { value: 'primeiros-passos', label: 'Primeiros Passos / Conta' },
    { value: 'contatos', label: 'Contatos e Leads' },
    { value: 'negocios', label: 'Negócios e Funil (Kanban)' },
    { value: 'relatorios', label: 'Relatórios e Exportação' },
    { value: 'catalogo', label: 'Produtos e Serviços' },
    { value: 'equipe', label: 'Equipe e Permissões' },
    { value: 'integracoes', label: 'Integrações / Outros' },
];

const PRIORIDADES_CHAMADO = [
    { value: 'baixa', label: 'Baixa' },
    { value: 'media', label: 'Média' },
    { value: 'alta', label: 'Alta' },
];

export default function ModalAbrirChamado({ aberto, onClose, dadosUsuario, onChamadoCriado }) {
    const [assunto, setAssunto] = useState('');
    const [modulo, setModulo] = useState('negocios');
    const [prioridade, setPrioridade] = useState('media');
    const [descricao, setDescricao] = useState('');
    const [salvando, setSalvando] = useState(false);

    if (!aberto) return null;

    async function handleSubmit(e) {
        e.preventDefault();

        const assuntoLimpo = assunto.trim();
        const descricaoLimpa = descricao.trim();

        if (!assuntoLimpo || !descricaoLimpa) {
            toast.error('Preencha o assunto e a descrição do chamado.');
            return;
        }

        if (!dadosUsuario?.empresaId || !(dadosUsuario?.uid || dadosUsuario?.id)) {
            toast.error('Sessão de usuário ou empresa não identificada.');
            return;
        }

        setSalvando(true);
        try {
            const usuarioId = dadosUsuario.uid || dadosUsuario.id;
            const novoChamado = {
                empresaId: dadosUsuario.empresaId,
                usuarioId,
                usuarioNome: dadosUsuario.nome || dadosUsuario.email?.split('@')[0] || 'Usuário',
                usuarioEmail: dadosUsuario.email || '',
                usuarioRole: String(dadosUsuario.role || 'vendedor').toLowerCase(),
                assunto: assuntoLimpo,
                modulo,
                prioridade,
                descricao: descricaoLimpa,
                status: 'aberto',
                respostaSuporte: '',
                dataCriacao: serverTimestamp(),
                atualizadoEm: serverTimestamp(),
            };

            const docRef = await addDoc(collection(db, 'chamados'), novoChamado);
            toast.success('Chamado aberto com sucesso!');
            setAssunto('');
            setModulo('negocios');
            setPrioridade('media');
            setDescricao('');
            onChamadoCriado?.({ id: docRef.id, ...novoChamado });
            onClose?.();
        } catch (error) {
            console.error('Erro ao abrir chamado:', error);
            toast.error(error.message || 'Não foi possível abrir o chamado.');
        } finally {
            setSalvando(false);
        }
    }

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-4">
            <div className="w-full max-w-lg bg-white dark:bg-[#0b192c] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden text-left">
                <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                            <LifeBuoy size={18} />
                        </div>
                        <div>
                            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                                Abrir Chamado de Suporte
                            </h2>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                Descreva o problema ou solicitação para acompanhamento da equipe.
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Fechar modal"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                        <X size={18} />
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
                    <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Assunto *
                        </label>
                        <input
                            type="text"
                            value={assunto}
                            onChange={(e) => setAssunto(e.target.value)}
                            placeholder="Ex.: Dúvida no filtro de período dos relatórios"
                            className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                                Módulo
                            </label>
                            <select
                                value={modulo}
                                onChange={(e) => setModulo(e.target.value)}
                                className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            >
                                {MODULOS_CHAMADO.map((m) => (
                                    <option key={m.value} value={m.value}>
                                        {m.label}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div>
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                                Prioridade
                            </label>
                            <select
                                value={prioridade}
                                onChange={(e) => setPrioridade(e.target.value)}
                                className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            >
                                {PRIORIDADES_CHAMADO.map((p) => (
                                    <option key={p.value} value={p.value}>
                                        {p.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            Descrição detalhada *
                        </label>
                        <textarea
                            rows={4}
                            value={descricao}
                            onChange={(e) => setDescricao(e.target.value)}
                            placeholder="Informe o que aconteceu, em qual tela ocorreu e o resultado esperado..."
                            className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none"
                        />
                    </div>

                    <div className="pt-2 flex items-center justify-end gap-2">
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={salvando}
                            className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 transition-colors"
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            disabled={salvando}
                            className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-white dark:text-slate-950 bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
                        >
                            <Send size={14} />
                            {salvando ? 'Enviando...' : 'Enviar Chamado'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}