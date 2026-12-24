'use client';

import { todayVilnius } from '@/lib/dates';
import { formatMoney } from '@/lib/i18n/translate';
import React, { useEffect, useState, useMemo } from 'react';
import { SuggestionLists } from '@/components/SuggestionLists';
import type { PurchaseCatalogItem, Suggestions } from '@/lib/suggestions';
import { PurchaseXmlImport } from '@/components/PurchaseXmlImport';
import { CreditNoteDialog } from '@/components/CreditNoteDialog';
import { 
  Search, 
  ShoppingCart, 
  Plus, 
  Edit3, 
  Trash2, 
  X, 
  AlertCircle,
  Filter,
  RotateCcw,
  Paperclip,
  ChatText
} from '@/components/icons';
import { getNextDocumentNumber } from '@/lib/numbering';
import { useI18n } from '@/lib/i18n/client';
import { LOCALES } from '@/lib/i18n/config';
import { SortableTh, compareValues, TablePagination, SortDirection, usePageSize, downloadTable } from '@/components/TableSort';
import { askConfirm } from '@/components/ConfirmHost';
import { BulkBar, bulkButton, PickPage, usePicked } from '@/components/Bulk';
import { BulkCostObject } from '@/components/BulkCostObject';
import { DocumentTalk, stateTone } from '@/components/DocumentTalk';
import { PurchaseBankMatches } from '@/components/PurchaseBankMatches';
import Link from 'next/link';
import { PaymentProofButton } from '@/components/PaymentProofButton';
import { useRouter } from 'next/navigation';
import { PeriodBar } from '@/components/PeriodBar';
import type { ListPeriod } from '@/lib/list-period';
import { displayPrice, editablePrice, lineSum, typedPrice } from '@/lib/line-price';

// Own-funds payment, evidence type and cash receipt fields of a purchase (empty string = not set).
const EMPTY_EXTRAS = { paidBy: '', paidByName: '', reimbursedAt: '', evidenceType: '', paymentMethod: '', cardLast4: '', cashRegisterNo: '', receiptNo: '', documentTime: '' };

// Shared classes of the create/edit modal.
const fieldCls = 'w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-emerald-500';
const cellCls = 'w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-emerald-500';
const numCellCls = `${cellCls} text-right font-mono [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`;
const sectionHeadingCls = 'text-xs font-bold text-slate-400 border-b border-slate-800 pb-1';
const helpCls = 'block mt-1 text-xs font-normal text-slate-500';
const itemGridCls = 'sm:grid-cols-[minmax(0,1fr)_5.5rem_7rem_5rem_6.5rem_2rem]';

