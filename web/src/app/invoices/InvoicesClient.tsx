'use client';

import { todayVilnius } from '@/lib/dates';
import { formatMoney } from '@/lib/i18n/translate';
import type { SalePayment } from '@/lib/payments';
import { openCashOrder } from '@/components/cash-order';
import React, { useState, useMemo, useEffect } from 'react';
import { SuggestionLists } from '@/components/SuggestionLists';
import type { Suggestions } from '@/lib/suggestions';
import { 
  Search, 
  ChatText,
  Printer, 
  ChevronDown, 
  ChevronRight, 
  Receipt,
  Building2,
  Plus,
  Edit3,
  Trash2,
  X,
  AlertCircle,
  Filter,
  RotateCcw,
  Copy
} from '@/components/icons';
import { InvoiceDeliveryDialog } from '@/components/InvoiceDeliveryDialog';
import { CreditNoteDialog } from '@/components/CreditNoteDialog';
import { DocumentTalk } from '@/components/DocumentTalk';
import { useI18n } from '@/lib/i18n/client';
import { findCatalogItem, type CatalogItem } from '@/lib/item-catalog';
import { LOCALES } from '@/lib/i18n/config';
import { SortableTh, compareValues, TablePagination, SortDirection, usePageSize, downloadTable } from '@/components/TableSort';
import { askConfirm } from '@/components/ConfirmHost';
import { BulkBar, BulkDialog, bulkButton, bulkRequest, PickPage, usePicked } from '@/components/Bulk';
import { BulkCostObject } from '@/components/BulkCostObject';
import { BulkEmail } from '@/components/BulkEmail';
import { PeriodBar } from '@/components/PeriodBar';
import type { ListPeriod } from '@/lib/list-period';
import { nextCreditNumber as creditNumberFor, nextInvoiceNumber, type NumberBase } from '@/lib/sale-numbers';

interface InvoiceItem {
  id?: number;
  itemName: string;
  itemCode?: string;
  quantity: number;
  price: number;
  vatRate: number;
  priceWithVat?: number;
  sumWithoutVat?: number;
  sumWithVat?: number;
  warehouseName?: string;
}

