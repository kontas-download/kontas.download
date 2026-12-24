import type { ConnectionState as State } from '@/lib/settings-status';

const tone: Record<State, string> = {
  WORKING: 'border-emerald-700 bg-emerald-500/10 text-emerald-300', ON: 'border-sky-700 bg-sky-500/10 text-sky-300', INCOMPLETE: 'border-amber-700 bg-amber-500/10 text-amber-300',
  ERROR: 'border-rose-700 bg-rose-500/10 text-rose-300', OFF: 'border-slate-700 text-slate-400',
};
/** One badge for the state of a connection, the same everywhere. */
export function ConnectionState({ state, label }: { state: State; label: string }) {
  return <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tone[state]}`}>{label}</span>;
}
