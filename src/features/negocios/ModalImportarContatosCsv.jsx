/**
 * @fileoverview Modal de importação em lote de Contatos via ficheiro CSV no Nexus Hub.
 *
 * Responsabilidades:
 * - Carregar vendedores ativos da empresa para atribuição de responsável padrão.
 * - Ler e parsear ficheiros `.csv`, sugerir mapeamento de colunas e gerar pré-visualização
 *   com deteção de duplicidades e registos incompletos.
 * - Permitir seleção individual/em massa e enviar o lote validado para importação.
 *
 * @module features/negocios/ModalImportarContatosCsv
 */

import { useState, useEffect, useMemo, useRef } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '@/firebase-config';
import Modal from '@/components/ui/Modal';
import {
  CAMPOS_IMPORTACAO_CONTATO,
  parsearConteudoCsv,
  sugerirMapeamentoColunas,
  construirLinhasPreviewCsv,
  baixarModeloCsvContatos,
  formatarTelefoneCsv,
} from '@/utils/importadorContatosCsv';
import toast from 'react-hot-toast';
import {
  Upload,
  FileSpreadsheet,
  Download,
  AlertTriangle,
  CheckCircle2,
  X,
} from 'lucide-react';

/**
 * Modal interativo para importar contatos a partir de um ficheiro CSV.
 *
 * @param {Object} props - Propriedades do modal.
 * @param {boolean} props.isOpen - Controla a visibilidade do modal.
 * @param {() => void} props.onClose - Callback para fechar o modal.
 * @param {Array<Object>} [props.contatosExistentes=[]] - Lista de contatos já cadastrados na empresa.
 * @param {string} props.empresaId - ID da empresa para carregar vendedores.
 * @param {string} [props.uidAtual=''] - UID padrão caso nenhum vendedor seja selecionado.
 * @param {(linhas: Array<Object>, opcoes: {modoDuplicado: string}) => Promise<void>|void} props.onImportarLote - Callback de importação.
 * @returns {JSX.Element}
 */
