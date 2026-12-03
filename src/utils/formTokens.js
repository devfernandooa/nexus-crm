/**
 * @fileoverview Tokens e classes Tailwind padronizadas para inputs, selects,
 * textareas e larguras proporcionais ao conteúdo em todo o Nexus Hub.
 *
 * Baseado no padrão visual compacto da barra de filtros de Negócios (`h-9`, `text-xs`,
 * `rounded-lg`, borda `slate-200/700` e foco `emerald-500`).
 *
 * @module utils/formTokens
 */

/**
 * Classe base para inputs de texto, número, data, hora e e-mail (`36px` de altura).
 * @type {string}
 */
export const INPUT_BASE_CLASS =
  'h-9 px-3 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors disabled:opacity-60';

/**
 * Classe base para `<select>` com a mesma altura (`36px`) e estilo dos inputs.
 * @type {string}
 */
export const SELECT_BASE_CLASS =
  'h-9 px-3 text-xs font-medium rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors disabled:opacity-60';

/**
 * Classe base para `<textarea>` mantendo borda, tipografia e foco idênticos aos inputs.
 * @type {string}
 */
export const TEXTAREA_BASE_CLASS =
  'px-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition-colors resize-y';

/**
 * Larguras proporcionais ao tipo de dado digitado (evita inputs gigantes para valores curtos).
 * @type {Object<string, string>}
 */
export const FIELD_WIDTHS = {
  /** Percentuais e códigos curtos até 4 dígitos (ex.: `100%`, `5.5`). */
  percentual: 'w-24 sm:w-28',
  /** Quantidades inteiras curtas. */
  quantidade: 'w-20 sm:w-24',
  /** Valores monetários em BRL (ex.: `125.450,00`). */
  moeda: 'w-full sm:w-40',
  /** Datas (`YYYY-MM-DD`). */
  data: 'w-full sm:w-40',
  /** Horários (`HH:mm`). */
  hora: 'w-28 sm:w-32',
  /** Telefone / WhatsApp com DDD. */
  telefone: 'w-full sm:w-44',
  /** Selects compactos (Forma de pagamento, Etapa, Status, Prioridade). */
  selectCompacto: 'w-full sm:w-48',
  /** Selects médios (Responsável, Produto/Serviço). */
  selectMedio: 'w-full sm:w-64',
  /** Campos de texto amplos (Título, Nome, E-mail, Busca). */
  textoLongo: 'w-full',
};