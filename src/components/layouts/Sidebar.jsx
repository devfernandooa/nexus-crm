/**
 * @fileoverview Barra lateral de navegação principal (Sidebar) do Nexus Hub.
 *
 * Responsabilidades:
 * - Exibir identidade da marca, componente de notificações e cartão do usuário autenticado.
 * - Disponibilizar navegação principal, submenu expansível de Contatos e seção de Sistema
 *   (incluindo Auditoria, Gestão de Equipe e Configurações para administradores).
 * - Permitir edição rápida de perfil, encerramento de sessão e aplicação de nova versão.
 *
 * @module components/Sidebar
 */

import { useVersionCheck } from '@/hooks/useVersionCheck';
import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import {
  LayoutDashboard,
  Users,
  Briefcase,
  BarChart3,
  Settings,
  ChevronDown,
  ChevronRight,
  LogOut,
  UserCircle,
  CheckSquare,
  Package,
  Pencil,
  Building,
  Shield,
  ShieldCheck,
  HelpCircle,
  LifeBuoy,
} from 'lucide-react';
import { signOut } from 'firebase/auth';
import { auth } from '@/firebase-config';
import ConfirmModal from '@/components/ui/ConfirmModal';
import Modal from '@/components/ui/Modal';
import toast from 'react-hot-toast';
import { atualizarPerfilUsuario } from '@/services/usuarioService';
import NotificacoesLeads from '@/components/NotificacoesLeads';

/**
 * Componente de barra lateral fixa/drawer do painel autenticado.
 *
 * @param {Object} props
 * @param {() => void} [props.onClose] - Callback opcional para fechar o drawer em telas mobile.
 * @returns {JSX.Element}
 */
