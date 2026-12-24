'use client';

import { todayVilnius } from '@/lib/dates';
import { formatMoney } from '@/lib/i18n/translate';
import React, { useState, useMemo, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { SuggestionLists } from '@/components/SuggestionLists';
import type { Suggestions } from '@/lib/suggestions';
import { BankSyncPanel } from '@/components/BankSyncPanel';
import { BankRulesPanel } from '@/components/BankRulesPanel';
import { BankStatementImport } from '@/components/BankStatementImport';
import { BankPaymentsPanel } from '@/components/BankPaymentsPanel';
import { BankRemainderDialog } from '@/components/BankRemainderDialog';
import type { RemainderPart } from '@/lib/bank-remainder-split';
import { PurchaseBankMatches } from '@/components/PurchaseBankMatches';
import { 
  Search, 
  Landmark, 
  Plus, 
  Edit3, 
  Trash2, 
  X, 
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Filter,
  RotateCcw
} from '@/components/icons';
import { useI18n } from '@/lib/i18n/client';
import { LOCALES } from '@/lib/i18n/config';
import { getNextDocumentNumber } from '@/lib/numbering';
import { SortableTh, compareValues, TablePagination, SortDirection, usePageSize, downloadTable } from '@/components/TableSort';
import type { LinkedDocument } from '@/lib/bank-list';
import { bankProof, counterOf, type BankProof } from '@/lib/bank-proof';
import { askConfirm } from '@/components/ConfirmHost';

// Splits a translated text on {name} markers and substitutes the given nodes.
function rich(text: string, nodes: Record<string, React.ReactNode>) {
  return text.split(/(\{\w+\})/).map((part, i) => {
    const name = part.match(/^\{(\w+)\}$/)?.[1];
    return name && name in nodes ? <React.Fragment key={i}>{nodes[name]}</React.Fragment> : part;
  });
}

export function BankClient({ initialTransactions, totalCount, companyId, suggest = {} }: { initialTransactions: any[]; totalCount: number; companyId: number; suggest?: Suggestions }) {
  const { t: tr, lang } = useI18n(); // `t` is used below for transaction rows
  const [transactions, setTransactions] = useState(initialTransactions);
  const router = useRouter();
  // router.refresh() after a bank sync re-renders the server page; take its fresh rows without a full reload
  const [served, setServed] = useState(initialTransactions);
  if (served !== initialTransactions) { setServed(initialTransactions); setTransactions(initialTransactions); }

  // Search & Filter state
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'IN' | 'OUT'>('ALL');
  const [bankFilter, setBankFilter] = useState('ALL');
  const [proofFilter, setProofFilter] = useState<'ALL' | 'DOC' | 'TYPE' | 'MISSING'>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [minSum, setMinSum] = useState('');
  const [maxSum, setMaxSum] = useState('');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  // Sorting state
  const [sortField, setSortField] = useState<string>('date');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize('bank', 50);

  // Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<any | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [remainderTx, setRemainderTx] = useState<any | null>(null);

  const [formData, setFormData] = useState({
    date: todayVilnius(),
    number: '',
    clientName: '',
    clientCode: '',
    sum: 100,
    type: 'IN', // IN or OUT
    accountingBankInternalName: '',
    correspondenceAccountCode: '2710',
    counterAccount: '',
    notes: ''
  });

  const accountNames = useMemo(() => new Map((suggest.accounts || []).map(a => typeof a === 'string' ? [a, ''] : [a.value, a.label])), [suggest.accounts]);
  const rows = useMemo(() => transactions.map(t => ({ ...t, counter: counterOf(t), proof: bankProof(t) })), [transactions]);
  // Money received is our own sale: the invoice exists, only the link to it is missing.
  const proofKey = (t: { proof: BankProof; sum: number }) => t.proof === 'MISSING' && Number(t.sum) > 0 ? 'UNLINKED' : t.proof;
  const proofStyle: Record<BankProof, string> = { DOC: 'border-emerald-700 text-emerald-300', TYPE: 'border-sky-700 text-sky-300', PART: 'border-amber-600 text-amber-300', MISSING: 'border-amber-600 text-amber-300', OLD: '' };

  // Extract distinct banks
  const banksList = useMemo(() => {
    const set = new Set<string>();
    for (const t of transactions) {
      if (t.accountingBankInternalName && t.accountingBankInternalName.trim()) {
        set.add(t.accountingBankInternalName.trim());
      }
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [transactions]);

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const handleResetFilters = () => {
    setSearch('');
    setTypeFilter('ALL');
    setBankFilter('ALL');
    setProofFilter('ALL');
    setFromDate('');
    setToDate('');
    setMinSum('');
    setMaxSum('');
    setCurrentPage(1);
  };

  const activeFiltersCount = [
    search.trim() !== '',
    typeFilter !== 'ALL',
    bankFilter !== 'ALL',
    proofFilter !== 'ALL',
    fromDate !== '',
    toDate !== '',
    minSum !== '',
    maxSum !== ''
  ].filter(Boolean).length;

  const filteredAndSorted = useMemo(() => {
    const filtered = rows.filter((t) => {
      const sumNum = Number(t.sum || 0);
      if (typeFilter === 'IN' && sumNum <= 0) return false;
      if (typeFilter === 'OUT' && sumNum >= 0) return false;
      if (bankFilter !== 'ALL' && t.accountingBankInternalName !== bankFilter) return false;
      if (proofFilter !== 'ALL' && t.proof !== proofFilter && !(proofFilter === 'MISSING' && t.proof === 'PART')) return false;
      if (fromDate && t.date < fromDate) return false;
      if (toDate && t.date > toDate) return false;

      const absSum = Math.abs(sumNum);
      if (minSum && absSum < Number(minSum)) return false;
      if (maxSum && absSum > Number(maxSum)) return false;

      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        (t.clientName && t.clientName.toLowerCase().includes(q)) ||
        (t.notes && t.notes.toLowerCase().includes(q)) ||
        (t.number && t.number.toLowerCase().includes(q)) ||
        (t.clientCode && t.clientCode.toLowerCase().includes(q)) ||
        t.counter.includes(q) ||
        (t.correspondenceAccountCode && t.correspondenceAccountCode.toLowerCase().includes(q))
      );
    });

    return filtered.sort((a, b) => {
      let valA: any = a[sortField];
      let valB: any = b[sortField];

      if (sortField === 'sum') {
        valA = Number(valA) || 0;
        valB = Number(valB) || 0;
      }

      return compareValues(valA, valB, sortDirection);
    });
  }, [rows, search, typeFilter, bankFilter, proofFilter, fromDate, toDate, minSum, maxSum, sortField, sortDirection]);

  // Totals
  const totals = useMemo(() => {
    return filteredAndSorted.reduce((acc, t) => {
      const val = Number(t.sum || 0);
      if (val > 0) {
        acc.inflow += val;
      } else {
        acc.outflow += Math.abs(val);
      }
      acc.netFlow += val;
      return acc;
    }, { inflow: 0, outflow: 0, netFlow: 0 });
  }, [filteredAndSorted]);

  const paginatedTransactions = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredAndSorted.slice(start, start + pageSize);
  }, [filteredAndSorted, currentPage, pageSize]);

  const replaceRow = (row: any) => setTransactions(prev => prev.map(x => x.id === row.id ? row : x));
  const undoRemainder = async (t: any) => {
    if (!(await askConfirm(tr('bank.rem.confirmUndo')))) return;
    const res = await fetch(`/api/bank/${t.id}/remainder`, { method: 'DELETE' });
    const data = await res.json();
    if (res.ok) replaceRow(data.transaction); else window.alert(data.error);
  };

  const openCreateModal = () => {
    setEditingTx(null);
    setFormData({
      date: todayVilnius(),
      number: getNextDocumentNumber(transactions, 'number', { defaultWidth: 6 }),
      clientName: '',
      clientCode: '',
      sum: 100,
      type: 'IN',
      accountingBankInternalName: '',
      correspondenceAccountCode: '2710',
    counterAccount: '',
      notes: ''
    });
    setErrorMsg('');
    setIsModalOpen(true);
  };

  const openEditModal = (t: any) => {
    setEditingTx(t);
    const isOut = Number(t.sum) < 0;
    setFormData({
      date: t.date || todayVilnius(),
      number: t.number || '',
      clientName: t.clientName || '',
      clientCode: t.clientCode || '',
      sum: Math.abs(Number(t.sum || 0)),
      type: isOut ? 'OUT' : 'IN',
      accountingBankInternalName: t.accountingBankInternalName || '',
      correspondenceAccountCode: t.correspondenceAccountCode || '2710',
      counterAccount: t.counterAccount || '',
      notes: t.notes || ''
    });
    setErrorMsg('');
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.date || formData.sum === undefined) {
      setErrorMsg(tr('bank.dateAndSumRequired'));
      return;
    }
    setSubmitting(true);
    setErrorMsg('');

    const finalSum = formData.type === 'OUT' ? -Math.abs(Number(formData.sum)) : Math.abs(Number(formData.sum));

    const payload = {
      ...formData,
      sum: finalSum
    };

    try {
      if (editingTx) {
        const res = await fetch(`/api/bank/${editingTx.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || tr('bank.updateFailed'));
        setTransactions(transactions.map(t => t.id === editingTx.id ? { ...t, ...data.transaction } : t));
        router.refresh(); // a changed sum, date or account removes the booked remainder on the server
      } else {
        const res = await fetch('/api/bank', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, companyId })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || tr('bank.createFailed'));
        setTransactions([data.transaction, ...transactions]);
      }

      setIsModalOpen(false);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (t: any) => {
    if (!await askConfirm(tr('bank.confirmDelete', { date: t.date, sum: t.sum }))) return;
    try {
      const res = await fetch(`/api/bank/${t.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || tr('bank.deleteFailed'));
      setTransactions(transactions.filter(item => item.id !== t.id));
    } catch (err: any) {
      alert(err.message);
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      <SuggestionLists lists={{ 'sug-clients': suggest.clients, 'sug-bank-names': suggest.bankNames, 'sug-accounts': suggest.accounts }} />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-start gap-2 sm:items-center">
            <Landmark className="w-6 h-6 mt-0.5 shrink-0 sm:mt-0 text-emerald-400" />
            <span>{tr('bank.title')}</span>
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            {rich(tr('bank.totalCount', { count: '{count}' }), { count: <strong className="text-white font-mono">{transactions.length}</strong> })}
          </p>
        </div>
        <button
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm transition-colors self-start"
        >
          <Plus className="w-4 h-4" />
          <span>{tr('bank.add')}</span>
        </button>
      </div>

      <BankPaymentsPanel onChange={() => router.refresh()} />
      <PurchaseBankMatches onChange={() => router.refresh()} />

      {/* Filter Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row items-center justify-between gap-3">
          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
            <input aria-label={tr('bank.searchPlaceholder')}
              type="text"
              placeholder={tr('bank.searchPlaceholder')}
              value={search}
              onChange={(e) => { setSearch(e.target.value); setCurrentPage(1); }}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-8 py-2 text-xs text-slate-100 placeholder-slate-400 focus:outline-none focus:border-emerald-500"
            />
            {search && (
              <button aria-label={tr('common.clearSearch')} 
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto flex-wrap">
            {/* Type selector */}
            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-300">
              <span className="text-slate-400">{tr('bank.flow')}</span>
              <select aria-label={tr('bank.flow')}
                value={typeFilter}
                onChange={(e) => { setTypeFilter(e.target.value as any); setCurrentPage(1); }}
                className="bg-transparent text-emerald-400 font-bold focus:outline-none cursor-pointer"
              >
                <option value="ALL" className="bg-slate-900 text-slate-200">{tr('bank.allFlows')}</option>
                <option value="IN" className="bg-slate-900 text-slate-200">{tr('bank.flowIn')}</option>
                <option value="OUT" className="bg-slate-900 text-slate-200">{tr('bank.flowOut')}</option>
              </select>
            </div>

            {/* Proof selector */}
            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-300">
              <label htmlFor="bank-proof" className="text-slate-400">{tr('bank.proof')}:</label>
              <select
                id="bank-proof"
                value={proofFilter}
                onChange={(e) => { setProofFilter(e.target.value as typeof proofFilter); setCurrentPage(1); }}
                className="bg-transparent text-emerald-400 font-bold focus:outline-none cursor-pointer"
              >
                {(['ALL', 'MISSING', 'DOC', 'TYPE'] as const).map(p => <option key={p} value={p} className="bg-slate-900 text-slate-200">{tr(p === 'MISSING' ? 'bank.proofTodo' : `bank.proof${p}`)}</option>)}
              </select>
            </div>

            {/* Bank selector */}
            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-300">
              <span className="text-slate-400">{tr('bank.bank')}</span>
              <select aria-label={tr('bank.bank')}
                value={bankFilter}
                onChange={(e) => { setBankFilter(e.target.value); setCurrentPage(1); }}
                className="bg-transparent text-emerald-400 font-bold focus:outline-none cursor-pointer"
              >
                {banksList.map(b => (
                  <option key={b} value={b} className="bg-slate-900 text-slate-200">
                    {b === 'ALL' ? tr('bank.allBanks') : b}
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                showAdvancedFilters || activeFiltersCount > 0
                  ? 'bg-emerald-950/40 border-emerald-700 text-emerald-400'
                  : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>{tr('bank.filters')}</span>
              {activeFiltersCount > 0 && (
                <span className="w-4 h-4 rounded-full bg-emerald-500 text-slate-950 text-xs font-bold flex items-center justify-center">
                  {activeFiltersCount}
                </span>
              )}
            </button>

            {activeFiltersCount > 0 && (
              <button
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-rose-400 hover:bg-rose-950/30 transition-colors"
                title={tr('bank.clearFilters')}
              >
                <RotateCcw className="w-3 h-3" />
                <span>{tr('bank.reset')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Advanced Filters */}
        {showAdvancedFilters && (
          <div className="pt-3 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label htmlFor="bank-client-1" className="block text-slate-400 font-medium mb-1">{tr('bank.dateFrom')}</label>
              <input id="bank-client-1"
                type="date"
                value={fromDate}
                onChange={(e) => { setFromDate(e.target.value); setCurrentPage(1); }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="bank-client-2" className="block text-slate-400 font-medium mb-1">{tr('bank.dateTo')}</label>
              <input id="bank-client-2"
                type="date"
                value={toDate}
                onChange={(e) => { setToDate(e.target.value); setCurrentPage(1); }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="bank-client-3" className="block text-slate-400 font-medium mb-1">{tr('bank.sumFrom')}</label>
              <input id="bank-client-3"
                type="number"
                placeholder="0.00"
                value={minSum}
                onChange={(e) => { setMinSum(e.target.value); setCurrentPage(1); }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="bank-client-4" className="block text-slate-400 font-medium mb-1">{tr('bank.sumTo')}</label>
              <input id="bank-client-4"
                type="number"
                placeholder="99999.00"
                value={maxSum}
                onChange={(e) => { setMaxSum(e.target.value); setCurrentPage(1); }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        )}

        {/* Live Filter Summary Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-slate-800/60 text-slate-400">
          <div>
            {rich(tr('bank.found', { count: '{count}', total: transactions.length }), { count: <strong className="text-white font-mono">{filteredAndSorted.length}</strong> })}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono">
            <span>{tr('bank.inflow')} <strong className="text-emerald-400">{formatMoney(lang, totals.inflow)}</strong></span>
            <span>{tr('bank.outflow')} <strong className="text-rose-400">{formatMoney(lang, totals.outflow)}</strong></span>
            <span>{tr('bank.netFlow')} <strong className={`text-sm font-bold ${totals.netFlow >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {formatMoney(lang, totals.netFlow)}
            </strong></span>
          </div>
        </div>
      </div>

      {/* Transactions Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="cards w-full text-left text-xs">
            <thead className="text-xs bg-slate-950/80 text-slate-400 border-b border-slate-800">
              <tr>
                <SortableTh field="date" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {tr('bank.colDate')}
                </SortableTh>
                <SortableTh field="number" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {tr('bank.colDoc')}
                </SortableTh>
                <SortableTh field="clientName" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {tr('bank.colPayee')}
                </SortableTh>
                <SortableTh field="sum" currentField={sortField} currentDirection={sortDirection} onSort={handleSort} align="right">
                  {tr('bank.colSum')}
                </SortableTh>
                <SortableTh field="proof" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {tr('bank.proof')}
                </SortableTh>
                <SortableTh field="counter" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {tr('bank.colAccount')}
                </SortableTh>
                <SortableTh field="accountingBankInternalName" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {tr('bank.colBank')}
                </SortableTh>
                <SortableTh field="notes" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {tr('bank.colPurpose')}
                </SortableTh>
                <th className="py-2.5 px-3 text-center w-20">{tr('bank.colActions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {paginatedTransactions.map((t) => {
                const isPositive = Number(t.sum) >= 0;

                return (
                  <tr key={t.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-2.5 px-3 text-slate-300 font-sans text-xs whitespace-nowrap">{t.date}</td>
                    <td className="py-2.5 px-3 text-slate-300"><div className="max-w-[80px] truncate" title={t.number}>{t.number || '—'}</div></td>
                    <td className="py-2.5 px-3 font-semibold text-slate-100 font-sans">
                      <div className="max-w-[170px] truncate" title={t.clientName}>{t.clientName || '—'}</div>
                      {t.clientCode && <div className="text-xs text-slate-500 font-mono">{tr('bank.codeLabel', { code: t.clientCode })}</div>}
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-sm">
                      <span className={`inline-flex items-center gap-1 ${isPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {isPositive ? <ArrowDownLeft className="w-3.5 h-3.5" /> : <ArrowUpRight className="w-3.5 h-3.5" />}
                        {formatMoney(lang, Math.abs(Number(t.sum)))}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-sans">
                      {t.proof === 'OLD' ? <span className="text-slate-500">—</span> : <>
                        <span title={tr(`bank.proofHint${proofKey(t)}`)} className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-semibold ${proofStyle[t.proof as BankProof]}`}>{tr(`bank.proof${proofKey(t)}`)}</span>
                        {t.documents?.map((d: LinkedDocument) => <a key={d.href} href={d.href} target="_blank" rel="noreferrer" title={tr('bank.openDocument', { label: d.label })} className="mt-0.5 block max-w-[140px] truncate text-xs text-emerald-300 underline hover:text-emerald-200">{d.label}</a>)}
                        {t.foreignRemainder != null && <div className="mt-0.5 max-w-[170px] text-xs text-amber-300">{tr('bank.foreignRemainder', { amount: formatMoney(lang, t.foreignRemainder) })}
                          {Number(t.sum) < 0 && t.counter === '4430' && <button type="button" onClick={() => setRemainderTx(t)} className="mt-1 block rounded border border-amber-600 px-2 py-0.5 font-semibold text-amber-200 hover:bg-amber-500/10">{tr('bank.rem.assign')}</button>}
                        </div>}
                        {t.remainderParts?.length > 0 && <div className="mt-0.5 max-w-[170px] text-xs text-slate-400">{tr('bank.rem.booked', { parts: t.remainderParts.map((p: RemainderPart) => `${p.account} ${formatMoney(lang, p.amount)}`).join(', ') })}
                          <button type="button" onClick={() => undoRemainder(t)} className="block underline hover:text-slate-200">{tr('bank.rem.undo')}</button>
                        </div>}
                      </>}
                    </td>
                    <td className="py-2.5 px-3 text-slate-400 font-sans">
                      <span className="font-mono text-sm font-bold text-emerald-400" title={accountNames.get(t.counter) || tr('bank.formCounter')}>{t.counter}</span>
                      <div className="max-w-[130px] truncate text-xs text-slate-400" title={accountNames.get(t.counter)}>{accountNames.get(t.counter)}</div>
                      <div className="whitespace-nowrap font-mono text-xs text-slate-500">{tr('bank.bankSide', { code: t.correspondenceAccountCode || '2710' })}</div>
                    </td>
                    <td className="py-2.5 px-3 font-sans text-slate-300"><div className="max-w-[90px] truncate" title={t.accountingBankInternalName}>{/^[A-Z]{2}\d{10,}$/.test(t.accountingBankInternalName || '') ? `…${t.accountingBankInternalName.slice(-4)}` : t.accountingBankInternalName || '—'}</div></td>
                    <td className="py-2.5 px-3 font-sans text-slate-400 max-w-[115px] truncate" title={t.notes}>
                      {t.notes || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          onClick={() => openEditModal(t)}
                          className="p-1 hover:bg-slate-800 rounded text-slate-400 hover:text-emerald-400 transition-colors"
                          title={tr('bank.edit')}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDelete(t)}
                          className="p-1 hover:bg-slate-800 rounded text-slate-400 hover:text-rose-400 transition-colors"
                          title={tr('bank.delete')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {paginatedTransactions.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400 font-sans">
                    {tr('bank.empty')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <TablePagination
          currentPage={currentPage}
          pageSize={pageSize}
          totalItems={filteredAndSorted.length}
          onPageChange={setCurrentPage}
          onExport={format => downloadTable(format, 'bankas', [{header:tr('bank.csvDate'),key:'date'},{header:tr('bank.csvNumber'),key:'number'},{header:tr('bank.csvPayee'),key:'clientName'},{header:tr('bank.csvCode'),key:'clientCode'},{header:tr('bank.csvSum'),key:'sum',money:true},{header:tr('bank.csvAccount'),key:'correspondenceAccountCode'},{header:tr('bank.formCounter'),key:'counter'},{header:tr('bank.proof'),key:'proofText'},{header:tr('bank.proofDOC'),key:'documents'},{header:tr('bank.csvBank'),key:'accountingBankInternalName'},{header:tr('bank.csvPurpose'),key:'notes'}], filteredAndSorted.map(t => ({ ...t, documents: (t.documents || []).map((d: LinkedDocument) => d.label).join(', '), proofText: t.proof === 'OLD' ? '' : tr(`bank.proof${proofKey(t)}`) })))}
          onPageSizeChange={(newSize) => { setPageSize(newSize); setCurrentPage(1); }}
        />
      </div>

      <BankSyncPanel onImported={() => router.refresh()} />
      <BankStatementImport onImported={() => router.refresh()} />
      <BankRulesPanel onApplied={() => router.refresh()} />

      {remainderTx && <BankRemainderDialog row={remainderTx} accountNames={accountNames} onClose={() => setRemainderTx(null)} onSaved={row => { replaceRow(row); setRemainderTx(null); }} />}

      {/* Modal: Create/Edit Bank Transaction */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl text-slate-100">
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <Landmark className="w-5 h-5 text-emerald-400" />
                <span>{editingTx ? tr('bank.modalEdit') : tr('bank.modalNew')}</span>
              </h3>
              <button aria-label={tr('common.close')} 
                onClick={() => setIsModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="mt-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSave} className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 font-semibold mb-1">{tr('bank.formType')}</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, type: 'IN' })}
                      className={`py-2 rounded-lg font-bold text-center transition-colors ${
                        formData.type === 'IN' 
                          ? 'bg-emerald-600 text-white' 
                          : 'bg-slate-950 text-slate-400 border border-slate-700'
                      }`}
                    >
                      {tr('bank.typeIn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, type: 'OUT' })}
                      className={`py-2 rounded-lg font-bold text-center transition-colors ${
                        formData.type === 'OUT' 
                          ? 'bg-rose-600 text-white' 
                          : 'bg-slate-950 text-slate-400 border border-slate-700'
                      }`}
                    >
                      {tr('bank.typeOut')}
                    </button>
                  </div>
                </div>
                <div>
                  <label htmlFor="bank-client-5" className="block text-slate-300 font-semibold mb-1">{tr('bank.formSum')}</label>
                  <input id="bank-client-5"
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={formData.sum}
                    onChange={(e) => setFormData({ ...formData, sum: parseFloat(e.target.value) || 0 })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono text-right focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="bank-client-6" className="block text-slate-300 font-semibold mb-1">{tr('bank.formDate')}</label>
                  <input id="bank-client-6"
                    type="date"
                    required
                    value={formData.date}
                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="bank-client-7" className="block text-slate-300 font-semibold mb-1">{tr('bank.formDoc')}</label>
                  <input id="bank-client-7"
                    type="text"
                    value={formData.number}
                    onChange={(e) => setFormData({ ...formData, number: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="bank-client-8" className="block text-slate-300 font-semibold mb-1">{tr('bank.formPayee')}</label>
                  <input id="bank-client-8"
                    type="text"
                    placeholder="UAB Partneris"
                    list="sug-clients"
                    value={formData.clientName}
                    onChange={(e) => setFormData({ ...formData, clientName: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="bank-client-9" className="block text-slate-300 font-semibold mb-1">{tr('bank.formCode')}</label>
                  <input id="bank-client-9"
                    type="text"
                    placeholder="301234567"
                    value={formData.clientCode}
                    onChange={(e) => setFormData({ ...formData, clientCode: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="bank-client-10" className="block text-slate-300 font-semibold mb-1">{tr('bank.formBank')}</label>
                  <input id="bank-client-10"
                    type="text"
                    list="sug-bank-names"
                    value={formData.accountingBankInternalName}
                    placeholder="Bank"
                    onChange={(e) => setFormData({ ...formData, accountingBankInternalName: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="bank-client-11" className="block text-slate-300 font-semibold mb-1">{tr('bank.formAccount')}</label>
                  <input id="bank-client-11"
                    type="text"
                    list="sug-accounts"
                    value={formData.correspondenceAccountCode}
                    onChange={(e) => setFormData({ ...formData, correspondenceAccountCode: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="bank-counter" className="block text-slate-300 font-semibold mb-1">{tr('bank.formCounter')}</label>
                <input
                  id="bank-counter"
                  type="text"
                  list="sug-accounts"
                  value={formData.counterAccount}
                  placeholder={formData.type === 'OUT' ? '4430' : '2410'}
                  onChange={(e) => setFormData({ ...formData, counterAccount: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                />
                <p className="mt-1 text-xs text-slate-400">{tr('bank.formCounterHint')}</p>
              </div>

              <div>
                <label htmlFor="bank-client-12" className="block text-slate-300 font-semibold mb-1">{tr('bank.formPurpose')}</label>
                <textarea id="bank-client-12"
                  rows={2}
                  placeholder={tr('bank.purposePlaceholder')}
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-emerald-500 resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 rounded-lg"
                >
                  {tr('bank.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg disabled:opacity-50 transition-colors"
                >
                  {submitting ? tr('bank.saving') : (editingTx ? tr('bank.save') : tr('bank.addTx'))}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
