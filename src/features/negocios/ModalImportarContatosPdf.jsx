/**
 * @fileoverview Modal de importação em lote de Contatos via ficheiro PDF no Nexus Hub.
 *
 * Responsabilidades:
 * - Carregar vendedores ativos da empresa para atribuição de responsável padrão.
 * - Extrair linhas de texto de ficheiros `.pdf`, gerar pré-visualização com deteção de
 *   duplicidades e permitir edição manual inline antes da importação.
 * - Enviar as linhas válidas selecionadas para persistência em lote.
 *
 * @module features/negocios/ModalImportarContatosPdf
 */

import { useState, useEffect, useMemo, useRef } from 'react';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '@/firebase-config';
import Modal from '@/components/ui/Modal';
import {
  extrairLinhasTextoPdf,
  construirLinhasPreviewPdf,
} from '@/utils/importadorContatosPdf';
import { formatarTelefoneCsv } from '@/utils/importadorContatosCsv';
import toast from 'react-hot-toast';
import {
  FileText,
  Upload,
  AlertTriangle,
  CheckCircle2,
  X,
  Loader2,
} from 'lucide-react';

/**
 * Modal interativo para importar contatos a partir de um ficheiro PDF textual.
 *
 * @param {Object} props - Propriedades do modal.
 * @param {boolean} props.isOpen - Controla a visibilidade do modal.
 * @param {() => void} props.onClose - Callback para fechar o modal.
 * @param {Array<Object>} [props.contatosExistentes=[]] - Lista de contatos já existentes na empresa.
 * @param {string} props.empresaId - ID da empresa para consulta de vendedores.
 * @param {string} [props.uidAtual=''] - UID padrão caso nenhum vendedor seja selecionado.
 * @param {(linhas: Array<Object>, opcoes: {modoDuplicado: string}) => Promise<void>|void} props.onImportarLote - Callback de importação.
 * @returns {JSX.Element}
 */
