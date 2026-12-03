/**
 * Une classes CSS ignorando valores vazios, nulos ou booleanos.
 *
 * @param {...(string|false|null|undefined)} classes
 * @returns {string}
 */
export function combinarClasses(...classes) {
  return classes.filter(Boolean).join(' ').trim();
}

const BOTAO_BASE = combinarClasses(
  'h-9 px-3.5 text-xs sm:text-sm font-semibold rounded-lg',
  'inline-flex items-center justify-center gap-1.5',
  'transition-all cursor-pointer shrink-0',
  'disabled:opacity-50 disabled:cursor-not-allowed'
);

export const BUTTON_STYLES = {
  primario: combinarClasses(
    BOTAO_BASE,
    'bg-emerald-600 hover:bg-emerald-500',
    'dark:bg-emerald-500 dark:hover:bg-emerald-400',
    'text-white dark:text-slate-950 shadow-2xs'
  ),

  secundario: combinarClasses(
    BOTAO_BASE,
    'bg-white dark:bg-slate-900',
    'hover:bg-slate-50 dark:hover:bg-slate-800',
    'text-slate-700 dark:text-slate-200',
    'border border-slate-200 dark:border-slate-700 shadow-2xs'
  ),

  contornoEsmeralda: combinarClasses(
    BOTAO_BASE,
    'bg-emerald-50/70 dark:bg-emerald-500/10',
    'hover:bg-emerald-100/80 dark:hover:bg-emerald-500/20',
    'text-emerald-700 dark:text-emerald-300',
    'border border-emerald-200 dark:border-emerald-500/30'
  ),

  perigo: combinarClasses(
    BOTAO_BASE,
    'bg-red-600 hover:bg-red-500 text-white shadow-2xs'
  ),

  contornoPerigo: combinarClasses(
    BOTAO_BASE,
    'bg-white dark:bg-slate-900',
    'hover:bg-red-50 dark:hover:bg-red-500/15',
    'text-red-600 dark:text-red-400',
    'border border-slate-200 dark:border-slate-700 hover:border-red-200'
  ),

  icone: combinarClasses(
    'w-9 h-9 rounded-lg inline-flex items-center justify-center shrink-0',
    'bg-white dark:bg-slate-900',
    'border border-slate-200 dark:border-slate-700',
    'text-slate-500 dark:text-slate-400',
    'hover:text-emerald-600 dark:hover:text-emerald-300',
    'hover:border-emerald-200 dark:hover:border-emerald-500/30',
    'hover:bg-emerald-50 dark:hover:bg-emerald-500/15 transition-colors'
  ),
};