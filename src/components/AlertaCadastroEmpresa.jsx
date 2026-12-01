import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { AlertTriangle, ArrowRight } from 'lucide-react';

export default function AlertaCadastroEmpresa() {
  const { cadastroEmpresaCompleto, dadosUsuario } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  if (!dadosUsuario?.empresaId || cadastroEmpresaCompleto) return null;

  const jaEstaEmConfiguracoes = location.pathname.includes('configuracoes');

  function irParaConclusao() {
    navigate('/configuracoes?aba=empresa&concluir=1', {
      state: { aba: 'empresa', concluirCadastro: true },
    });
  }

  return (
    <div
      role="alert"
      className="w-full bg-amber-50 dark:bg-amber-500/10 border-b border-amber-200 dark:border-amber-500/30 px-4 sm:px-6 lg:px-7 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-amber-950 dark:text-amber-200"
    >
      <div className="flex items-start sm:items-center gap-2.5 text-xs sm:text-sm">
        <AlertTriangle size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
        <p>
          <strong className="font-semibold">Cadastro da empresa incompleto:</strong>{' '}
          conclua os dados cadastrais (CNPJ, endereço, contato, redes sociais) e informe uma forma de
          pagamento (<strong>PIX</strong>, <strong>Crédito</strong> ou <strong>Boleto</strong>) para
          continuar utilizando o Nexus.
        </p>
      </div>

      {!jaEstaEmConfiguracoes && (
        <button
          type="button"
          onClick={irParaConclusao}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white shrink-0 transition-colors"
        >
          Concluir Cadastro <ArrowRight size={14} />
        </button>
      )}
    </div>
  );
}