export default function Sidebar({ onClose }) {
  const { user, dadosUsuario, dadosEmpresa } = useAuth();
  const [contatosAberto, setContatosAberto] = useState(false);
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false);
  const [isPerfilModalOpen, setIsPerfilModalOpen] = useState(false);
  const [nomePerfil, setNomePerfil] = useState('');
  const [salvandoPerfil, setSalvandoPerfil] = useState(false);

  const isAdmin = ['admin', 'administrador'].includes(
    String(dadosUsuario?.role || dadosUsuario?.cargo || dadosUsuario?.perfil || '')
      .trim()
      .toLowerCase()
  );

  /**
   * Abre o modal de edição do nome do perfil com o valor atual do usuário.
   */
  function abrirModalPerfil() {
    setNomePerfil(dadosUsuario?.nome || '');
    setIsPerfilModalOpen(true);
  }

  /**
   * Persiste alterações do perfil do usuário autenticado e recarrega a interface em caso de sucesso.
   *
   * @async
   * @param {import('react').FormEvent<HTMLFormElement>} e
   * @returns {Promise<void>}
   */
  async function handleSalvarPerfil(e) {
    e.preventDefault();
    setSalvandoPerfil(true);
    const resultado = await atualizarPerfilUsuario(user.uid, { nome: nomePerfil });
    if (resultado.sucesso) {
      toast.success('Perfil atualizado!');
      setIsPerfilModalOpen(false);
      setTimeout(() => window.location.reload(), 1000);
    } else {
      toast.error('Erro ao atualizar perfil.');
    }
    setSalvandoPerfil(false);
  }

  /**
   * Encerra a sessão ativa no Firebase Auth e fecha o drawer quando aplicável.
   *
   * @async
   * @returns {Promise<void>}
   */
  async function confirmarLogout() {
    await signOut(auth);
    setIsLogoutConfirmOpen(false);
    if (onClose) onClose();
  }

  const linkClass = ({ isActive }) =>
    `group flex items-center px-3 py-2 rounded-xl text-[14px] font-medium border transition-all duration-150 ${
      isActive
        ? 'bg-emerald-50/95 text-emerald-700 font-semibold border-emerald-200/90 shadow-2xs dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
        : 'border-transparent text-slate-600 hover:bg-slate-100/90 hover:text-slate-900 hover:translate-x-0.5 dark:text-slate-300 dark:hover:bg-slate-800/75 dark:hover:text-white'
    }`;

  const subLinkClass = ({ isActive }) =>
    `block px-3 py-1.5 rounded-lg text-[13px] font-medium transition-all duration-150 ${
      isActive
        ? 'text-emerald-700 font-semibold bg-emerald-50/90 dark:text-emerald-300 dark:bg-emerald-500/12'
        : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100/75 hover:translate-x-0.5 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800/50'
    }`;

  const { versaoAtual, novaVersao, aplicarAtualizacao } = useVersionCheck();

  return (
    <>
      <aside className="h-full w-64 lg:w-72 max-w-[85vw] flex-shrink-0 bg-white dark:bg-[#0b192c] border-r border-slate-200/90 dark:border-slate-800/90 flex flex-col text-left select-none shadow-2xs">
        {/* Logo */}
        <div className="flex items-center justify-between gap-2 px-4 h-16 border-b border-slate-200/80 dark:border-slate-800/90">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 bg-gradient-to-br from-emerald-500 to-emerald-700 dark:from-emerald-400 dark:to-emerald-600 rounded-xl flex items-center justify-center text-white dark:text-slate-950 font-extrabold text-lg shrink-0 shadow-xs">
              N
            </div>

            <span className="text-[19px] font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap truncate">
              Nexus <span className="text-emerald-600 dark:text-emerald-400">Hub</span>
            </span>
          </div>

          <NotificacoesLeads />
        </div>

        {/* Card do Usuário */}
        <div className="px-3.5 py-3 border-b border-slate-200/80 dark:border-slate-800/90 bg-slate-50/75 dark:bg-slate-900/50">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full bg-emerald-100/90 text-emerald-700 border border-emerald-200/70 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/25 flex items-center justify-center shrink-0">
                <UserCircle size={20} />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[14px] font-bold text-slate-900 dark:text-white truncate leading-tight">
                  {dadosUsuario?.nome || user?.email?.split('@')[0]}
                </span>
                <span className="text-[12px] text-slate-500 dark:text-slate-400 truncate leading-tight mt-0.5">
                  {user?.email}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={abrirModalPerfil}
                className="p-1.5 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors rounded-lg hover:bg-white dark:hover:bg-slate-800"
                title="Editar Perfil"
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                onClick={() => setIsLogoutConfirmOpen(true)}
                className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors rounded-lg hover:bg-white dark:hover:bg-slate-800"
                title="Sair"
              >
                <LogOut size={14} />
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
            <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider flex items-center gap-1 shrink-0">
              <Shield size={11} /> {dadosUsuario?.role || 'Admin'}
            </span>
            <span
              className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1"
              title={dadosEmpresa?.nome}
            >
              <Building size={11} className="shrink-0" /> {dadosEmpresa?.nome || 'Minha Empresa'}
            </span>
          </div>
        </div>

        {/* Navegação */}
        <nav className="flex-1 px-2.5 py-3 space-y-1 overflow-y-auto scrollbar-thin">
          <NavLink to="/app" end className={linkClass} onClick={onClose}>
            <LayoutDashboard
              size={17}
              className="shrink-0 opacity-85 group-hover:opacity-100 group-hover:scale-105 transition-transform"
            />
            <span className="ml-3 truncate">Dashboard</span>
          </NavLink>

          <NavLink to="/app/relatorios" className={linkClass} onClick={onClose}>
            <BarChart3
              size={17}
              className="shrink-0 opacity-85 group-hover:opacity-100 group-hover:scale-105 transition-transform"
            />
            <span className="ml-3 truncate">Relatórios</span>
          </NavLink>

          {/* Contatos */}
          <div>
            <button
              type="button"
              onClick={() => setContatosAberto((prev) => !prev)}
              aria-expanded={contatosAberto}
              className="group w-full flex items-center justify-between px-3 py-2 rounded-xl text-[14px] font-medium text-slate-600 hover:bg-slate-100/90 hover:text-slate-900 hover:translate-x-0.5 dark:text-slate-300 dark:hover:bg-slate-800/75 dark:hover:text-white transition-all duration-150"
            >
              <div className="flex items-center min-w-0">
                <Users
                  size={17}
                  className="shrink-0 opacity-85 group-hover:opacity-100 group-hover:scale-105 transition-transform"
                />
                <span className="ml-3 truncate">Contatos</span>
              </div>
              {contatosAberto ? (
                <ChevronDown size={15} className="shrink-0 text-slate-400 transition-transform" />
              ) : (
                <ChevronRight size={15} className="shrink-0 text-slate-400 transition-transform" />
              )}
            </button>
            {contatosAberto && (
              <div className="pl-7 pr-1 mt-1 space-y-0.5 border-l-2 border-emerald-500/25 dark:border-emerald-400/25 ml-4">
                <NavLink
                  to="/app/contatos?tipo=leads"
                  className={subLinkClass}
                  onClick={onClose}
                >
                  Leads
                </NavLink>
                <NavLink
                  to="/app/contatos?tipo=clientes"
                  className={subLinkClass}
                  onClick={onClose}
                >
                  Clientes
                </NavLink>
              </div>
            )}
          </div>

          <NavLink to="/app/negocios" className={linkClass} onClick={onClose}>
            <Briefcase
              size={17}
              className="shrink-0 opacity-85 group-hover:opacity-100 group-hover:scale-105 transition-transform"
            />
            <span className="ml-3 truncate">Negócios</span>
          </NavLink>

          <NavLink to="/app/tarefas" className={linkClass} onClick={onClose}>
            <CheckSquare
              size={17}
              className="shrink-0 opacity-85 group-hover:opacity-100 group-hover:scale-105 transition-transform"
            />
            <span className="ml-3 truncate">Tarefas</span>
          </NavLink>

          <NavLink to="/app/produtos" className={linkClass} onClick={onClose}>
            <Package
              size={17}
              className="shrink-0 opacity-85 group-hover:opacity-100 group-hover:scale-105 transition-transform"
            />
            <span className="ml-3 truncate">Produtos / Serviços</span>
          </NavLink>

          {/* Separador de Sistema */}
          <div className="pt-3 pb-1.5 border-t border-slate-200/80 dark:border-slate-800/90 mt-3">
            <p className="px-3 text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">
              Sistema
            </p>
          </div>

          {isAdmin && (
            <>
              <NavLink to="/app/auditoria" className={linkClass} onClick={onClose}>
                <ShieldCheck
                  size={17}
                  className="shrink-0 opacity-85 group-hover:opacity-100 group-hover:scale-105 transition-transform"
                />
                <span className="ml-3 truncate">Auditoria</span>
              </NavLink>

              <NavLink to="/app/equipe" className={linkClass} onClick={onClose}>
                <Users
                  size={17}
                  className="shrink-0 opacity-85 group-hover:opacity-100 group-hover:scale-105 transition-transform"
                />
                <span className="ml-3 truncate">Gestão de Equipe</span>
              </NavLink>

              <NavLink to="/app/configuracoes" className={linkClass} onClick={onClose}>
                <Settings
                  size={17}
                  className="shrink-0 opacity-85 group-hover:opacity-100 group-hover:scale-105 transition-transform"
                />
                <span className="ml-3 truncate">Configurações</span>
              </NavLink>
            </>
          )}

          <NavLink to="/app/central-de-ajuda" className={linkClass} onClick={onClose}>
            <HelpCircle
              size={17}
              className="shrink-0 opacity-85 group-hover:opacity-100 group-hover:scale-105 transition-transform"
            />
            <span className="ml-3 truncate">Central de Ajuda</span>
          </NavLink>

          <NavLink to="/app/chamados" className={linkClass} onClick={onClose}>
            <LifeBuoy
              size={17}
              className="shrink-0 opacity-85 group-hover:opacity-100 group-hover:scale-105 transition-transform"
            />
            <span className="ml-3 truncate">Chamados</span>
          </NavLink>
        </nav>

        <div className="px-3.5 py-2 text-[11px] text-slate-400 dark:text-slate-500 flex items-center justify-between border-t border-slate-100 dark:border-slate-800/70">
          <span>Inatividade</span>
          <span className="font-semibold text-emerald-700 dark:text-emerald-400">30 min</span>
        </div>

        <div className="px-3 py-2.5 border-t border-slate-200/80 dark:border-slate-800/90 bg-slate-50/50 dark:bg-slate-900/35">
          <p className="text-[12px] text-slate-500 dark:text-slate-400 font-medium tracking-wide text-center">
            Versão {versaoAtual} • Pro
          </p>

          {novaVersao && (
            <button
              type="button"
              onClick={aplicarAtualizacao}
              className="mt-1.5 w-full text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 border border-emerald-200/80 dark:border-emerald-500/30 rounded-lg py-1.5 px-2 transition-colors"
            >
              Atualizar para v{novaVersao.version}
            </button>
          )}
        </div>
      </aside>

      {/* Modais */}
      <ConfirmModal
        isOpen={isLogoutConfirmOpen}
        onClose={() => setIsLogoutConfirmOpen(false)}
        onConfirm={confirmarLogout}
        title="Sair do Nexus Hub"
        message="Tem certeza que deseja encerrar sua sessão? Você precisará fazer login novamente para acessar o sistema."
        confirmText="Sim, sair"
      />

      <Modal
        isOpen={isPerfilModalOpen}
        onClose={() => setIsPerfilModalOpen(false)}
        title="Editar Perfil"
        icon={<Pencil size={18} />}
      >
        <form onSubmit={handleSalvarPerfil} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Nome Completo
            </label>
            <input
              type="text"
              value={nomePerfil}
              onChange={(e) => setNomePerfil(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 dark:bg-slate-800 dark:border-slate-700 dark:text-white"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              E-mail (Não editável)
            </label>
            <input
              type="email"
              value={user?.email || ''}
              disabled
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-slate-100 dark:bg-slate-800/50 dark:border-slate-700 dark:text-slate-400 cursor-not-allowed"
            />
          </div>
          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800 mt-4">
            <button
              type="button"
              onClick={() => setIsPerfilModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={salvandoPerfil}
              className="px-4 py-2 text-sm bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 rounded-lg font-semibold transition-colors"
            >
              {salvandoPerfil ? 'Salvando...' : 'Salvar Alterações'}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}