export default function ModalImportarContatosPdf({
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
  const [linhasExtraidas, setLinhasExtraidas] = useState([]);
  const [edicoesManuais, setEdicoesManuais] = useState({});
  const [processandoPdf, setProcessandoPdf] = useState(false);

  const [statusPadrao, setStatusPadrao] = useState('Novo');
  const [vendedorId, setVendedorId] = useState('');
  const [meioContatoPadrao, setMeioContatoPadrao] = useState('');
  const [modoDuplicado, setModoDuplicado] = useState('ignorar');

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
        console.error('Erro ao carregar vendedores na importação PDF:', err);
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
      setLinhasExtraidas([]);
      setEdicoesManuais({});
      setSelecionadosMap({});
      setProcessandoPdf(false);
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

  const linhasBase = useMemo(() => {
    if (!linhasExtraidas.length) return [];
    return construirLinhasPreviewPdf({
      linhasExtraidas,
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
    linhasExtraidas,
    contatosExistentes,
    statusPadrao,
    meioContatoPadrao,
    vendedorSelecionado,
    vendedorId,
    uidAtual,
    vendedorNome,
  ]);

  const linhasPreview = useMemo(() => {
    return linhasBase.map((item) => {
      const edit = edicoesManuais[item.idLinha];
      if (!edit) return item;

      const nome = edit.nome ?? item.payload.nome;
      const telefoneFmt =
        edit.telefone !== undefined
          ? formatarTelefoneCsv(edit.telefone)
          : item.payload.telefoneFormatado;
      const telefoneDig =
        edit.telefone !== undefined
          ? String(edit.telefone).replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')
          : item.payload.telefone;
      const empresa = edit.empresa ?? item.payload.empresa;
      const email = edit.email ?? item.payload.email;

      const valido = Boolean(
        (nome && nome.trim().length >= 2) ||
        telefoneDig.length >= 8 ||
        (email && email.includes('@'))
      );

      return {
        ...item,
        valido,
        motivoInvalido: valido ? '' : 'Preencha nome, telefone ou e-mail',
        payload: {
          ...item.payload,
          nome: nome.trim(),
          telefone: telefoneDig,
          telefoneFormatado: telefoneFmt,
          empresa: empresa.trim(),
          email: email.trim(),
        },
      };
    });
  }, [linhasBase, edicoesManuais]);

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
   * Extrai as linhas de texto de um ficheiro PDF e prepara a pré-visualização.
   *
   * @async
   * @param {File|undefined} arquivo - Ficheiro PDF selecionado pelo utilizador.
   * @returns {Promise<void>}
   */
  async function processarArquivoPdf(arquivo) {
    if (!arquivo) return;
    const ehPdf =
      arquivo.name.toLowerCase().endsWith('.pdf') ||
      arquivo.type === 'application/pdf';

    if (!ehPdf) {
      toast.error('Selecione um arquivo .pdf válido.');
      return;
    }

    setProcessandoPdf(true);
    try {
      const linhas = await extrairLinhasTextoPdf(arquivo);
      if (!linhas.length) {
        toast.error(
          'Não foi possível extrair texto deste PDF (verifique se não é apenas imagem escaneada).'
        );
        return;
      }
      setNomeArquivo(arquivo.name);
      setLinhasExtraidas(linhas);
      setEdicoesManuais({});
      toast.success(`${linhas.length} linha(s) extraída(s) de "${arquivo.name}".`);
    } catch (err) {
      console.error('Erro ao ler PDF:', err);
      toast.error('Falha ao processar o arquivo PDF.');
    } finally {
      setProcessandoPdf(false);
    }
  }

  /**
   * Regista uma edição manual num campo específico de uma linha da pré-visualização.
   *
   * @param {string} idLinha - Identificador da linha.
   * @param {string} campo - Nome do campo editado (`nome`, `telefone`, `email` ou `empresa`).
   * @param {string} valor - Novo valor digitado.
   * @returns {void}
   */
  function atualizarCampoLinha(idLinha, campo, valor) {
    setEdicoesManuais((prev) => ({
      ...prev,
      [idLinha]: {
        ...(prev[idLinha] || {}),
        [campo]: valor,
      },
    }));
  }

  /**
   * Alterna a seleção individual de uma linha válida na pré-visualização.
   *
   * @param {string} idLinha - Identificador da linha.
   * @param {boolean} habilitado - Indica se a linha pode ser selecionada.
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
   * Dispara a importação das linhas válidas selecionadas para o callback pai.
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
  const miniInputClass =
    'w-full h-7 px-2 text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500';
  const labelClass =
    'block text-[11px] font-semibold !text-slate-600 dark:!text-slate-300 mb-1';
  const sectionTitleClass =
    'text-[11px] font-bold uppercase tracking-wider !text-slate-500 dark:!text-slate-400 mb-2 pb-1 border-b border-slate-200/80 dark:border-slate-800';

  return (
    <Modal
      isOpen={isOpen}
      onClose={importando || processandoPdf ? () => { } : onClose}
      title="Importar Contatos via PDF"
      icon={<FileText size={15} />}
      size="lg"
    >
      <div className="space-y-4 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50">
          <div className="min-w-0">
            <p className="font-semibold text-slate-800 dark:text-slate-100">
              {nomeArquivo ? `Arquivo: ${nomeArquivo}` : 'Selecione um arquivo .pdf com texto'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Identifica automaticamente nomes, telefones, e-mails, CPF/CNPJ e empresas; você pode ajustar os campos na prévia antes de salvar.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={processandoPdf}
              onClick={() => inputFileRef.current?.click()}
              className="h-8 px-3 text-[11px] font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 dark:bg-emerald-500 dark:hover:bg-emerald-400 text-white dark:text-slate-950 inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
            >
              {processandoPdf ? (
                <>
                  <Loader2 size={13} className="animate-spin" /> Lendo PDF...
                </>
              ) : (
                <>
                  <Upload size={13} /> {nomeArquivo ? 'Trocar PDF' : 'Escolher PDF'}
                </>
              )}
            </button>

            <input
              ref={inputFileRef}
              type="file"
              accept=".pdf,application/pdf"
              className="hidden"
              onChange={(e) => {
                processarArquivoPdf(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>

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

        {linhasPreview.length > 0 && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2 pb-1 border-b border-slate-200/80 dark:border-slate-800">
              <h3 className="text-[11px] font-bold uppercase tracking-wider !text-slate-500 dark:!text-slate-400 m-0">
                Pré-visualização ({linhasSelecionadas.length} selecionado(s) de {linhasPreview.length} linha(s))
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {totalDuplicados > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30 font-medium">
                    <AlertTriangle size={11} /> {totalDuplicados} já existente(s)
                  </span>
                )}
                {totalInvalidos > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30 font-medium">
                    <X size={11} /> {totalInvalidos} sem contato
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

            <div className="max-h-64 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-10">
                  <tr>
                    <th className="px-2.5 py-2 w-8">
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
                    <th className="px-2.5 py-2 font-bold text-[11px] uppercase text-slate-500 dark:text-slate-400">
                      Nome
                    </th>
                    <th className="px-2.5 py-2 font-bold text-[11px] uppercase text-slate-500 dark:text-slate-400">
                      Telefone
                    </th>
                    <th className="px-2.5 py-2 font-bold text-[11px] uppercase text-slate-500 dark:text-slate-400">
                      E-mail
                    </th>
                    <th className="px-2.5 py-2 font-bold text-[11px] uppercase text-slate-500 dark:text-slate-400">
                      Empresa
                    </th>
                    <th className="px-2.5 py-2 font-bold text-[11px] uppercase text-slate-500 dark:text-slate-400">
                      Situação
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {linhasPreview.map((item) => {
                    const marcado = item.valido && Boolean(selecionadosMap[item.idLinha]);
                    const edit = edicoesManuais[item.idLinha] || {};

                    return (
                      <tr
                        key={item.idLinha}
                        className={
                          !item.valido
                            ? 'bg-red-50/40 dark:bg-red-950/15 opacity-80'
                            : item.contatoExistente
                              ? 'bg-amber-50/40 dark:bg-amber-950/15'
                              : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                        }
                      >
                        <td className="px-2.5 py-1.5">
                          <input
                            type="checkbox"
                            disabled={!item.valido}
                            checked={marcado}
                            onChange={() => toggleLinha(item.idLinha, item.valido)}
                          />
                        </td>
                        <td className="px-2.5 py-1.5 min-w-[140px]">
                          <input
                            type="text"
                            value={edit.nome ?? item.payload.nome}
                            onChange={(e) =>
                              atualizarCampoLinha(item.idLinha, 'nome', e.target.value)
                            }
                            className={miniInputClass}
                            placeholder="Nome"
                          />
                        </td>
                        <td className="px-2.5 py-1.5 min-w-[125px]">
                          <input
                            type="text"
                            value={edit.telefone ?? item.payload.telefoneFormatado}
                            onChange={(e) =>
                              atualizarCampoLinha(item.idLinha, 'telefone', e.target.value)
                            }
                            className={`${miniInputClass} tabular-nums`}
                            placeholder="(00) 00000-0000"
                          />
                        </td>
                        <td className="px-2.5 py-1.5 min-w-[145px]">
                          <input
                            type="text"
                            value={edit.email ?? item.payload.email}
                            onChange={(e) =>
                              atualizarCampoLinha(item.idLinha, 'email', e.target.value)
                            }
                            className={miniInputClass}
                            placeholder="email@exemplo.com"
                          />
                        </td>
                        <td className="px-2.5 py-1.5 min-w-[130px]">
                          <input
                            type="text"
                            value={edit.empresa ?? item.payload.empresa}
                            onChange={(e) =>
                              atualizarCampoLinha(item.idLinha, 'empresa', e.target.value)
                            }
                            className={miniInputClass}
                            placeholder="Empresa"
                          />
                        </td>
                        <td className="px-2.5 py-1.5 whitespace-nowrap">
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
                              <CheckCircle2 size={12} /> Pág. {item.pagina}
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

        <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200/80 dark:border-slate-800">
          <button
            type="button"
            disabled={importando || processandoPdf}
            onClick={onClose}
            className="h-9 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg transition-colors disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={importando || processandoPdf || linhasSelecionadas.length === 0}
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