export function InvoicesClient({ 
  initialSales, 
  period,
  numberBase,
  itemsBySaleId,
  company,
  clientsList = [],
  catalog = [],
  suggest = {}
}: { 
  initialSales: any[];
  period: ListPeriod;
  // Highest numbers over all of the company's sales: the list holds only the chosen period.
  numberBase: NumberBase;
  itemsBySaleId: Record<number, any[]>;
  company?: any;
  clientsList?: any[];
  catalog?: CatalogItem[];
  suggest?: Suggestions;
}) {
  const { t, lang } = useI18n();
  const statusLabel = (name: string) => name === 'Apmokėta' ? t('invoices.statusPaid') : name === 'Neapmokėta' ? t('invoices.statusUnpaid') : name === 'Debetinė' ? t('invoices.debitBadge') : name;
  const companyChargesVat = (company?.effectiveTaxMode ?? company?.taxMode ?? (company?.isVatPayer ? 'STANDARD_VAT' : 'NON_VAT')) === 'STANDARD_VAT';
  // Form suggestion, not a legal parameter: the rate is chosen per line and stored on the document; i.SAF and FR0600 classify a stored rate through the rules registry (lib/rules).
  const defaultVatRate = companyChargesVat ? 21 : 0;
  const [sales, setSales] = useState<any[]>(initialSales);
  const [itemsMap, setItemsMap] = useState<Record<number, any[]>>(itemsBySaleId);

  // Search & Filter state
  const [search, setSearch] = useState('');
  const [selectedSeries, setSelectedSeries] = useState('ALL');
  const [selectedStatus, setSelectedStatus] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [minSum, setMinSum] = useState('');
  const [maxSum, setMaxSum] = useState('');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  // Sorting state
  const [sortField, setSortField] = useState<string>('saleDate');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = usePageSize('invoices', 50);

  // Expanded & print state
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [talkOpenId, setTalkOpenId] = useState<number | null>(null);
  const [printModalSale, setPrintModalSale] = useState<any | null>(null);

  const [creditSale, setCreditSale] = useState<any | null>(null);
  const [creditMode, setCreditMode] = useState<'credit' | 'debit'>('credit');
  const nextCreditNumber = () => creditNumberFor(numberBase, sales);
  const [emailClientId, setEmailClientId] = useState<number | null>(null);
  const [emailInvoice, setEmailInvoice] = useState<any | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- read the URL after hydration
  useEffect(() => { const id = Number(new URLSearchParams(window.location.search).get('emailClientId')); if(id > 0) setEmailClientId(id); }, []);

  // Pre-indexed map for O(1) instant client resolution
  const clientMap = useMemo(() => {
    const byId = new Map<number, any>();
    const byCode = new Map<string, any>();
    for (const c of clientsList) {
      if (c.id) byId.set(c.id, c);
      if (c.code) byCode.set(c.code, c);
    }
    return { byId, byCode };
  }, [clientsList]);

  const clientForSale = (sale: any) => {
    if (sale.clientId && clientMap.byId.has(sale.clientId)) return clientMap.byId.get(sale.clientId);
    if (sale.clientCode && clientMap.byCode.has(sale.clientCode)) return clientMap.byCode.get(sale.clientCode);
    return null;
  };

  const toggleExpand = async (saleId: number) => {
    if (expandedId === saleId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(saleId);
    if (!itemsMap[saleId]) {
      try {
        const res = await fetch(`/api/invoices/${saleId}`);
        if (res.ok) {
          const data = await res.json();
          if (data.items) {
            setItemsMap(prev => ({ ...prev, [saleId]: data.items }));
          }
        }
      } catch {
        // fallback
      }
    }
  };

  const openCreditModal = async (sale: any, mode: 'credit' | 'debit' = 'credit') => {
    setCreditMode(mode);
    if (!itemsMap[sale.id]) {
      try {
        const res = await fetch(`/api/invoices/${sale.id}`);
        if (res.ok) {
          const data = await res.json();
          if (data.items) {
            setItemsMap(prev => ({ ...prev, [sale.id]: data.items }));
          }
        }
      } catch {
        // ignore
      }
    }
    setCreditSale(sale);
  };
  // Form modal state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingSale, setEditingSale] = useState<any | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // The company's most used invoice series is the default (suggestions are ordered by use); SF when there are no invoices yet.
  const defaultSeries = String(suggest.saleSeries?.[0] ?? 'SF').toUpperCase();
  const [formData, setFormData] = useState({
    series: defaultSeries,
    number: '',
    saleDate: todayVilnius(),
    payUntil: new Date(new Date().getTime() + 14 * 86400000).toISOString().split('T')[0],
    statusName: 'Neapmokėta',
    warehouseName: 'Pagrindinis',
    clientId: null as number | null,
    clientName: '',
    clientCode: '',
    clientVatCode: '',
    notes: '',
    items: [
      { itemName: '', itemCode: '', quantity: 1, price: 0, vatRate: defaultVatRate }
    ] as InvoiceItem[]
  });

  const datedMode=company?.taxPeriods?.filter((p:{effectiveFrom:string})=>p.effectiveFrom<=formData.saleDate).at(-1)?.mode;
  const formIsVatPayer = editingSale ? (editingSale.sellerVatMode ? editingSale.sellerVatMode === 'STANDARD_VAT' : Boolean(editingSale.sellerIsVatPayer)) : datedMode ? datedMode==='STANDARD_VAT' : companyChargesVat;

  // Extract distinct series
  const seriesList = useMemo(() => {
    const set = new Set<string>();
    for (const s of sales) {
      if (s.series) set.add(s.series);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [sales]);

  // Extract distinct statuses
  const statusList = useMemo(() => {
    const set = new Set<string>();
    for (const s of sales) {
      if (s.statusName) set.add(s.statusName);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [sales]);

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
    setSelectedStatus('ALL');
    setFromDate('');
    setToDate('');
    setMinSum('');
    setMaxSum('');
    setCurrentPage(1);
  };

  const activeFiltersCount = [
    search.trim() !== '',
    selectedSeries !== 'ALL',
    selectedStatus !== 'ALL',
    fromDate !== '',
    toDate !== '',
    minSum !== '',
    maxSum !== ''
  ].filter(Boolean).length;

  // Filtered and sorted sales
  const filteredAndSortedSales = useMemo(() => {
    const filtered = sales.filter((s) => {
      // Series
      if (selectedSeries !== 'ALL' && s.series !== selectedSeries) return false;
      // Status
      if (selectedStatus !== 'ALL' && s.statusName !== selectedStatus) return false;
      // Date from
      if (fromDate && s.saleDate < fromDate) return false;
      // Date to
      if (toDate && s.saleDate > toDate) return false;
      // Min sum
      if (minSum && Number(s.sumWithVat) < Number(minSum)) return false;
      // Max sum
      if (maxSum && Number(s.sumWithVat) > Number(maxSum)) return false;

      // Text search
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        (s.number && s.number.toLowerCase().includes(q)) ||
        (s.series && s.series.toLowerCase().includes(q)) ||
        (s.clientName && s.clientName.toLowerCase().includes(q)) ||
        (s.clientCode && s.clientCode.toLowerCase().includes(q)) ||
        (s.notes && s.notes.toLowerCase().includes(q))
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
  }, [sales, search, selectedSeries, selectedStatus, fromDate, toDate, minSum, maxSum, sortField, sortDirection]);

  // Totals of filtered items
  const totals = useMemo(() => {
    return filteredAndSortedSales.reduce((acc, s) => ({
      withoutVat: acc.withoutVat + (Number(s.sumWithoutVat) || 0),
      vat: acc.vat + (Number(s.vat) || 0),
      withVat: acc.withVat + (Number(s.sumWithVat) || 0),
    }), { withoutVat: 0, vat: 0, withVat: 0 });
  }, [filteredAndSortedSales]);

  // Paginated slice
  const paginatedSales = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredAndSortedSales.slice(start, start + pageSize);
  }, [filteredAndSortedSales, currentPage, pageSize]);

  // Next invoice number = highest numeric number in the series (over all sales, not just the period) + 1, keeping the leading-zero width
  const getNextInvoiceNumber = (series: string) => nextInvoiceNumber(numberBase, sales, series);

  const handleSeriesChange = (series: string) => {
    if (editingSale) {
      setFormData({ ...formData, series });
      return;
    }
    setFormData({ ...formData, series, number: getNextInvoiceNumber(series) });
  };

  const openCreateModal = () => {
    setEditingSale(null);
    const nextNum = getNextInvoiceNumber(defaultSeries);
    setFormData({
      series: defaultSeries,
      number: nextNum,
      saleDate: todayVilnius(),
      payUntil: new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0],
      statusName: 'Neapmokėta',
      warehouseName: 'Pagrindinis',
      clientId: null as number | null,
    clientName: '',
      clientCode: '',
      clientVatCode: '',
      notes: '',
      items: [
        { itemName: '', itemCode: '', quantity: 1, price: 0, vatRate: defaultVatRate }
      ]
    });
    setErrorMsg('');
    setIsFormOpen(true);
  };

  // Copy: opens the "new invoice" form prefilled from an existing invoice (new number and dates, unpaid).
  const pick = usePicked<any>(filteredAndSortedSales);
  const openCopyModal = async (sale: any) => {
    let srcItems = itemsMap[sale.id];
    if (!srcItems) {
      try {
        const res = await fetch(`/api/invoices/${sale.id}`);
        if (res.ok) {
          const data = await res.json();
          if (data.items) {
            srcItems = data.items;
            setItemsMap(prev => ({ ...prev, [sale.id]: data.items }));
          }
        }
      } catch { /* fallback below */ }
    }
    srcItems = srcItems || [];
    const series = sale.series || defaultSeries;
    setEditingSale(null);
    setFormData({
      series,
      number: getNextInvoiceNumber(series),
      saleDate: todayVilnius(),
      payUntil: new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0],
      statusName: 'Neapmokėta',
      warehouseName: sale.warehouseName || 'Pagrindinis',
      clientId: sale.clientId || null,
      clientName: sale.clientName || '',
      clientCode: sale.clientCode || '',
      clientVatCode: sale.clientVatCode || '',
      notes: sale.notes || '',
      items: srcItems.length > 0 ? srcItems.map(it => ({
        itemName: it.itemName,
        itemCode: it.itemCode || '',
        quantity: it.quantity || 1,
        price: it.price || 0,
        vatRate: it.vatRate ?? defaultVatRate
      })) : [
        { itemName: 'Paslauga', itemCode: '', quantity: 1, price: sale.sumWithoutVat || 100, vatRate: defaultVatRate }
      ]
    });
    setErrorMsg('');
    pick.clear();
    setIsFormOpen(true);
  };

  const openEditModal = async (sale: any) => {
    setEditingSale(sale);
    let existingItems = itemsMap[sale.id];
    if (!existingItems) {
      try {
        const res = await fetch(`/api/invoices/${sale.id}`);
        if (res.ok) {
          const data = await res.json();
          if (data.items) {
            existingItems = data.items;
            setItemsMap(prev => ({ ...prev, [sale.id]: data.items }));
          }
        }
      } catch {
        // fallback
      }
    }
    existingItems = existingItems || [];
    setFormData({
      series: sale.series || defaultSeries,
      number: sale.number || '',
      saleDate: sale.saleDate || todayVilnius(),
      payUntil: sale.payUntil || '',
      statusName: sale.statusName || 'Apmokėta',
      warehouseName: sale.warehouseName || 'Pagrindinis',
      clientId: sale.clientId || null,
      clientName: sale.clientName || '',
      clientCode: sale.clientCode || '',
      clientVatCode: sale.clientVatCode || '',
      notes: sale.notes || '',
      items: existingItems.length > 0 ? existingItems.map(it => ({
        itemName: it.itemName,
        itemCode: it.itemCode || '',
        quantity: it.quantity || 1,
        price: it.price || 0,
        vatRate: it.vatRate ?? defaultVatRate
      })) : [
        { itemName: 'Paslauga', itemCode: '', quantity: 1, price: sale.sumWithoutVat || 100, vatRate: defaultVatRate }
      ]
    });
    setErrorMsg('');
    setIsFormOpen(true);
  };

  const handleAddItemRow = () => {
    setFormData({
      ...formData,
      items: [
        ...formData.items,
        // Same form suggestion as defaultVatRate.
        { itemName: '', itemCode: '', quantity: 1, price: 0, vatRate: formIsVatPayer ? 21 : 0 }
      ]
    });
  };

  const handleRemoveItemRow = (index: number) => {
    if (formData.items.length <= 1) return;
    setFormData({
      ...formData,
      items: formData.items.filter((_, i) => i !== index)
    });
  };

  const handleItemChange = (index: number, field: keyof InvoiceItem, value: any) => {
    const updated = [...formData.items];
    // Picking a known item or service from the catalog fills its code and latest price.
    const hit = field === 'itemName' ? findCatalogItem(catalog, String(value)) : undefined;
    updated[index] = hit ? { ...updated[index], itemName: hit.name, itemCode: hit.code || '', price: hit.price } : { ...updated[index], [field]: value };
    setFormData({ ...formData, items: updated });
  };

  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.number.trim()) {
      setErrorMsg(t('invoices.errNumber'));
      return;
    }
    setSubmitting(true);
    setErrorMsg('');

    try {
      if (editingSale) {
        // PUT
        const res = await fetch(`/api/invoices/${editingSale.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(formData)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t('invoices.errSave'));
        if (data.droppedTaxCodes?.length) window.alert(t('tax.codes.dropped', { list: data.droppedTaxCodes.map((d: { itemName: string; taxCode: string }) => `${d.itemName}: ${d.taxCode}`).join(', ') }));
        
        setSales(sales.map(s => s.id === editingSale.id ? { ...s, ...data.sale, itemCount: formData.items.length } : s));
        setItemsMap({ ...itemsMap, [editingSale.id]: data.items });
      } else {
        // POST
        const res = await fetch('/api/invoices', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...formData, companyId: company?.id })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t('invoices.errCreate'));

        const newSale = { ...data.sale, itemCount: formData.items.length };
        setSales([newSale, ...sales]);
        setItemsMap({ ...itemsMap, [newSale.id]: data.items });
      }

      setIsFormOpen(false);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  // How and when the invoice was paid: transfer, cash, offset or another way.
  const paymentLines = (sale: any) => {
    const list: SalePayment[] = sale.payments ?? [];
    const open = (sale.statusName || 'Apmokėta') !== 'Apmokėta';
    if (!list.length && !(open && Number(sale.receivedAmount) > 0)) return !open && Number(sale.dueAmount) > 0 ? <div className="mt-1 text-xs text-slate-500">{t('invoices.payUnknown')}</div> : null;
    return <>
      {list.map((p, i) => <div key={i} className={`mt-1 whitespace-nowrap text-xs ${p.method === 'BANK' ? 'text-sky-300' : p.method === 'CASH' ? 'text-amber-300' : 'text-slate-300'}`}>
        {t(`invoices.pay${p.method}`)} {p.date}{list.length > 1 || open ? ` · ${formatMoney(lang, Number(p.amount))}` : ''}
        {p.method === 'CASH' && p.settlementId && <button type="button" onClick={() => openCashOrder(`SETTLEMENT:${p.settlementId}`, t('common.error')).catch(e => alert(e.message))} className="mx-auto block underline">{t('cash.orderLink')}</button>}
      </div>)}
      {open && <div className="mt-1 text-xs text-amber-400">{t('invoices.receivedOf', { paid: Number(sale.receivedAmount ?? list.reduce((a, p) => a + Number(p.amount), 0)).toFixed(2), due: Number(sale.dueAmount).toFixed(2) })}</div>}
    </>;
  };

  // Paid <-> unpaid from the list. Paid creates a cash settlement (journal entry); unpaid removes manual settlements.
  const handleTogglePaid = async (sale: any): Promise<string | null> => {
    const markPaid = (sale.statusName || 'Apmokėta') !== 'Apmokėta';
    const doc = `${sale.series} ${sale.number}`;
    if (!await askConfirm(t(markPaid ? 'invoices.confirmMarkPaid' : 'invoices.confirmMarkUnpaid', { doc }))) return null;
    try {
      const res = await fetch(`/api/invoices/${sale.id}/payment-status`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: markPaid ? 'paid' : 'unpaid' }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('invoices.errStatus'));
      setSales(sales.map(s => s.id === sale.id ? { ...s, statusName: data.sale.statusName, payments: data.payments } : s));
      return data.sale.statusName as string;
    } catch (err: any) {
      alert(err.message);
      return null;
    }
  };

  const handleDeleteInvoice = async (sale: any) => {
    if (!await askConfirm(t('invoices.confirmDelete', { doc: `${sale.series} ${sale.number}` }))) return;

    try {
      const res = await fetch(`/api/invoices/${sale.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('invoices.errDelete'));

      setSales(sales.filter(s => s.id !== sale.id));
      const newItemsMap = { ...itemsMap };
      delete newItemsMap[sale.id];
      setItemsMap(newItemsMap);
    } catch (err: any) {
      alert(err.message);
    }
  };

  const exportColumns = [{header:t('invoices.series'),key:'series'},{header:t('invoices.csvNumber'),key:'number'},{header:t('invoices.colDate'),key:'saleDate'},{header:t('invoices.payUntil'),key:'payUntil'},{header:t('invoices.csvBuyer'),key:'clientName'},{header:t('invoices.companyCode'),key:'clientCode'},{header:t('invoices.vatCode'),key:'clientVatCode'},{header:t('invoices.withoutVat'),key:'sumWithoutVat',money:true},{header:t('invoices.vat'),key:'vat',money:true},{header:t('invoices.withVat'),key:'sumWithVat',money:true},{header:t('invoices.status'),key:'statusName'}];

  // Actions for the ticked invoices.
  const [bulk, setBulk] = useState<'email' | 'paid' | 'unpaid' | 'cost' | null>(null);
  const [paidOn, setPaidOn] = useState(todayVilnius());
  const [zipBusy, setZipBusy] = useState(false);
  const bulkItem = (s: any) => ({ id: s.id as number, label: `${s.series ?? ''} ${s.number}`.trim() });
  const ordinary = pick.picked.filter(s => s.docType !== 'KS' && s.originalSaleId == null);
  const toPay = ordinary.filter(s => (s.statusName || 'Apmokėta') !== 'Apmokėta');
  // Only what was settled by hand can be undone here; a bank payment is unlinked on the bank page.
  const toUndo = ordinary.filter(s => s.payments?.length && s.payments.every((p: SalePayment) => p.method !== 'BANK'));
  const setPaid = async (id: number, body: { status: 'paid' | 'unpaid'; date?: string }) => {
    const data = await bulkRequest(`/api/invoices/${id}/payment-status`, body);
    setSales(list => list.map(s => s.id === id ? { ...s, statusName: data.sale.statusName, payments: data.payments, receivedAmount: undefined } : s));
  };
  const downloadPdfs = async () => {
    setZipBusy(true);
    try {
      const res = await fetch('/api/invoices/bulk-pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId: company.id, ids: pick.picked.map(s => s.id) }) });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || t('common.error'));
      const url = URL.createObjectURL(await res.blob()), a = document.createElement('a');
      a.href = url; a.download = `saskaitos_${todayVilnius()}.zip`; a.click(); URL.revokeObjectURL(url);
    } catch (err: any) { alert(err.message); } finally { setZipBusy(false); }
  };

  const formSubtotal = formData.items.reduce((acc, it) => acc + (Number(it.quantity || 1) * Number(it.price || 0)), 0);
  const formVat = formData.items.reduce((acc, it) => acc + (Number(it.quantity || 1) * Number(it.price || 0) * (Number(it.vatRate || 0) / 100)), 0);
  const formTotal = formSubtotal + formVat;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      <SuggestionLists lists={{ 'sug-sale-series': suggest.saleSeries }} />
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-start gap-2 sm:items-center">
            <Receipt className="w-6 h-6 mt-0.5 shrink-0 sm:mt-0 text-emerald-400" />
            <span>{t('invoices.heading')}</span>
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            {t('invoices.inPeriod', { count: sales.length })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            onClick={() => { if (pick.picked.length === 1) openCopyModal(pick.picked[0]); }}
            disabled={pick.picked.length !== 1}
            title={pick.picked.length !== 1 ? t('invoices.copyHint') : undefined}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-700 text-slate-200 font-semibold text-sm transition-colors hover:bg-slate-800 disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed"
          >
            <Copy className="w-4 h-4" />
            <span>{t('invoices.copyInvoice')}</span>
          </button>
          <button
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>{t('invoices.newInvoice')}</span>
          </button>
        </div>
      </div>

      <PeriodBar period={period} basePath="/invoices" shown={period.from || period.to ? t('invoices.periodShown', { from: period.from ?? '…', to: period.to ?? '…' }) : t('invoices.periodShownAll')} />

      {/* Main Filter Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row items-center justify-between gap-3">
          {/* Quick Search */}
          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
            <input aria-label={t('invoices.searchPlaceholder')}
              type="text"
              placeholder={t('invoices.searchPlaceholder')}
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

          {/* Series & Status Selectors */}
          <div className="flex items-center gap-2 w-full md:w-auto flex-wrap">
            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-300">
              <span className="text-slate-400">{t('invoices.series')}:</span>
              <select aria-label={t('invoices.series')}
                value={selectedSeries}
                onChange={(e) => { setSelectedSeries(e.target.value); setCurrentPage(1); }}
                className="bg-transparent text-emerald-400 font-bold focus:outline-none cursor-pointer"
              >
                {seriesList.map(s => (
                  <option key={s} value={s} className="bg-slate-900 text-slate-200">
                    {s === 'ALL' ? t('invoices.allSeries') : s}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-300">
              <span className="text-slate-400">{t('invoices.status')}:</span>
              <select aria-label={t('invoices.status')}
                value={selectedStatus}
                onChange={(e) => { setSelectedStatus(e.target.value); setCurrentPage(1); }}
                className="bg-transparent text-emerald-400 font-bold focus:outline-none cursor-pointer"
              >
                {statusList.map(st => (
                  <option key={st} value={st} className="bg-slate-900 text-slate-200">
                    {st === 'ALL' ? t('invoices.allStatuses') : statusLabel(st)}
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
              <span>{t('invoices.filters')}</span>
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
                title={t('invoices.resetFiltersTitle')}
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t('invoices.reset')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Advanced Filters Expandable Drawer */}
        {showAdvancedFilters && (
          <div className="pt-3 border-t border-slate-800/80 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label htmlFor="invoices-client-1" className="block text-slate-400 font-medium mb-1">{t('invoices.dateFrom')}</label>
              <input id="invoices-client-1"
                type="date"
                value={fromDate}
                onChange={(e) => { setFromDate(e.target.value); setCurrentPage(1); }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="invoices-client-2" className="block text-slate-400 font-medium mb-1">{t('invoices.dateTo')}</label>
              <input id="invoices-client-2"
                type="date"
                value={toDate}
                onChange={(e) => { setToDate(e.target.value); setCurrentPage(1); }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="invoices-client-3" className="block text-slate-400 font-medium mb-1">{t('invoices.sumFrom')}</label>
              <input id="invoices-client-3"
                type="number"
                placeholder="0.00"
                value={minSum}
                onChange={(e) => { setMinSum(e.target.value); setCurrentPage(1); }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 font-mono focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label htmlFor="invoices-client-4" className="block text-slate-400 font-medium mb-1">{t('invoices.sumTo')}</label>
              <input id="invoices-client-4"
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
            {t('invoices.recordsFound')} <strong className="text-white font-mono">{filteredAndSortedSales.length}</strong> {t('invoices.ofTotal', { total: sales.length })}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono">
            <span>{t('invoices.withoutVat')}: <strong className="text-slate-200">{formatMoney(lang, totals.withoutVat)}</strong></span>
            <span>{t('invoices.vat')}: <strong className="text-slate-200">{formatMoney(lang, totals.vat)}</strong></span>
            <span>{t('invoices.withVat')}: <strong className="text-emerald-400 text-sm font-bold">{formatMoney(lang, totals.withVat)}</strong></span>
          </div>
        </div>
      </div>

      {/* Invoices Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="cards w-full text-left text-xs">
            <thead className="text-xs bg-slate-950/80 text-slate-400 border-b border-slate-800">
              <tr>
                <th className="w-8 py-2.5 px-2 text-center"></th>
                <th className="w-8 py-2.5 px-2 text-center"><PickPage rows={paginatedSales} pick={pick} /></th>
                <SortableTh field="document" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {t('invoices.colDocument')}
                </SortableTh>
                <SortableTh field="saleDate" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {t('invoices.colDate')}
                </SortableTh>
                <SortableTh field="payUntil" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {t('invoices.colDue')}
                </SortableTh>
                <SortableTh field="clientName" currentField={sortField} currentDirection={sortDirection} onSort={handleSort}>
                  {t('invoices.colClient')}
                </SortableTh>
                <SortableTh field="sumWithoutVat" currentField={sortField} currentDirection={sortDirection} onSort={handleSort} align="right">
                  {t('invoices.withoutVat')}
                </SortableTh>
                <SortableTh field="vat" currentField={sortField} currentDirection={sortDirection} onSort={handleSort} align="right">
                  {t('invoices.vat')}
                </SortableTh>
                <SortableTh field="sumWithVat" currentField={sortField} currentDirection={sortDirection} onSort={handleSort} align="right">
                  {t('invoices.colTotal')}
                </SortableTh>
                <SortableTh field="statusName" currentField={sortField} currentDirection={sortDirection} onSort={handleSort} align="center">
                  {t('invoices.colStatus')}
                </SortableTh>
                <th className="py-2.5 px-3 text-center w-24">{t('invoices.colActions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {paginatedSales.map((sale) => {
                const isExpanded = expandedId === sale.id;
                const items = itemsMap[sale.id] || [];

                return (
                  <React.Fragment key={sale.id}>
                    <tr className="hover:bg-slate-800/40 transition-colors">
                      <td className="py-2 px-2 text-center">
                        <button
                          onClick={() => toggleExpand(sale.id)}
                          className="p-1 hover:bg-slate-800 rounded text-slate-400"
                        >
                          {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        </button>
                      </td>
                      <td className="py-2 px-2 text-center">
                        <input
                          type="checkbox"
                          checked={pick.has(sale.id)}
                          onChange={() => pick.toggle(sale.id)}
                          aria-label={`${t('invoices.selectRow')} ${sale.series}${sale.number}`}
                          className="h-4 w-4 cursor-pointer accent-emerald-500"
                        />
                      </td>
                      <td className="py-2 px-3 font-semibold text-white">
                        <div className="flex items-center gap-1 font-mono">
                          <span className="text-emerald-400 font-bold">{sale.series}</span>
                          <span>{sale.number}</span>
                        </div>
                      </td>
                      <td className="py-2 px-3 text-slate-300 font-sans text-xs whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{sale.saleDate}</span>
                        </div>
                      </td>
                      <td className="py-2 px-3 text-slate-400 font-sans text-xs whitespace-nowrap">
                        {sale.payUntil || '—'}
                      </td>
                      <td className="py-2 px-3 text-slate-200 font-sans">
                        <div className="font-semibold text-xs truncate max-w-[200px]" title={sale.clientName}>
                          {sale.clientName || '—'}
                        </div>
                        {(sale.clientEmail || clientForSale(sale)?.correspondenceEmail || clientForSale(sale)?.email) && (
                          <button type="button" className="block text-xs text-emerald-400 underline" onClick={() => setEmailInvoice(sale)}>
                            {sale.clientEmail || clientForSale(sale)?.correspondenceEmail || clientForSale(sale)?.email}
                          </button>
                        )}
                        {sale.clientCode && (
                          <div className="text-xs text-slate-400 font-mono">
                            {t('invoices.clientCodeLine', { code: sale.clientCode })}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right text-slate-300">
                        {formatMoney(lang, Number(sale.sumWithoutVat || 0))}
                      </td>
                      <td className="py-2 px-3 text-right text-slate-400">
                        {formatMoney(lang, Number(sale.vat || 0))}
                      </td>
                      <td className="py-2 px-3 text-right font-bold text-emerald-400 text-sm">
                        {formatMoney(lang, Number(sale.sumWithVat || 0))}
                      </td>
                      <td className="py-2 px-3 text-center font-sans">
                        {sale.originalSaleId != null && sale.docType !== 'KS' ? (
                          <span className="inline-block px-2 py-0.5 text-xs font-bold rounded-full bg-sky-500/10 text-sky-300 border border-sky-500/20">{t('invoices.debitBadge')}</span>
                        ) : sale.docType === 'KS' ? (
                          <span className="inline-block px-2 py-0.5 text-xs font-bold rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                            {statusLabel(sale.statusName || 'Apmokėta')}
                          </span>
                        ) : (
                          <button type="button" onClick={() => handleTogglePaid(sale)} title={t('invoices.statusToggle')} aria-label={`${t('invoices.statusToggle')}: ${sale.series} ${sale.number}`}
                            className={`inline-block px-2 py-0.5 text-xs font-bold rounded-full border transition-colors ${(sale.statusName || 'Apmokėta') === 'Apmokėta' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/20' : 'bg-amber-500/10 text-amber-400 border-amber-500/30 hover:bg-amber-500/20'}`}>
                            {statusLabel(sale.statusName || 'Apmokėta')}
                          </button>
                        )}
                        {sale.docType !== 'KS' && sale.originalSaleId == null && paymentLines(sale)}
                      </td>
                      <td className="py-2 px-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            onClick={() => setPrintModalSale(sale)}
                            className="p-1 hover:bg-slate-800 rounded text-slate-300 hover:text-white transition-colors"
                            title={t('invoices.print')}
                          >
                            <Printer className="w-3.5 h-3.5 text-emerald-400" />
                          </button>
                          {sale.docType !== 'KS' && sale.originalSaleId == null && (
                            <button
                              onClick={() => openCreditModal(sale, 'debit')}
                              className="px-1.5 py-0.5 hover:bg-slate-800 rounded text-xs font-bold text-sky-300 transition-colors"
                              title={t('invoices.createDebit')}
                            >
                              DS
                            </button>
                          )}
                          {sale.docType !== 'KS' && sale.originalSaleId == null && (
                            <button
                              onClick={() => openCreditModal(sale)}
                              className="px-1.5 py-0.5 hover:bg-slate-800 rounded text-xs font-bold text-amber-400 transition-colors"
                              title={t('invoices.createCredit')}
                            >
                              KS
                            </button>
                          )}
                          <button
                            onClick={() => setTalkOpenId(talkOpenId === sale.id ? null : sale.id)}
                            aria-expanded={talkOpenId === sale.id}
                            className={`inline-flex items-center gap-0.5 p-1 hover:bg-slate-800 rounded font-sans text-xs font-bold hover:text-emerald-400 transition-colors ${sale.commentCount ? 'text-emerald-300' : 'text-slate-400'}`}
                            title={t('approvals.rowTitleSale')}
                          >
                            <ChatText className="w-3.5 h-3.5" />{(sale.commentCount ?? 0) > 0 && sale.commentCount}
                          </button>
                          <button
                            onClick={() => openEditModal(sale)}
                            className="p-1 hover:bg-slate-800 rounded text-slate-400 hover:text-emerald-400 transition-colors"
                            title={t('invoices.edit')}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteInvoice(sale)}
                            className="p-1 hover:bg-slate-800 rounded text-slate-400 hover:text-rose-400 transition-colors"
                            title={t('invoices.delete')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>

                    {talkOpenId === sale.id && <tr><td colSpan={11} className="p-3 border-b border-slate-800"><DocumentTalk companyId={company.id} type="SALE" id={sale.id} sum={Number(sale.sumWithVat)} onChange={talk => setSales(list => list.map(x => x.id === sale.id ? { ...x, commentCount: talk.comments.length } : x))} /></td></tr>}

                    {/* Expanded Items */}
                    {isExpanded && (
                      <tr className="bg-slate-950/60 font-sans">
                        <td colSpan={11} className="p-3 pl-10 border-b border-slate-800">
                          <div className="text-xs font-bold text-slate-400 mb-2">
                            {t('invoices.linesHeadingCount', { count: items.length })}
                          </div>
                          {items.length === 0 ? (
                            <div className="text-xs text-slate-500 py-1 ">{t('invoices.noLines')}</div>
                          ) : (
                            <table className="w-full text-left text-xs bg-slate-900 rounded-lg border border-slate-800 overflow-hidden">
                              <thead>
                                <tr className="text-slate-400 border-b border-slate-800 text-xs uppercase">
                                  <th className="py-1.5 px-3">{t('invoices.colName')}</th>
                                  <th className="py-1.5 px-3 font-mono">{t('invoices.colCode')}</th>
                                  <th className="py-1.5 px-3 text-right">{t('invoices.colQty')}</th>
                                  <th className="py-1.5 px-3 text-right">{(sale.sellerVatMode ? sale.sellerVatMode === 'STANDARD_VAT' : (sale.sellerIsVatPayer ?? companyChargesVat)) ? t('invoices.priceNoVat') : t('invoices.price')}</th>
                                  <th className="py-1.5 px-3 text-right">{t('invoices.vatRate')}</th>
                                  <th className="py-1.5 px-3 text-right">{(sale.sellerVatMode ? sale.sellerVatMode === 'STANDARD_VAT' : (sale.sellerIsVatPayer ?? companyChargesVat)) ? t('invoices.sumWithVat') : t('invoices.sum')}</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-800/40 font-mono">
                                {items.map((it, idx) => (
                                  <tr key={idx} className="hover:bg-slate-900/60">
                                    <td className="py-1.5 px-3 font-sans text-slate-200 font-medium">{it.itemName}</td>
                                    <td className="py-1.5 px-3 text-slate-400">{it.itemCode || '—'}</td>
                                    <td className="py-1.5 px-3 text-right text-slate-200">{it.quantity}</td>
                                    <td className="py-1.5 px-3 text-right text-slate-300">{formatMoney(lang, it.price || 0)}</td>
                                    <td className="py-1.5 px-3 text-right text-slate-400">{(sale.sellerVatMode ? sale.sellerVatMode === 'STANDARD_VAT' : (sale.sellerIsVatPayer ?? companyChargesVat)) ? `${it.vatRate ?? 0}%` : t('invoices.notApplicable')}</td>
                                    <td className="py-1.5 px-3 text-right font-bold text-emerald-400">{formatMoney(lang, it.sumWithVat || 0)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {paginatedSales.length === 0 && (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400 font-sans">
                    {t('invoices.noResults')}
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
          totalItems={filteredAndSortedSales.length}
          onPageChange={setCurrentPage}
          onExport={format => downloadTable(format, 'pardavimai', exportColumns, filteredAndSortedSales)}
          onPageSizeChange={(newSize) => { setPageSize(newSize); setCurrentPage(1); }}
        />
      </div>

      <BulkBar rows={filteredAndSortedSales} pick={pick} sum={formatMoney(lang, pick.picked.reduce((a, s) => a + (Number(s.sumWithVat) || 0), 0))}>
        <button type="button" onClick={() => setBulk('email')} className={bulkButton}>{t('bulk.email')}</button>
        <button type="button" disabled={zipBusy} onClick={() => void downloadPdfs()} className={bulkButton}>{t(zipBusy ? 'bulk.pdfBusy' : 'bulk.pdf')}</button>
        <button type="button" onClick={() => downloadTable('xlsx', 'pardavimai', exportColumns, pick.picked)} className={bulkButton}>Excel</button>
        <button type="button" disabled={!toPay.length} onClick={() => setBulk('paid')} className={bulkButton}>{t('bulk.paid')}</button>
        <button type="button" disabled={!toUndo.length} onClick={() => setBulk('unpaid')} className={bulkButton}>{t('bulk.unpaid')}</button>
        <button type="button" onClick={() => setBulk('cost')} className={bulkButton}>{t('bulk.cost')}</button>
      </BulkBar>
      {bulk === 'email' && <BulkEmail companyId={company.id} ids={pick.picked.map(s => s.id)} onClose={() => setBulk(null)} />}
      {bulk === 'cost' && <BulkCostObject companyId={company.id} type="SALE" items={pick.picked.map(bulkItem)} onClose={() => setBulk(null)} />}
      {bulk === 'paid' && <BulkDialog title={t('bulk.paid')} items={toPay.map(bulkItem)} skipped={pick.picked.length - toPay.length} skippedText={t('bulk.paidSkipped')} confirm={t('bulk.paidDo')} disabled={!paidOn}
        run={item => setPaid(item.id, { status: 'paid', date: paidOn })} onClose={() => setBulk(null)}>
        <p>{t('bulk.paidHint')}</p>
        <label className="block text-xs text-slate-400">{t('bulk.paidDate')}<input type="date" value={paidOn} max={todayVilnius()} onChange={e => setPaidOn(e.target.value)} className="mt-1 block rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none" /></label>
      </BulkDialog>}
      {bulk === 'unpaid' && <BulkDialog title={t('bulk.unpaid')} items={toUndo.map(bulkItem)} skipped={pick.picked.length - toUndo.length} skippedText={t('bulk.unpaidSkipped')} confirm={t('bulk.unpaid')}
        run={item => setPaid(item.id, { status: 'unpaid' })} onClose={() => setBulk(null)}><p>{t('bulk.unpaidHint')}</p></BulkDialog>}

      {/* Modal: Create / Edit Invoice */}
      {isFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-3xl w-full p-6 shadow-2xl text-slate-100 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <Receipt className="w-5 h-5 text-emerald-400" />
                <span>{editingSale ? t('invoices.editTitle') : t('invoices.createTitle')}</span>
              </h3>
              <button aria-label={t('common.close')} 
                onClick={() => setIsFormOpen(false)}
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

            <form onSubmit={handleSaveInvoice} className="mt-4 space-y-4 overflow-y-auto pr-1 flex-1 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 items-end gap-3">
                <div>
                  <label htmlFor="invoices-client-5" className="block text-slate-400 font-semibold mb-1">{t('invoices.series')}</label>
                  <input id="invoices-client-5"
                    type="text"
                    required
                    list="sug-sale-series"
                    value={formData.series}
                    onChange={(e) => handleSeriesChange(e.target.value.toUpperCase())}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono uppercase focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="invoices-client-6" className="block text-slate-400 font-semibold mb-1">{t('invoices.number')}</label>
                  <input id="invoices-client-6"
                    type="text"
                    required
                    value={formData.number}
                    onChange={(e) => setFormData({ ...formData, number: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="invoices-client-7" className="block text-slate-400 font-semibold mb-1">{t('invoices.issueDate')}</label>
                  <input id="invoices-client-7"
                    type="date"
                    required
                    value={formData.saleDate}
                    onChange={(e) => { const date=e.target.value;const mode=company?.taxPeriods?.filter((p:{effectiveFrom:string})=>p.effectiveFrom<=date).at(-1)?.mode ?? company?.effectiveTaxMode ?? company?.taxMode ?? (companyChargesVat?'STANDARD_VAT':'NON_VAT');setFormData({...formData,saleDate:date,items:!editingSale&&mode!=='STANDARD_VAT'?formData.items.map(it=>({...it,vatRate:0})):formData.items}); }}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label htmlFor="invoices-client-8" className="block text-slate-400 font-semibold mb-1">{t('invoices.payUntil')}</label>
                  <input id="invoices-client-8"
                    type="date"
                    value={formData.payUntil}
                    onChange={(e) => setFormData({ ...formData, payUntil: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Payment status of an existing invoice: changes it at once (settlement + journal), independent of Save */}
              {editingSale && editingSale.docType !== 'KS' && (
                <div className="flex items-center justify-between gap-3 border border-slate-800 rounded-xl p-3 bg-slate-950/60">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-slate-400 font-semibold">{t('invoices.paymentStatus')}:</span>
                    <span className={`inline-block px-2 py-0.5 text-xs font-bold rounded-full border ${(editingSale.statusName || 'Apmokėta') === 'Apmokėta' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-amber-500/10 text-amber-400 border-amber-500/30'}`}>
                      {statusLabel(editingSale.statusName || 'Apmokėta')}
                    </span>
                    <div>{paymentLines(sales.find(x => x.id === editingSale.id) ?? editingSale)}</div>
                  </div>
                  <button type="button"
                    onClick={async () => {
                      const next = await handleTogglePaid(editingSale);
                      if (next) { setEditingSale({ ...editingSale, statusName: next }); setFormData({ ...formData, statusName: next }); }
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors">
                    {(editingSale.statusName || 'Apmokėta') === 'Apmokėta' ? t('invoices.markUnpaid') : t('invoices.markPaid')}
                  </button>
                </div>
              )}

              {/* Client Info */}
              <div className="border border-slate-800 rounded-xl p-3 bg-slate-950/60 space-y-3">
                <div className="font-semibold text-slate-300">{t('invoices.buyerDetails')}</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="col-span-2 sm:col-span-1">
                    <label htmlFor="invoices-client-9" className="block text-slate-400 mb-1">{t('invoices.colName')}</label>
                    <input id="invoices-client-9"
                      type="text"
                      list="invoice-clients-datalist"
                      placeholder={t('invoices.clientPlaceholder')}
                      value={formData.clientName}
                      onChange={(e) => {
                        const val = e.target.value;
                        const matched = clientsList.find((c: any) => c.name.toLowerCase() === val.toLowerCase());
                        if (matched) {
                          setFormData({
                            ...formData,
                            clientId: matched.id,
                            clientName: matched.name,
                            clientCode: matched.code || '',
                            clientVatCode: matched.isVatPayer ? (matched.vatCode || '') : ''
                          });
                        } else {
                          setFormData({ ...formData, clientId: null, clientName: val, clientCode: '', clientVatCode: '' });
                        }
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                    <datalist id="invoice-clients-datalist">
                      {clientsList.map((c: any) => (
                        <option key={c.id} value={c.name}>{c.code ? t('invoices.clientCodeLine', { code: c.code }) : ''}</option>
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label htmlFor="invoices-client-10" className="block text-slate-400 mb-1">{t('invoices.companyCode')}</label>
                    <input id="invoices-client-10"
                      type="text"
                      placeholder="301234567"
                      value={formData.clientCode}
                      onChange={(e) => setFormData({ ...formData, clientCode: e.target.value })}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="invoices-client-11" className="block text-slate-400 mb-1">{t('invoices.vatCode')}</label>
                    <input id="invoices-client-11"
                      type="text"
                      placeholder="LT100000000000"
                      value={formData.clientVatCode}
                      onChange={(e) => setFormData({ ...formData, clientVatCode: e.target.value })}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>
              </div>

              {/* Items Section */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-300">{t('invoices.linesHeading')}</span>
                  <button
                    type="button"
                    onClick={handleAddItemRow}
                    className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300 font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t('invoices.addLine')}</span>
                  </button>
                </div>

                <div className="space-y-2">
                  <datalist id="invoice-items-datalist">{catalog.map(c => <option key={c.name} value={c.name}>{`${formatMoney(lang, c.price)}${c.code ? ' · ' + c.code : ''}`}</option>)}</datalist>
                  {formData.items.map((it, idx) => {
                    const rowNoVat = (Number(it.quantity) || 1) * (Number(it.price) || 0);
                    const rowWithVat = rowNoVat * (1 + (Number(it.vatRate) || 0) / 100);

                    return (
                      <div key={idx} className="grid grid-cols-6 items-end gap-2 sm:flex sm:items-center bg-slate-950 p-2 rounded-lg border border-slate-800">
                        <div className="col-span-6 sm:flex-1">
                          <span className="mb-0.5 block text-xs text-slate-400 sm:hidden">{t('invoices.colName')}</span>
                          <input aria-label={t('invoices.colName')}
                            type="text"
                            required
                            placeholder={t('invoices.namePlaceholder')}
                            list="invoice-items-datalist"
                            value={it.itemName}
                            onChange={(e) => handleItemChange(idx, 'itemName', e.target.value)}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                        <div className="col-span-3 sm:w-24">
                          <span className="mb-0.5 block text-xs text-slate-400 sm:hidden">{t('invoices.colCode')}</span>
                          <input aria-label={t('invoices.colCode')}
                            type="text"
                            placeholder={t('invoices.codePlaceholder')}
                            value={it.itemCode}
                            onChange={(e) => handleItemChange(idx, 'itemCode', e.target.value)}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 font-mono focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                        <div className="col-span-3 sm:w-16">
                          <span className="mb-0.5 block text-xs text-slate-400 sm:hidden">{t('invoices.colQty')}</span>
                          <input aria-label={t('invoices.colQty')}
                            type="number"
                            min="0.01"
                            step="any"
                            value={it.quantity}
                            onChange={(e) => handleItemChange(idx, 'quantity', parseFloat(e.target.value) || 0)}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 text-right font-mono focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                        <div className="col-span-3 sm:w-24">
                          <span className="mb-0.5 block text-xs text-slate-400 sm:hidden">{t('invoices.price')}</span>
                          <input aria-label={t('invoices.price')}
                            type="number"
                            min="0"
                            step="0.01"
                            value={it.price}
                            onChange={(e) => handleItemChange(idx, 'price', parseFloat(e.target.value) || 0)}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-100 text-right font-mono focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                        <div className="col-span-3 sm:w-16">
                          <span className="mb-0.5 block text-xs text-slate-400 sm:hidden">{t('invoices.vatRate')}</span>
                          <select aria-label={t('invoices.vatRate')}
                            disabled={!formIsVatPayer}
                            value={it.vatRate}
                            onChange={(e) => handleItemChange(idx, 'vatRate', parseInt(e.target.value, 10))}
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-1.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                          >
                            {/* Rate choices of the line form (not a legal parameter, see lib/rules for how a stored rate is classified). */}
                            <option value={21}>21%</option>
                            <option value={9}>9%</option>
                            <option value={5}>5%</option>
                            <option value={0}>{formIsVatPayer ? '0%' : '—'}</option>
                          </select>
                        </div>
                        <div className="col-span-5 sm:w-24 text-right font-mono font-semibold text-emerald-400 text-xs">
                          {formatMoney(lang, rowWithVat)}
                        </div>
                        {formData.items.length > 1 && (
                          <button aria-label={t('common.removeRow')}
                            type="button"
                            onClick={() => handleRemoveItemRow(idx)}
                            className="p-1 hover:text-rose-400 text-slate-500"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Totals Summary */}
                <div className="flex justify-end pt-2 text-right space-y-1">
                  <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-1 w-64">
                    <div className="flex justify-between text-slate-400">
                      <span>{t('invoices.sumNoVat')}</span>
                      <span className="font-mono text-slate-200">{formatMoney(lang, formSubtotal)}</span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>{t('invoices.vat')}:</span>
                      <span className="font-mono text-slate-200">{formatMoney(lang, formVat)}</span>
                    </div>
                    <div className="flex justify-between text-white font-bold text-sm border-t border-slate-800 pt-1">
                      <span>{t('invoices.payable')}</span>
                      <span className="font-mono text-emerald-400">{formatMoney(lang, formTotal)}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 rounded-lg"
                >
                  {t('invoices.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg disabled:opacity-50 transition-colors"
                >
                  {submitting ? t('invoices.saving') : (editingSale ? t('invoices.saveChanges') : t('invoices.create'))}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {creditSale && <CreditNoteDialog sale={creditSale} action={creditMode} items={itemsMap[creditSale.id] || []} suggestedNumber={creditMode === 'debit' ? nextInvoiceNumber(numberBase, sales, 'DS') : nextCreditNumber()} onClose={() => setCreditSale(null)} onCreated={(created, createdItems) => { setSales([{ ...created, itemCount: createdItems.length }, ...sales]); setItemsMap({ ...itemsMap, [created.id]: createdItems }); setCreditSale(null); }} />}
      {printModalSale && <InvoiceDeliveryDialog invoices={[printModalSale]} initialId={printModalSale.id} onClose={() => setPrintModalSale(null)} />}
      {emailInvoice && <InvoiceDeliveryDialog invoices={[emailInvoice]} initialId={emailInvoice.id} emailMode onClose={() => setEmailInvoice(null)} />}
      {emailClientId && <InvoiceDeliveryDialog invoices={sales.filter(s => clientForSale(s)?.id === emailClientId)} emailMode onClose={() => setEmailClientId(null)} />}
    </div>
  );
}