export function PurchasesClient({ 
  initialPurchases,
  period,
  companyMode,
  accounts,
  warehouses,
  itemsByPurchaseId,
  clientsList = [],
  companyId,
  suggest = {},
  catalog = []
}: { 
  initialPurchases: any[];
  period: ListPeriod;
  companyMode: string;
  accounts: { code: string; name: string }[];
  warehouses: string[];
  itemsByPurchaseId: Record<number,any[]>;
  clientsList?: any[];
  companyId: number;
  suggest?: Suggestions;
  catalog?: PurchaseCatalogItem[];
}) {
  const { t, lang } = useI18n();
  const [talkOpenId, setTalkOpenId] = useState<number | null>(null);
  const [approvalFilter, setApprovalFilter] = useState('ALL');
  const [bankOpenId, setBankOpenId] = useState<number | null>(null);
  const num = (n: number) => n.toLocaleString(LOCALES[lang], { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const [purchases, setPurchases] = useState(initialPurchases);
  const router = useRouter();
  // A refresh after linking in the suggestions panel brings new server rows: only their bank fields are taken, local edits stay.
  useEffect(() => {
    const fresh = new Map(initialPurchases.map((x: { id: number; bankPaid?: number | null; bankDate?: string | null; dueAmount?: number | null }) => [x.id, x]));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- merge refreshed server data
    setPurchases(list => list.map(x => { const f = fresh.get(x.id); return f ? { ...x, bankPaid: f.bankPaid, bankDate: f.bankDate, dueAmount: f.dueAmount } : x; }));
  }, [initialPurchases]);
  // After linking or unlinking a bank line in the row panel, the row's bank mark is recomputed from the linked lines.
  async function refreshBankPaid(id: number) {
    const res = await fetch(`/api/purchases/${id}/bank-matches`, { cache: 'no-store' });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) return;
    const linked = (data.linked ?? []) as { amount: number; date: string }[];
    const bankPaid = Math.round(linked.reduce((sum, l) => sum + Number(l.amount), 0) * 100) / 100;
    const bankDate = linked.reduce<string | null>((max, l) => (!max || l.date > max ? l.date : max), null);
    setPurchases(list => list.map(x => (x.id === id ? { ...x, bankPaid, bankDate } : x)));
  }
  const [proofError, setProofError] = useState('');
  // A proof of payment was uploaded for the row: its count of originals and the mark change without a reload.
  function markProof(id: number) {
    setPurchases(list => list.map(x => (x.id === id ? { ...x, hasPaymentProof: true, originalsCount: (x.originalsCount ?? 0) + 1 } : x)));
  }
  const [itemsMap,setItemsMap]=useState(itemsByPurchaseId);
  const [creditPurchase, setCreditPurchase] = useState<any | null>(null);

  // Search & Filter state
  const [search, setSearch] = useState('');
  const [selectedSeries, setSelectedSeries] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [minSum, setMinSum] = useState('');
  const [maxSum, setMaxSum] = useState('');
  const [onlyWithReceipt, setOnlyWithReceipt] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  // Sorting state
  const [sortField, setSortField] = useState<string>('purchaseDate');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize('purchases', 50);

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingPurchase, setEditingPurchase] = useState<any | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [formData, setFormData] = useState({
    series: 'SF',
    number: '',
    purchaseDate: todayVilnius(),
    clientName: '',
    clientCode: '',
    notes: '',
    deductionPercent: companyMode==='STANDARD_VAT'?100:0,
    debitAccount: '',
    warehouseName: 'Pagrindinis',
    ...EMPTY_EXTRAS,
    // Default line rate here and in the new/added rows below: a form suggestion, not a legal parameter (the stored rate is
    // classified for i.SAF and FR0600 through the rules registry, lib/rules).
    items: [
      { itemName: t('purchases.defaultItem'), itemCode: '', quantity: 1, price: 50, vatRate: 21 }
    ]
  });

  // Extract distinct series
  const seriesList = useMemo(() => {
    const set = new Set<string>();
    for (const p of purchases) {
      if (p.series) set.add(p.series);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [purchases]);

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
    setSelectedSeries('ALL');
    setFromDate('');
    setToDate('');
    setMinSum('');
    setMaxSum('');
    setOnlyWithReceipt(false);
    setApprovalFilter('ALL');
    setCurrentPage(1);
  };

  const activeFiltersCount = [
    search.trim() !== '',
    selectedSeries !== 'ALL',
    fromDate !== '',
    toDate !== '',
    minSum !== '',
    maxSum !== '',
    onlyWithReceipt,
    approvalFilter !== 'ALL'
  ].filter(Boolean).length;

  const filteredAndSorted = useMemo(() => {
    const filtered = purchases.filter((p) => {
      if (selectedSeries !== 'ALL' && p.series !== selectedSeries) return false;
      if (fromDate && p.purchaseDate < fromDate) return false;
      if (toDate && p.purchaseDate > toDate) return false;
      if (minSum && Number(p.sumWithVat) < Number(minSum)) return false;
      if (maxSum && Number(p.sumWithVat) > Number(maxSum)) return false;
      if (onlyWithReceipt && !p.hasPaymentReceipt) return false;
      if (approvalFilter !== 'ALL' && p.approvalState !== approvalFilter) return false;

      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        (p.clientName && p.clientName.toLowerCase().includes(q)) ||
        (p.number && p.number.toLowerCase().includes(q)) ||
        (p.series && p.series.toLowerCase().includes(q)) ||
        (p.clientCode && p.clientCode.toLowerCase().includes(q)) ||
        (p.notes && p.notes.toLowerCase().includes(q))
      );
    });

    return filtered.sort((a, b) => {
      let valA: any = a[sortField];
      let valB: any = b[sortField];

      if (sortField === 'document') {
        valA = `${a.series || ''} ${a.number || ''}`;
        valB = `${b.series || ''} ${b.number || ''}`;
      } else if (sortField === 'sumWithVat' || sortField === 'sumWithoutVat' || sortField === 'vat') {
        valA = Number(valA) || 0;
        valB = Number(valB) || 0;
      }

      return compareValues(valA, valB, sortDirection);
    });
  }, [purchases, search, selectedSeries, fromDate, toDate, minSum, maxSum, onlyWithReceipt, approvalFilter, sortField, sortDirection]);

  const totals = useMemo(() => {
    return filteredAndSorted.reduce((acc, p) => ({
      withoutVat: acc.withoutVat + (Number(p.sumWithoutVat) || 0),
      vat: acc.vat + (Number(p.vat) || 0),
      withVat: acc.withVat + (Number(p.sumWithVat) || 0),
    }), { withoutVat: 0, vat: 0, withVat: 0 });
  }, [filteredAndSorted]);

  const paginatedPurchases = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredAndSorted.slice(start, start + pageSize);
  }, [filteredAndSorted, currentPage, pageSize]);

  const openCreateModal = () => {
    setEditingPurchase(null);
    setFormData({
      series: 'SF',
      number: getNextDocumentNumber(purchases, 'number', { seriesKey: 'series', series: 'SF', defaultWidth: 5 }),
      purchaseDate: todayVilnius(),
      clientName: '',
      clientCode: '',
      notes: '',
      deductionPercent: companyMode==='STANDARD_VAT'?100:0,
    debitAccount: '',
      warehouseName: 'Pagrindinis',
      ...EMPTY_EXTRAS,
      items: [
        { itemName: t('purchases.defaultItem'), itemCode: '', quantity: 1, price: 50, vatRate: 21 }
      ]
    });
    setErrorMsg('');
    setIsModalOpen(true);
  };

  const openEditModal = (p: any) => {
    setEditingPurchase(p);
    setFormData({
      series: p.series || '',
      number: p.number || '',
      purchaseDate: p.purchaseDate || todayVilnius(),
      clientName: p.clientName || '',
      clientCode: p.clientCode || '',
      notes: p.notes || '',
      deductionPercent: p.deductionPercent ?? ((p.buyerVatMode || companyMode)==='STANDARD_VAT'?100:0),
      debitAccount: p.debitAccount || '',
      warehouseName: p.warehouseName || 'Pagrindinis',
      paidBy: p.paidBy || '', paidByName: p.paidByName || '', reimbursedAt: p.reimbursedAt || '', evidenceType: p.evidenceType || '', paymentMethod: p.paymentMethod || '',
      cardLast4: p.cardLast4 || '', cashRegisterNo: p.cashRegisterNo || '', receiptNo: p.receiptNo || '', documentTime: p.documentTime || '',
      items: (itemsMap[p.id] || []).map(it=>({...it,price:editablePrice(it),vatRate:it.vatRate ?? (it.sumWithoutVat ? Math.round((it.sumWithVat/it.sumWithoutVat-1)*10000)/100 : 0)}))
    });
    setErrorMsg('');
    setIsModalOpen(true);
  };

  // A link from the bank page (?open=ID) shows that purchase right away.
  useEffect(() => {
    const id = Number(new URLSearchParams(window.location.search).get('open'));
    const purchase = id > 0 && initialPurchases.find((p: any) => p.id === id);
    if (purchase) void Promise.resolve().then(() => openEditModal(purchase));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the page is opened
  }, []);

  const handleAddItemRow = () => {
    setFormData({
      ...formData,
      items: [
        ...formData.items,
        { itemName: '', itemCode: '', quantity: 1, price: 0, vatRate: 21 }
      ]
    });
  };

  const handleRemoveItemRow = (idx: number) => {
    if (formData.items.length <= 1) return;
    setFormData({
      ...formData,
      items: formData.items.filter((_, i) => i !== idx)
    });
  };

  const handleItemChange = (idx: number, field: string, val: any) => {
    const updated = [...formData.items];
    updated[idx] = { ...updated[idx], [field]: val };
    setFormData({ ...formData, items: updated });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.number.trim()) {
      setErrorMsg(t('purchases.errNumber'));
      return;
    }
    setSubmitting(true);
    setErrorMsg('');

    try {
      if (editingPurchase) {
        const res = await fetch(`/api/purchases/${editingPurchase.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(formData)
        });
        const data = await res.json();
      if(res.ok && data.purchase && data.items)setItemsMap(prev=>({...prev,[data.purchase.id]:data.items}));
        if (!res.ok) throw new Error(data.error || t('purchases.errUpdate'));
        if (data.droppedTaxCodes?.length) window.alert(t('tax.codes.dropped', { list: data.droppedTaxCodes.map((d: { itemName: string; taxCode: string }) => `${d.itemName}: ${d.taxCode}`).join(', ') }));
        setPurchases(purchases.map(p => p.id === editingPurchase.id ? { ...p, ...data.purchase } : p));
      } else {
        const res = await fetch('/api/purchases', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...formData, ...Object.fromEntries(Object.keys(EMPTY_EXTRAS).map(k => [k, undefined])), companyId })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t('purchases.errCreate'));
        if(data.items)setItemsMap(prev=>({...prev,[data.purchase.id]:data.items}));
        setPurchases([data.purchase, ...purchases]);
      }

      setIsModalOpen(false);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (p: any) => {
    if (!await askConfirm(t('purchases.confirmDelete', { doc: `${p.series} ${p.number}` }))) return;
    try {
      const res = await fetch(`/api/purchases/${p.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('purchases.errDelete'));
      setPurchases(purchases.filter(item => item.id !== p.id));
    } catch (err: any) {
      alert(err.message);
    }
  };

  const formSubtotal = formData.items.reduce((acc, it) => acc + (Number(it.quantity || 1) * Number(it.price || 0)), 0);
  const formVat = formData.items.reduce((acc, it) => acc + (Number(it.quantity || 1) * Number(it.price || 0) * (Number(it.vatRate || 0) / 100)), 0);
  const formTotal = formSubtotal + formVat;

  const exportColumns = [{header:t('purchases.series'),key:'series'},{header:t('purchases.csvNumber'),key:'number'},{header:t('purchases.date'),key:'purchaseDate'},{header:t('purchases.supplier'),key:'clientName'},{header:t('purchases.companyCode'),key:'clientCode'},{header:t('purchases.exVatCol'),key:'sumWithoutVat',money:true},{header:t('purchases.vatCol'),key:'vat',money:true},{header:t('purchases.incVatCol'),key:'sumWithVat',money:true}];
  const pick = usePicked<any>(filteredAndSorted);
  const [bulkCost, setBulkCost] = useState(false);

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      <SuggestionLists lists={{ 'sug-purchase-series': suggest.purchaseSeries, 'sug-purchase-items': catalog.map(c => ({ value: c.name, label: formatMoney(lang, c.price) + (c.code ? ' · ' + c.code : '') })) }} />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-start gap-2 sm:items-center">
            <ShoppingCart className="w-6 h-6 mt-0.5 shrink-0 sm:mt-0 text-emerald-400" />
            <span>{t('purchases.title')}</span>
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            {t('purchases.inPeriod', { count: purchases.length })}
          </p>
        </div>
        <button
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm transition-colors self-start"
        >
          <Plus className="w-4 h-4" />
          <span>{t('purchases.addNew')}</span>
        </button>
      </div>

      <div className="flex flex-wrap gap-4 text-sm font-semibold">
        <Link href="/purchase-documents" className="text-emerald-300 underline">{t('docs.receivedDocumentsLink')}</Link>
        <Link href="/purchases/reimbursements" className="text-emerald-300 underline">{t('docs.reimbursementsLink')}</Link>
      </div>

      <PurchaseXmlImport companyId={companyId} warehouses={warehouses} />

      <PeriodBar period={period} basePath="/purchases" shown={period.from || period.to ? t('purchases.periodShown', { from: period.from ?? '…', to: period.to ?? '…' }) : t('purchases.periodShownAll')} />

      {/* Filter Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row items-center justify-between gap-3">
          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
            <input aria-label={t('purchases.searchPlaceholder')}
              type="text"
              placeholder={t('purchases.searchPlaceholder')}
              value={search}
              onChange={(e) => { setSearch(e.target.value); setCurrentPage(1); }}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-9 pr-8 py-2 text-xs text-slate-100 placeholder-slate-400 focus:outline-none focus:border-emerald-500"
            />
            {search && (
              <button aria-label={t('common.clearSearch')} 
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto flex-wrap">
            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-300">
              <span className="text-slate-400">{t('purchases.series')}:</span>
              <select aria-label={t('purchases.series')}
                value={selectedSeries}
                onChange={(e) => { setSelectedSeries(e.target.value); setCurrentPage(1); }}
                className="bg-transparent text-emerald-400 font-bold focus:outline-none cursor-pointer"
              >
                {seriesList.map(s => (
                  <option key={s} value={s} className="bg-slate-900 text-slate-200">
                    {s === 'ALL' ? t('purchases.allSeries') : s}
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
              <span>{t('purchases.filters')}</span>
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
                title={t('purchases.clearFilters')}
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t('purchases.reset')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Advanced Filters */}
        {showAdvancedFilters && (
          <div className="pt-3 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label htmlFor="purchases-client-1" className="block text-slate-400 font-medium mb-1">{t('purchases.dateFrom')}</label>
              <input id="purchases-client-1"
                type="date"
                value={fromDate}
                onChange={(e) => { setFromDate(e.target.value); setCurrentPage(1); }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="purchases-client-2" className="block text-slate-400 font-medium mb-1">{t('purchases.dateTo')}</label>
              <input id="purchases-client-2"
                type="date"
                value={toDate}
                onChange={(e) => { setToDate(e.target.value); setCurrentPage(1); }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="purchases-client-3" className="block text-slate-400 font-medium mb-1">{t('purchases.sumFrom')}</label>
              <input id="purchases-client-3"
                type="number"
                placeholder="0.00"
                value={minSum}
                onChange={(e) => { setMinSum(e.target.value); setCurrentPage(1); }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="purchases-client-4" className="block text-slate-400 font-medium mb-1">{t('purchases.sumTo')}</label>
              <input id="purchases-client-4"
                type="number"
                placeholder="99999.00"
                value={maxSum}
                onChange={(e) => { setMaxSum(e.target.value); setCurrentPage(1); }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:outline-none focus:border-emerald-500"
              />
            </div>
            <label className="flex items-center gap-2 text-slate-300 font-medium sm:col-span-2 md:col-span-4">
              <input type="checkbox" checked={onlyWithReceipt} onChange={(e) => { setOnlyWithReceipt(e.target.checked); setCurrentPage(1); }} className="accent-emerald-500" />
              {t('purchases.onlyWithReceipt')}
            </label>
            <label className="block font-medium text-slate-400">{t('approvals.filter')}
              <select value={approvalFilter} onChange={(e) => { setApprovalFilter(e.target.value); setCurrentPage(1); }} className="mt-1 w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-500">
                <option value="ALL">{t('approvals.filterAll')}</option>
                {['PENDING', 'APPROVED', 'REJECTED'].map(s => <option key={s} value={s}>{t(`approvals.state_${s}`)}</option>)}
              </select>
            </label>
          </div>
        )}

        {/* Live Filter Summary Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-slate-800/60 text-slate-400">
          <div>
            {t('purchases.found', { shown: filteredAndSorted.length, total: purchases.length })}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono">
            <span>{t('purchases.exVat')}: <strong className="text-slate-200">{formatMoney(lang, totals.withoutVat)}</strong></span>
            <span>{t('purchases.vat')}: <strong className="text-slate-200">{formatMoney(lang, totals.vat)}</strong></span>
            <span>{t('purchases.incVat')}: <strong className="text-rose-400 text-sm font-bold">{formatMoney(lang, totals.withVat)}</strong></span>
          </div>
        </div>
      </div>

      {proofError && <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{proofError}</p>}
      <PurchaseBankMatches onChange={() => router.refresh()} />

      {/* Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="cards w-full text-left text-xs">
            <thead className="text-xs bg-slate-950/80 text-slate-400 border-b border-slate-800">
              <tr>
                <th className="w-8 py-2.5 px-2 text-center"><PickPage rows={paginatedPurchases} pick={pick} /></th>
                <SortableTh field="document" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {t('purchases.document')}
                </SortableTh>
                <SortableTh field="purchaseDate" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {t('purchases.date')}
                </SortableTh>
                <SortableTh field="clientName" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {t('purchases.supplierPartner')}
                </SortableTh>
                <SortableTh field="sumWithoutVat" currentField={sortField} currentDirection={sortDirection} onSort={handleSort} align="right">
                  {t('purchases.exVatCol')}
                </SortableTh>
                <SortableTh field="vat" currentField={sortField} currentDirection={sortDirection} onSort={handleSort} align="right">
                  {t('purchases.vatCol')}
                </SortableTh>
                <SortableTh field="sumWithVat" currentField={sortField} currentDirection={sortDirection} onSort={handleSort} align="right">
                  {t('purchases.total')}
                </SortableTh>
                <th className="py-2.5 px-3 text-center w-24">{t('purchases.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {paginatedPurchases.map((p) => (
                <React.Fragment key={p.id}>
                <tr className="hover:bg-slate-800/40 transition-colors">
                  <td className="py-2.5 px-2 text-center"><input type="checkbox" checked={pick.has(p.id)} onChange={() => pick.toggle(p.id)} aria-label={t('bulk.pickRow', { doc: `${p.series ?? ''} ${p.number}`.trim() })} className="h-4 w-4 cursor-pointer accent-emerald-500" /></td>
                  <td className="py-2.5 px-3 font-semibold text-white">
                    <span className="text-slate-400 mr-1">{p.series}</span>
                    <span>{p.number}</span>
                  </td>
                  <td className="py-2.5 px-3 text-slate-300 font-sans text-xs whitespace-nowrap">
                    <div className="flex items-center gap-1.5">
                      <span>{p.purchaseDate}</span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-200 font-sans">
                    <div className="font-semibold text-xs truncate max-w-[240px]" title={p.clientName}>
                      {p.clientName || '—'}
                    </div>
                    {p.clientCode && (
                      <div className="text-xs text-slate-400 font-mono">{t('purchases.codeLabel', { code: p.clientCode })}</div>
                    )}
                    {p.paidBy === 'PERSON' && <div className={`text-xs font-sans ${p.reimbursedAt ? 'text-emerald-400' : 'text-amber-300'}`}>{p.reimbursedAt ? t('docs.reimbursedOn', { name: p.paidByName, date: p.reimbursedAt }) : t('docs.paidByPersonOwed', { name: p.paidByName })}</div>}
                    {p.paidBy === 'PERSON' && <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs font-sans">{p.hasPaymentProof ? <span className="text-emerald-400">✓ {t('docs.proofPresent')}</span> : <><span className="text-amber-300">⚠ {t('docs.proofMissing')}</span><PaymentProofButton purchaseId={p.id} companyId={companyId} onDone={() => markProof(p.id)} onError={setProofError} className="rounded border border-slate-600 px-1.5 py-0.5 font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50" /></>}</div>}
                    {p.approvalState && <div className={`text-xs font-sans font-semibold ${stateTone(p.approvalState)}`}>{t(`approvals.state_${p.approvalState}`)}</div>}
                    {p.evidenceType === 'RECEIPT' && <div className="text-xs text-slate-400 font-sans">{t('docs.evidenceReceipt')}</div>}
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-300">
                    {formatMoney(lang, Number(p.sumWithoutVat || 0))}
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-400">
                    {formatMoney(lang, Number(p.vat || 0))}
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-rose-400 text-sm">
                    {formatMoney(lang, Number(p.sumWithVat || 0))}
                    {p.foreignCurrency && p.foreignCurrency !== 'EUR' && p.foreignGross != null && <div className="whitespace-nowrap text-xs font-semibold text-slate-300" title={t('purchases.foreignTitle')}>{Number(p.foreignGross).toLocaleString(LOCALES[lang], { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {p.foreignCurrency}</div>}
                    {Number(p.bankPaid) > 0 && (() => {
                      const full = Number(p.bankPaid) >= Number(p.dueAmount ?? p.sumWithVat) - 0.005;
                      const date = String(p.bankDate || '').slice(0, 10);
                      const text = full ? t('purchases.bankPaid', { date }) : t('purchases.bankPartial', { paid: formatMoney(lang, Number(p.bankPaid)), due: formatMoney(lang, Number(p.dueAmount ?? p.sumWithVat)) });
                      return <div className={`mt-0.5 whitespace-nowrap font-sans text-xs font-semibold ${full ? 'text-emerald-400' : 'text-amber-300'}`} title={t('purchases.bankPaidTitle', { paid: formatMoney(lang, Number(p.bankPaid)), date })}>{full ? '✓ ' : ''}{text}</div>;
                    })()}
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    <div className="flex items-center justify-center gap-1">
                      {(p.originalsCount ?? 0) > 1 && <span className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-bold text-emerald-300 bg-emerald-950 border border-emerald-800" title={p.hasPaymentReceipt ? t('purchases.originalsInvoiceReceipt') : t('purchases.originalsCount', { n: p.originalsCount })} aria-label={p.hasPaymentReceipt ? t('purchases.originalsInvoiceReceipt') : t('purchases.originalsCount', { n: p.originalsCount })}><Paperclip className="w-3 h-3" />{p.originalsCount}</span>}
                      {(p.documents?.length ? p.documents : p.documentId ? [{ id: p.documentId, role: 'PRIMARY' }] : []).map((d: { id: number; role: string }, i: number) => <a key={d.id} href={`/api/purchase-documents/${d.id}/file`} target="_blank" rel="noreferrer" className="px-1.5 py-0.5 hover:bg-slate-800 rounded text-xs font-bold text-sky-300" title={`${t('docs.openOriginal')} · ${t(`docs.role_${d.role}`)}`}>{i === 0 ? t('docs.originalShort') : ''}{i === 0 && (p.documents?.length ?? 0) > 1 ? ' · ' : ''}{(p.documents?.length ?? 0) > 1 ? t(`docs.roleShort_${d.role}`) : ''}</a>)}
                      {p.docType !== 'KS' && p.paidBy !== 'PERSON' && (
                        <button
                          onClick={() => setBankOpenId(bankOpenId === p.id ? null : p.id)}
                          className="px-1.5 py-0.5 hover:bg-slate-800 rounded text-xs font-bold text-sky-300 transition-colors"
                          title={t('bank.pm.rowTitle')}
                        >
                          {t('bank.pm.rowButton')}
                        </button>
                      )}
                      {p.docType !== 'KS' && (
                        <button
                          onClick={() => setCreditPurchase(p)}
                          className="px-1.5 py-0.5 hover:bg-slate-800 rounded text-xs font-bold text-amber-400 transition-colors"
                          title={t('purchases.creditTitle')}
                        >
                          KS
                        </button>
                      )}
                      <button
                        onClick={() => setTalkOpenId(talkOpenId === p.id ? null : p.id)}
                        aria-expanded={talkOpenId === p.id}
                        className={`inline-flex items-center gap-0.5 p-1 hover:bg-slate-800 rounded font-sans text-xs font-bold hover:text-emerald-400 transition-colors ${p.commentCount ? 'text-emerald-300' : 'text-slate-400'}`}
                        title={t('approvals.rowTitle')}
                      >
                        <ChatText className="w-3.5 h-3.5" />{p.commentCount > 0 && p.commentCount}
                      </button>
                      <button
                        onClick={() => openEditModal(p)}
                        className="p-1 hover:bg-slate-800 rounded text-slate-400 hover:text-emerald-400 transition-colors"
                        title={t('purchases.edit')}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDelete(p)}
                        className="p-1 hover:bg-slate-800 rounded text-slate-400 hover:text-rose-400 transition-colors"
                        title={t('purchases.delete')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
                {bankOpenId === p.id && <tr><td colSpan={8} className="px-3 py-2"><PurchaseBankMatches purchaseId={p.id} onChange={() => refreshBankPaid(p.id)} /></td></tr>}
                {talkOpenId === p.id && <tr><td colSpan={8} className="px-3 py-3"><DocumentTalk companyId={companyId} type="PURCHASE" id={p.id} sum={Number(p.sumWithVat)} onChange={talk => setPurchases(list => list.map(x => x.id === p.id ? { ...x, approvalState: talk.state, commentCount: talk.comments.filter(c => c.kind === 'COMMENT').length } : x))} /></td></tr>}
                </React.Fragment>
              ))}
              {paginatedPurchases.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400 font-sans">
                    {t('purchases.noneFound')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <TablePagination
          currentPage={currentPage}
          pageSize={pageSize}
          totalItems={filteredAndSorted.length}
          onPageChange={setCurrentPage}
          onExport={format => downloadTable(format, 'pirkimai', exportColumns, filteredAndSorted)}
          onPageSizeChange={(newSize) => { setPageSize(newSize); setCurrentPage(1); }}
        />
      </div>

      <BulkBar rows={filteredAndSorted} pick={pick} sum={formatMoney(lang, pick.picked.reduce((a, p) => a + (Number(p.sumWithVat) || 0), 0))}>
        <button type="button" onClick={() => downloadTable('xlsx', 'pirkimai', exportColumns, pick.picked)} className={bulkButton}>Excel</button>
        <button type="button" onClick={() => setBulkCost(true)} className={bulkButton}>{t('bulk.cost')}</button>
      </BulkBar>
      {bulkCost && <BulkCostObject companyId={companyId} type="PURCHASE" items={pick.picked.map(p => ({ id: p.id, label: `${p.series ?? ''} ${p.number}`.trim() }))} onClose={() => setBulkCost(false)} />}

      {/* Modal: Create / Edit Purchase */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-4xl w-full shadow-2xl text-slate-100 max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-slate-800">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <ShoppingCart className="w-5 h-5 text-emerald-400" />
                <span>{editingPurchase ? t('purchases.editTitle') : t('purchases.newTitle')}</span>
              </h3>
              <button aria-label={t('common.close')}
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 text-xs">
              <div className="overflow-y-auto flex-1 px-4 sm:px-6 py-5 space-y-7">
                {errorMsg && (
                  <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* Supplier and document */}
                <section className="space-y-3">
                  <h4 className={sectionHeadingCls}>{t('purchases.sectionSupplier')}</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label htmlFor="purchases-client-5" className="block text-slate-400 font-semibold mb-1">{t('purchases.series')}</label>
                      <input id="purchases-client-5"
                        type="text"
                        list="sug-purchase-series"
                        value={formData.series}
                        onChange={(e) => setFormData({ ...formData, series: e.target.value.toUpperCase() })}
                        className={`${fieldCls} font-mono uppercase`}
                      />
                    </div>
                    <div>
                      <label htmlFor="purchases-client-6" className="block text-slate-400 font-semibold mb-1">{t('purchases.docNo')}</label>
                      <input id="purchases-client-6"
                        type="text"
                        required
                        value={formData.number}
                        onChange={(e) => setFormData({ ...formData, number: e.target.value })}
                        className={`${fieldCls} font-mono`}
                      />
                    </div>
                    <div>
                      <label htmlFor="purchases-client-7" className="block text-slate-400 font-semibold mb-1">{t('purchases.purchaseDate')}</label>
                      <input id="purchases-client-7"
                        type="date"
                        required
                        value={formData.purchaseDate}
                        onChange={(e) => setFormData({ ...formData, purchaseDate: e.target.value })}
                        className={fieldCls}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="purchases-client-8" className="block text-slate-400 font-semibold mb-1">{t('purchases.supplierName')}</label>
                      <input id="purchases-client-8"
                        type="text"
                        list="purchase-clients-datalist"
                        placeholder={t('purchases.supplierPlaceholder')}
                        value={formData.clientName}
                        onChange={(e) => {
                          const val = e.target.value;
                          const matched = clientsList.find((c: any) => c.name.toLowerCase() === val.toLowerCase());
                          if (matched) {
                            setFormData({ ...formData, clientName: matched.name, clientCode: matched.code || '' });
                          } else {
                            setFormData({ ...formData, clientName: val });
                          }
                        }}
                        className={fieldCls}
                      />
                      <datalist id="purchase-clients-datalist">
                        {clientsList.map((c: any) => (
                          <option key={c.id} value={c.name}>{c.code ? t('purchases.codeLabel', { code: c.code }) : ''}</option>
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label htmlFor="purchases-client-9" className="block text-slate-400 font-semibold mb-1">{t('purchases.companyCode')}</label>
                      <input id="purchases-client-9"
                        type="text"
                        placeholder="301234567"
                        value={formData.clientCode}
                        onChange={(e) => setFormData({ ...formData, clientCode: e.target.value })}
                        className={`${fieldCls} font-mono`}
                      />
                    </div>
                  </div>
                </section>

                {/* Items */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-1">
                    <h4 className="text-xs font-bold text-slate-400">{t('purchases.itemsHeading')}</h4>
                    <button
                      type="button"
                      onClick={handleAddItemRow}
                      className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300 font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t('purchases.addRow')}</span>
                    </button>
                  </div>

                  <div className={`hidden sm:grid ${itemGridCls} gap-2 px-2 text-xs font-semibold text-slate-400`}>
                    <span>{t('purchases.colName')}</span>
                    <span className="text-right">{t('purchases.colQty')}</span>
                    <span className="text-right">{t('purchases.colPrice')}</span>
                    <span className="text-right">{t('purchases.colVat')}</span>
                    <span className="text-right">{t('purchases.colSum')}</span>
                    <span />
                  </div>

                  <div className="space-y-2">
                    {formData.items.map((it, idx) => {
                      const rowNoVat = lineSum(it.quantity, it.price);
                      const rowWithVat = rowNoVat * (1 + (Number(it.vatRate) || 0) / 100);

                      return (
                        <div key={idx} className={`grid grid-cols-2 ${itemGridCls} gap-2 items-end sm:items-center bg-slate-950 p-2 rounded-lg border border-slate-800`}>
                          <div className="col-span-2 sm:col-span-1 min-w-0">
                            <input aria-label={t('purchases.itemPlaceholder')}
                              type="text"
                              required
                              placeholder={t('purchases.itemPlaceholder')}
                              list="sug-purchase-items"
                              value={it.itemName}
                              onChange={(e) => handleItemChange(idx, 'itemName', e.target.value)}
                              className={cellCls}
                            />
                          </div>
                          <label className="block">
                            <span className="sm:hidden text-xs text-slate-500">{t('purchases.colQty')}</span>
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              value={it.quantity}
                              onChange={(e) => handleItemChange(idx, 'quantity', parseFloat(e.target.value) || 0)}
                              className={numCellCls}
                            />
                          </label>
                          <label className="block">
                            <span className="sm:hidden text-xs text-slate-500">{t('purchases.colPrice')}</span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={displayPrice(it.price)}
                              onChange={(e) => handleItemChange(idx, 'price', typedPrice(e.target.value))}
                              className={numCellCls}
                            />
                          </label>
                          <label className="block">
                            <span className="sm:hidden text-xs text-slate-500">{t('purchases.colVat')}</span>
                            <select
                              value={it.vatRate}
                              onChange={(e) => handleItemChange(idx, 'vatRate', parseInt(e.target.value, 10))}
                              className={`${cellCls} text-right`}
                            >
                              {/* Rate choices of the line form (not a legal parameter, see lib/rules for how a stored rate is classified). */}
                              <option value={21}>21%</option>
                              <option value={9}>9%</option>
                              <option value={5}>5%</option>
                              <option value={0}>0%</option>
                            </select>
                          </label>
                          <div className="flex items-center justify-between sm:justify-end gap-2 pb-1.5 sm:pb-0">
                            <span className="sm:hidden text-xs text-slate-500">{t('purchases.colSum')}</span>
                            <span className="text-right font-mono font-semibold text-rose-400 text-xs whitespace-nowrap">{formatMoney(lang, rowWithVat)}</span>
                          </div>
                          <div className="col-span-2 sm:col-span-1 flex justify-end">
                            {formData.items.length > 1 && (
                              <button
                                type="button"
                                title={t('purchases.removeRow')}
                                aria-label={t('purchases.removeRow')}
                                onClick={() => handleRemoveItemRow(idx)}
                                className="p-1 hover:text-rose-400 text-slate-500"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* VAT and accounting */}
                <section className="space-y-3">
                  <h4 className={sectionHeadingCls}>{t('purchases.sectionTax')}</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block text-slate-300 font-semibold">{t('purchases.deductionPercent')}
                      <input type="number" min="0" max="100" step="0.01" value={formData.deductionPercent} disabled={(editingPurchase?.buyerVatMode || companyMode)!=='STANDARD_VAT'} onChange={e=>setFormData({...formData,deductionPercent:Number(e.target.value)})} className={`${fieldCls} mt-1 disabled:opacity-50`}/>
                      <span className={helpCls}>{t('purchases.deductionHint')}</span>
                    </label>
                    <label className="block text-slate-300 font-semibold">{t('purchases.debitAccount')}
                      <select value={formData.debitAccount} onChange={e=>setFormData({...formData,debitAccount:e.target.value})} className={`${fieldCls} mt-1`}><option value="">{t('purchases.defaultAccount')}</option>{accounts.map(a=><option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}</select>
                      <span className={helpCls}>{t('purchases.debitHint')}</span>
                    </label>
                  </div>
                </section>

                {/* Warehouse */}
                {warehouses.length > 0 && (
                  <section className="space-y-3">
                    <h4 className={sectionHeadingCls}>{t('purchases.sectionWarehouse')}</h4>
                    <label className="block text-slate-300 font-semibold sm:max-w-sm">{t('purchases.warehouse')}
                      <select value={formData.warehouseName} onChange={e=>setFormData({...formData,warehouseName:e.target.value})} className={`${fieldCls} mt-1`}><option value="Pagrindinis">Pagrindinis</option>{warehouses.filter(w=>w!=='Pagrindinis').map(w=><option key={w} value={w}>{w}</option>)}</select>
                      <span className={helpCls}>{t('purchases.warehouseHint')}</span>
                    </label>
                  </section>
                )}

                {/* Payment and document details */}
                {editingPurchase && (
                  <section className="space-y-3">
                    <h4 className={sectionHeadingCls}>{t('purchases.sectionPayment')}</h4>
                    <p className={helpCls}>{t('docs.extrasTitle')}</p>
                    <div className="grid gap-3 grid-cols-1 sm:grid-cols-3">
                      <label className="block text-slate-300">{t('docs.evidenceType')}
                        <select value={formData.evidenceType} onChange={e => setFormData({ ...formData, evidenceType: e.target.value })} className={`${fieldCls} mt-1`}><option value="">—</option><option value="INVOICE">{t('docs.evidenceInvoice')}</option><option value="RECEIPT">{t('docs.evidenceReceipt')}</option></select>
                      </label>
                      <label className="block text-slate-300">{t('docs.paymentMethod')}
                        <select value={formData.paymentMethod} onChange={e => setFormData({ ...formData, paymentMethod: e.target.value, cardLast4: e.target.value === 'CARD' ? formData.cardLast4 : '' })} className={`${fieldCls} mt-1`}><option value="">—</option>{['CARD', 'CASH', 'TRANSFER', 'OTHER'].map(m => <option key={m} value={m}>{t(`docs.pay_${m}`)}</option>)}</select>
                      </label>
                      <label className="block text-slate-300">{t('docs.cardLast4')}<input value={formData.cardLast4} maxLength={4} disabled={formData.paymentMethod !== 'CARD'} onChange={e => setFormData({ ...formData, cardLast4: e.target.value })} className={`${fieldCls} mt-1 disabled:opacity-40`} /></label>
                      <label className="block text-slate-300">{t('docs.cashRegisterNo')}<input value={formData.cashRegisterNo} onChange={e => setFormData({ ...formData, cashRegisterNo: e.target.value })} className={`${fieldCls} mt-1`} /></label>
                      <label className="block text-slate-300">{t('docs.receiptNo')}<input value={formData.receiptNo} onChange={e => setFormData({ ...formData, receiptNo: e.target.value })} className={`${fieldCls} mt-1`} /></label>
                      <label className="block text-slate-300">{t('docs.time')}<input value={formData.documentTime} placeholder="HH:MM" onChange={e => setFormData({ ...formData, documentTime: e.target.value })} className={`${fieldCls} mt-1`} /></label>
                      <label className="block text-slate-300">{t('docs.paidBy')}
                        <select value={formData.paidBy} onChange={e => setFormData({ ...formData, paidBy: e.target.value, ...(e.target.value === 'PERSON' ? {} : { paidByName: '', reimbursedAt: '' }) })} className={`${fieldCls} mt-1`}><option value="">—</option><option value="COMPANY">{t('docs.paidByCompany')}</option><option value="PERSON">{t('docs.paidByPerson')}</option></select>
                      </label>
                      {formData.paidBy === 'PERSON' && <>
                        <label className="block text-slate-300">{t('docs.paidByName')}<input value={formData.paidByName} onChange={e => setFormData({ ...formData, paidByName: e.target.value })} className={`${fieldCls} mt-1`} /></label>
                        <label className="block text-slate-300">{t('docs.reimbursedAt')}<input type="date" value={formData.reimbursedAt} onChange={e => setFormData({ ...formData, reimbursedAt: e.target.value })} className={`${fieldCls} mt-1`} /></label>
                      </>}
                    </div>
                    {(editingPurchase.documents?.length ? editingPurchase.documents : editingPurchase.documentId ? [{ id: editingPurchase.documentId, role: 'PRIMARY' }] : []).map((d: { id: number; role: string }) => <a key={d.id} href={`/api/purchase-documents/${d.id}/file`} target="_blank" rel="noreferrer" className="mr-3 inline-block text-xs font-semibold text-emerald-300 underline">{t('docs.openOriginal')} ({t(`docs.role_${d.role}`)})</a>)}
                  </section>
                )}

                {/* Totals */}
                <div className="flex justify-end">
                  <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-1 w-full sm:w-64">
                    <div className="flex justify-between text-slate-400">
                      <span>{t('purchases.exVat')}:</span>
                      <span className="font-mono text-slate-200">{formatMoney(lang, formSubtotal)}</span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>{t('purchases.vat')}:</span>
                      <span className="font-mono text-slate-200">{formatMoney(lang, formVat)}</span>
                    </div>
                    <div className="flex justify-between text-white font-bold text-sm border-t border-slate-800 pt-1">
                      <span>{t('purchases.grandTotal')}</span>
                      <span className="font-mono text-rose-400">{formatMoney(lang, formTotal)}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 px-4 sm:px-6 py-3 border-t border-slate-800 bg-slate-900 rounded-b-2xl">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 rounded-lg"
                >
                  {t('purchases.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg disabled:opacity-50 transition-colors"
                >
                  {submitting ? t('purchases.saving') : (editingPurchase ? t('purchases.save') : t('purchases.addPurchase'))}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {creditPurchase && <CreditNoteDialog sale={{ id: creditPurchase.id, series: creditPurchase.series, number: creditPurchase.number, saleDate: creditPurchase.purchaseDate }} items={itemsMap[creditPurchase.id] || []} suggestedNumber="" endpoint="/api/purchases" defaultSeries="" title={t('purchases.creditDialogTitle')} onClose={() => setCreditPurchase(null)} onCreated={(created, createdItems) => { setPurchases([{ ...created, itemCount: createdItems.length }, ...purchases]); setItemsMap({ ...itemsMap, [created.id]: createdItems }); setCreditPurchase(null); }} />}
    </div>
  );
}