export default function ModalImportarContatosCsv({
  isOpen,
  onClose,
  contatosExistentes = [],
  empresaId,
  uidAtual = '',
  onImportarLote,
}) {
  const inputFileRef = useRef(null);

  const [vendedores, setVendedores] = useState([]);
  const [nomeArquivo, setNomeArquivo] = useState('');
  const [cabecalhos, setCabecalhos] = useState([]);
  const [linhasBrutas, setLinhasBrutas] = useState([]);
  const [mapeamento, setMapeamento] = useState([]);

  const [statusPadrao, setStatusPadrao] = useState('Novo');
  const [vendedorId, setVendedorId] = useState('');
  const [meioContatoPadrao, setMeioContatoPadrao] = useState('');
  const [modoDuplicado, setModoDuplicado] = useState('ignorar'); // 'ignorar' | 'atualizar'

  const [selecionadosMap, setSelecionadosMap] = useState({});
  const [importando, setImportando] = useState(false);

  useEffect(() => {
    if (!empresaId) return;
    const q = query(collection(db, 'usuarios'), where('empresaId', '==', empresaId));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const lista = snapshot.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
          .filter(
            (u) =>
              u.ativo !== false &&
              ['vendedor', 'admin', 'administrador'].includes(
                String(u.role || u.cargo || u.perfil || '').trim().toLowerCase()
              )
          );
        setVendedores(lista);
      },
      (err) => {
        console.error('Erro ao carregar vendedores na importação CSV:', err);
      }
    );
    return () => unsub();
  }, [empresaId]);

  // Limpa e reinicializa o estado do modal em microtask ao abrir para evitar setState síncrono em efeito
  useEffect(() => {
    if (!isOpen) return;
    let ativo = true;

    queueMicrotask(() => {
      if (!ativo) return;
      setNomeArquivo('');
      setCabecalhos([]);
      setLinhasBrutas([]);
      setMapeamento([]);
      setSelecionadosMap({});
      setStatusPadrao('Novo');
      setVendedorId(uidAtual || '');
      setMeioContatoPadrao('');
      setModoDuplicado('ignorar');
      setImportando(false);
    });

    return () => {
      ativo = false;
    };
  }, [isOpen, uidAtual]);

  const vendedorSelecionado = useMemo(
    () => vendedores.find((v) => v.id === vendedorId || v.uid === vendedorId) || null,
    [vendedores, vendedorId]
  );

  const vendedorNome =
    vendedorSelecionado?.nome ||
    vendedorSelecionado?.displayName ||
    vendedorSelecionado?.email ||
    '';

  const linhasPreview = useMemo(() => {
    if (!cabecalhos.length || !linhasBrutas.length) return [];
    return construirLinhasPreviewCsv({
      cabecalhos,
      linhasBrutas,
      mapeamento,
      contatosExistentes,
      config: {
        statusPadrao,
        meioContatoPadrao,
        vendedorId: vendedorSelecionado
          ? vendedorSelecionado.uid || vendedorSelecionado.id
          : vendedorId || uidAtual || '',
        vendedorNome,
      },
    });
  }, [
    cabecalhos,
    linhasBrutas,
    mapeamento,
    contatosExistentes,
    statusPadrao,
    meioContatoPadrao,
    vendedorSelecionado,
    vendedorId,
    uidAtual,
    vendedorNome,
  ]);

  // Sincroniza a seleção padrão das linhas de pré-visualização via microtask
  useEffect(() => {
    let ativo = true;

    queueMicrotask(() => {
      if (!ativo) return;
      if (!linhasPreview.length) {
        setSelecionadosMap({});
        return;
      }
      setSelecionadosMap((prev) => {
        const proximo = {};
        for (const item of linhasPreview) {
          if (!item.valido) {
            proximo[item.idLinha] = false;
          } else if (Object.prototype.hasOwnProperty.call(prev, item.idLinha)) {
            proximo[item.idLinha] = prev[item.idLinha];
          } else if (item.contatoExistente) {
            proximo[item.idLinha] = modoDuplicado === 'atualizar';
          } else {
            proximo[item.idLinha] = true;
          }
        }
        return proximo;
      });
    });

    return () => {
      ativo = false;
    };
  }, [linhasPreview, modoDuplicado]);

  /**
   * Lê, valida e converte o conteúdo de um ficheiro CSV em linhas de pré-visualização.
   *
   * @async
   * @param {File|undefined} arquivo - Ficheiro selecionado pelo utilizador.
   * @returns {Promise<void>}
   */
  async function processarArquivoCsv(arquivo) {
    if (!arquivo) return;
    const ehCsv =
      arquivo.name.toLowerCase().endsWith('.csv') ||
      arquivo.type.includes('csv') ||
      arquivo.type === 'text/plain';

    if (!ehCsv) {
      toast.error('Selecione um arquivo .csv válido.');
      return;
    }

    try {
      const texto = await arquivo.text();
      const { cabecalhos: cols, linhasBrutas: rows } = parsearConteudoCsv(texto);

      if (!cols.length || !rows.length) {
        toast.error('O arquivo CSV está vazio ou não possui linhas de dados.');
        return;
      }

      const mapeamentoSugerido = sugerirMapeamentoColunas(cols);
      setNomeArquivo(arquivo.name);
      setCabecalhos(cols);
      setLinhasBrutas(rows);
      setMapeamento(mapeamentoSugerido);
      toast.success(`${rows.length} linha(s) carregada(s) de "${arquivo.name}".`);
    } catch {
      toast.error('Não foi possível ler o arquivo CSV.');
    }
  }

  /**
   * Atualiza o campo de destino mapeado para uma coluna específica do CSV.
   *
   * @param {number} colIdx - Índice da coluna no cabeçalho.
   * @param {string} novoCampo - Chave do campo de destino ou `'ignorar'`.
   * @returns {void}
   */
  function handleAlterarMapeamento(colIdx, novoCampo) {
    setMapeamento((prev) => {
      const copia = [...prev];
      copia[colIdx] = novoCampo;
      return copia;
    });
  }

  /**
   * Alterna a seleção individual de uma linha válida na tabela de pré-visualização.
   *
   * @param {string} idLinha - Identificador único da linha.
   * @param {boolean} habilitado - Indica se a linha é válida e pode ser selecionada.
   * @returns {void}
   */
  function toggleLinha(idLinha, habilitado) {
    if (!habilitado) return;
    setSelecionadosMap((prev) => ({
      ...prev,
      [idLinha]: !prev[idLinha],
    }));
  }

  const linhasValidas = useMemo(
    () => linhasPreview.filter((l) => l.valido),
    [linhasPreview]
  );

  const linhasSelecionadas = useMemo(
    () => linhasPreview.filter((l) => l.valido && Boolean(selecionadosMap[l.idLinha])),
    [linhasPreview, selecionadosMap]
  );

  const totalDuplicados = useMemo(
    () => linhasPreview.filter((l) => l.valido && Boolean(l.contatoExistente)).length,
    [linhasPreview]
  );

  const totalInvalidos = useMemo(
    () => linhasPreview.filter((l) => !l.valido).length,
    [linhasPreview]
  );

  /**
   * Marca ou desmarca todas as linhas válidas simultaneamente.
   *
   * @returns {void}
   */
  function alternarTodasValidas() {
    const todasMarcadas =
      linhasValidas.length > 0 &&
      linhasValidas.every((l) => Boolean(selecionadosMap[l.idLinha]));

    setSelecionadosMap((prev) => {
      const proximo = { ...prev };
      for (const l of linhasValidas) {
        proximo[l.idLinha] = !todasMarcadas;
      }
      return proximo;
    });
  }

  /**
   * Dispara a importação das linhas selecionadas para o callback pai.
   *
   * @async
   * @returns {Promise<void>}
   */
  async function handleConfirmarImportacao() {
    if (!linhasSelecionadas.length) {
      toast.error('Selecione ao menos um contato válido para importar.');
      return;
    }

    setImportando(true);
    try {
      await onImportarLote(linhasSelecionadas, { modoDuplicado });
    } finally {
      setImportando(false);
    }
  }

  const inputClass =
    'w-full h-9 px-2.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900/80 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-all';
  const labelClass =
    'block text-[11px] font-semibold !text-slate-600 dark:!text-slate-300 mb-1';
  const sectionTitleClass =
    'text-[11px] font-bold uppercase tracking-wider !text-slate-500 dark:!text-slate-400 mb-2 pb-1 border-b border-slate-200/80 dark:border-slate-800';

  return (
    <Modal
      isOpen={isOpen}
      onClose={importando ? () => { } : onClose}
      title="Importar Contatos via CSV"
      icon={<FileSpreadsheet size={15} />}
      size="lg"
    >
      <div className="space-y-4 text-xs">
        {/* Upload e Modelo */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50">
          <div className="min-w-0">
            <p className="font-semibold text-slate-800 dark:text-slate-100">
              {nomeArquivo ? `Arquivo: ${nomeArquivo}` : 'Selecione ou arraste um arquivo .csv'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Suporta separadores por vírgula (,) ou ponto e vírgula (;). Colunas sem mapeamento vão para Observações.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={baixarModeloCsvContatos}
              className="h-8 px-3 text-[11px] font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 inline-flex items-center gap-1.5 transition-colors"
            >
              <Download size={13} /> Baixar modelo CSV
            </button>

            <button
              type="button"
              onClick={() => inputFileRef.current?.click()}
              className="h-8 px-3 text-[11px] font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 inline-flex items-center gap-1.5 transition-colors"
            >
              <Upload size={13} /> {nomeArquivo ? 'Trocar arquivo' : 'Escolher CSV'}
            </button>

            <input
              ref={inputFileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                processarArquivoCsv(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {/* Configurações Padrão da Importação */}
        <div>
          <h3 className={sectionTitleClass}>Configurações Padrão</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div>
              <label className={labelClass}>Status Padrão</label>
              <select
                value={statusPadrao}
                onChange={(e) => setStatusPadrao(e.target.value)}
                className={inputClass}
              >
                <option value="Novo">Novo</option>
                <option value="Em Atendimento">Em Atendimento</option>
                <option value="Cliente">Cliente</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>Vendedor Responsável</label>
              <select
                value={vendedorId}
                onChange={(e) => setVendedorId(e.target.value)}
                className={inputClass}
              >
                <option value="">Sem responsável padrão</option>
                {vendedores.map((v) => {
                  const val = v.uid || v.id;
                  return (
                    <option key={v.id} value={val}>
                      {v.nome || v.email} ({v.role || 'vendedor'})
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className={labelClass}>Meio de Contato / Etiqueta</label>
              <select
                value={meioContatoPadrao}
                onChange={(e) => setMeioContatoPadrao(e.target.value)}
                className={inputClass}
              >
                <option value="">Detectar automático</option>
                <option value="WhatsApp">WhatsApp</option>
                <option value="Instagram">Instagram</option>
                <option value="Telegram">Telegram</option>
                <option value="Outro">Outro</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>Se o contato já existir</label>
              <select
                value={modoDuplicado}
                onChange={(e) => setModoDuplicado(e.target.value)}
                className={inputClass}
              >
                <option value="ignorar">Ignorar duplicado</option>
                <option value="atualizar">Atualizar existente</option>
              </select>
            </div>
          </div>
        </div>

        {/* Mapeamento de Colunas quando houver arquivo carregado */}
        {cabecalhos.length > 0 && (
          <div>
            <h3 className={sectionTitleClass}>Mapeamento de Colunas do CSV</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {cabecalhos.map((cab, idx) => (
                <div
                  key={`${cab}-${idx}`}
                  className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40"
                >
                  <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate mb-1">
                    Coluna: {cab}
                  </p>
                  <select
                    value={mapeamento[idx] || 'ignorar'}
                    onChange={(e) => handleAlterarMapeamento(idx, e.target.value)}
                    className={inputClass}
                  >
                    {CAMPOS_IMPORTACAO_CONTATO.map((campo) => (
                      <option key={campo.key} value={campo.key}>
                        {campo.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Pré-visualização */}
        {linhasPreview.length > 0 && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2 pb-1 border-b border-slate-200/80 dark:border-slate-800">
              <h3 className="text-[11px] font-bold uppercase tracking-wider !text-slate-500 dark:!text-slate-400 m-0">
                Pré-visualização ({linhasSelecionadas.length} selecionado(s) de {linhasPreview.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {totalDuplicados > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30 font-medium">
                    <AlertTriangle size={11} /> {totalDuplicados} já existente(s)
                  </span>
                )}
                {totalInvalidos > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30 font-medium">
                    <X size={11} /> {totalInvalidos} incompleto(s)
                  </span>
                )}
                <button
                  type="button"
                  onClick={alternarTodasValidas}
                  className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline"
                >
                  Alternar válidos
                </button>
              </div>
            </div>

            <div className="max-h-60 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-10">
                  <tr>
                    <th className="px-3 py-2 w-9">
                      <input
                        type="checkbox"
                        checked={
                          linhasValidas.length > 0 &&
                          linhasValidas.every((l) => Boolean(selecionadosMap[l.idLinha]))
                        }
                        onChange={alternarTodasValidas}
                        aria-label="Selecionar todos os contatos válidos"
                      />
                    </th>
                    <th className="px-3 py-2 font-bold text-[11px] uppercase text-slate-500 dark:text-slate-400">
                      Nome
                    </th>
                    <th className="px-3 py-2 font-bold text-[11px] uppercase text-slate-500 dark:text-slate-400">
                      Telefone
                    </th>
                    <th className="px-3 py-2 font-bold text-[11px] uppercase text-slate-500 dark:text-slate-400">
                      Empresa
                    </th>
                    <th className="px-3 py-2 font-bold text-[11px] uppercase text-slate-500 dark:text-slate-400">
                      Situação
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {linhasPreview.map((item) => {
                    const marcado = item.valido && Boolean(selecionadosMap[item.idLinha]);
                    const telFmt =
                      item.payload.telefoneFormatado ||
                      formatarTelefoneCsv(item.payload.telefone);

                    return (
                      <tr
                        key={item.idLinha}
                        className={
                          !item.valido
                            ? 'bg-red-50/40 dark:bg-red-950/15 opacity-75'
                            : item.contatoExistente
                              ? 'bg-amber-50/40 dark:bg-amber-950/15'
                              : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                        }
                      >
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            disabled={!item.valido}
                            checked={marcado}
                            onChange={() => toggleLinha(item.idLinha, item.valido)}
                          />
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-100">
                          {item.payload.nome || '-'}
                        </td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-300 tabular-nums">
                          {telFmt || '-'}
                        </td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                          {item.payload.empresa || '-'}
                        </td>
                        <td className="px-3 py-2">
                          {!item.valido ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 dark:text-red-400">
                              <X size={12} /> {item.motivoInvalido}
                            </span>
                          ) : item.contatoExistente ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                              <AlertTriangle size={12} /> {item.motivoExistente}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 size={12} /> Pronto
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Rodapé de Ações */}
        <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200/80 dark:border-slate-800">
          <button
            type="button"
            disabled={importando}
            onClick={onClose}
            className="h-9 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg transition-colors disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={importando || linhasSelecionadas.length === 0}
            onClick={handleConfirmarImportacao}
            className="h-9 px-4 text-xs bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 rounded-lg font-semibold transition-colors disabled:opacity-60"
          >
            {importando
              ? 'Importando...'
              : `Importar ${linhasSelecionadas.length} contato(s)`}
          </button>
        </div>
      </div>
    </Modal>
  );
}