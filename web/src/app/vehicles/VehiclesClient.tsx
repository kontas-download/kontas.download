'use client';
import { ExcelButton } from '@/components/ExcelButton';
import { useCallback, useEffect, useState, type InputHTMLAttributes } from 'react';
import { MapPin } from '@/components/icons';
import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/i18n/translate';
import { askConfirm } from '@/components/ConfirmHost';
import type { Norm, Vehicle, VehicleReport } from '@/lib/vehicles';

type Listed = Vehicle & { norms: Norm[] };
interface Purchase { id: number; date: string; label: string; clientName: string | null; cost: number }
const input = 'rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100';
const primary = 'rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50';
const card = 'rounded-xl border border-slate-800 bg-slate-900 text-sm text-slate-200';

function Field({ label, ...props }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return <label className="flex flex-col gap-1 text-slate-300">{label}<input className={input} {...props} /></label>;
}

export function VehiclesClient({ companyId, today }: { companyId: number; today: string }) {
  const { t, lang } = useI18n();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [vehicles, setVehicles] = useState<Listed[] | null>(null);
  const [drivers, setDrivers] = useState<string[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [data, setData] = useState<{ report: VehicleReport; purchases: Purchase[] } | null>(null);
  const [form, setForm] = useState<Record<string, string | boolean> | null>(null);
  const emptyTrip = { id: '', date: today, driver: '', route: '', purpose: '', odometerFrom: '', odometerTo: '', private: false };
  const [trip, setTrip] = useState(emptyTrip);
  const emptyFill = { purchaseId: '', date: today, quantity: '', amount: '', note: '' };
  const [fill, setFill] = useState(emptyFill);
  const [norm, setNorm] = useState({ validFrom: today, norm: '', orderNo: '' });
  const [tank, setTank] = useState('');
  const [message, setMessage] = useState('');
  const money = (n: number | null) => (n === null ? '—' : formatMoney(lang, n));

  const loadList = useCallback(async () => {
    const res = await fetch('/api/vehicles', { cache: 'no-store' }), body = await res.json().catch(() => ({}));
    if (!res.ok) { setMessage(body.error || t('common.error')); return; }
    setVehicles(body.vehicles); setDrivers(body.drivers); setSelected(s => s ?? body.vehicles[0]?.id ?? null);
  }, [t]);
  const loadReport = useCallback(async () => {
    if (!selected || !/^\d{4}-\d{2}$/.test(month)) return;
    const res = await fetch(`/api/vehicles?id=${selected}&month=${month}`, { cache: 'no-store' }), body = await res.json().catch(() => ({}));
    if (!res.ok) { setMessage(body.error || t('common.error')); return; }
    const report = body.report as VehicleReport;
    setData(body); setTank(report.tank.measured ? String(report.tank.closing) : '');
    const day = today.startsWith(report.month) ? today : `${report.month}-01`;
    setTrip({ id: '', date: report.trips.at(-1)?.date ?? day, driver: report.trips.at(-1)?.driver ?? '', route: '', purpose: '', odometerFrom: String(report.odometer.to), odometerTo: '', private: false });
    setFill({ purchaseId: '', date: day, quantity: '', amount: '', note: '' });
  }, [selected, month, t, today]);
  useEffect(() => { void loadList(); }, [loadList]);
  useEffect(() => { void loadReport(); }, [loadReport]);

  async function send(action: string, body: object) {
    setMessage('');
    const res = await fetch('/api/vehicles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ companyId, action, ...body }) });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) { setMessage(result.error || t('common.error')); return null; }
    return result as { id: number | null };
  }
  async function act(action: string, body: object) { if (await send(action, body)) { await loadList(); await loadReport(); } }
  async function remove(action: string, body: object, question: string) { if (await askConfirm(question)) await act(action, body); }
  async function saveForm() {
    const r = form && await send('saveVehicle', form);
    if (r) { setForm(null); await loadList(); if (r.id === selected) await loadReport(); else setSelected(r.id); }
  }
  async function removeVehicle(id: number, plate: string) {
    if (!await askConfirm(t('vehicles.confirmVehicle', { plate })) || !await send('deleteVehicle', { id })) return;
    setForm(null); setData(null); setSelected(null); await loadList();
  }

  const formField = (key: string, extra: InputHTMLAttributes<HTMLInputElement> = {}) => form && <Field label={t(`vehicles.${key}`)} value={String(form[key] ?? '')} onChange={e => setForm({ ...form, [key]: e.target.value })} {...extra} />;
  const small = { inputMode: 'decimal' as const, className: `${input} w-28 text-right` };
  const r = data && data.report.vehicle.id === selected ? data.report : null, unit = r?.unit ?? 'l';
  const current = vehicles?.find(x => x.id === selected);
  const th = (key: string, right = false) => <th className={`p-2 ${right ? 'text-right' : 'text-left'}`}>{t(`vehicles.${key}`)}</th>;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white flex items-center gap-2"><MapPin className="w-6 h-6 text-emerald-400" aria-hidden />{t('vehicles.title')}</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-400">{t('vehicles.intro')}</p>
      </div>
      {message && <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{message}</p>}
      <datalist id="vehicle-drivers">{drivers.map(d => <option key={d} value={d} />)}</datalist>

      <section className={`${card} flex flex-wrap items-end gap-3 p-4`}>
        {!!vehicles?.length && <>
          <label className="flex flex-col gap-1 text-slate-300">{t('vehicles.vehicle')}<select value={selected ?? ''} onChange={e => setSelected(Number(e.target.value))} className={input}>{vehicles.map(x => <option key={x.id} value={x.id}>{x.plate} {x.name}{x.active ? '' : ` (${t('vehicles.inactive')})`}</option>)}</select></label>
          <Field label={t('vehicles.month')} type="month" value={month} onChange={e => setMonth(e.target.value)} />
          {r && <a href={`/api/vehicles/pdf?id=${selected}&month=${month}`} target="_blank" rel="noreferrer" className={primary}>{t('vehicles.pdf')}</a>}
          {r && <ExcelButton file={`keliones_lapas_${month}`} className="self-center" sheets={() => [
            { name: t('vehicles.trips'), title: [`${current?.plate ?? ''} ${current?.name ?? ''}`.trim(), month], rows: r.trips.map(x => ({ ...x, private: x.private === 1 ? t('vehicles.private') : '' })), columns: [{ header: t('vehicles.date'), key: 'date' }, { header: t('vehicles.driver'), key: 'driver' }, { header: t('vehicles.route'), key: 'route' }, { header: t('vehicles.purpose'), key: 'purpose' }, { header: t('vehicles.odometerFrom'), key: 'odometerFrom' }, { header: t('vehicles.odometerTo'), key: 'odometerTo' }, { header: t('vehicles.km'), key: 'km' }, { header: t('vehicles.private'), key: 'private' }] },
            { name: t('vehicles.fills'), title: [`${current?.plate ?? ''} ${current?.name ?? ''}`.trim(), month], rows: r.fills.map(f => ({ ...f, document: f.purchase || f.note })), columns: [{ header: t('vehicles.date'), key: 'date' }, { header: t('vehicles.document'), key: 'document' }, { header: `${t('vehicles.quantity')}, ${unit}`, key: 'quantity' }, { header: t('vehicles.amount'), key: 'amount', money: true }] },
          ]} />}
          {current && <button type="button" onClick={() => setForm({ ...current, startOdometer: String(current.startOdometer), startTank: String(current.startTank), active: current.active === 1, id: String(current.id) } as unknown as Record<string, string | boolean>)} className="px-2 py-2 font-semibold text-emerald-300">{t('vehicles.edit')}</button>}
        </>}
        <button type="button" onClick={() => setForm({ id: '', plate: '', name: '', fuel: 'DIESEL', startDate: `${today.slice(0, 7)}-01`, startOdometer: '', startTank: '', norm: '', orderNo: '', active: true })} className={vehicles?.length ? 'px-2 py-2 font-semibold text-emerald-300' : primary}>{t('vehicles.add')}</button>
        {vehicles?.length === 0 && <p className="w-full text-slate-400">{t('vehicles.none')}</p>}
      </section>

      {form && (
        <section className={`${card} space-y-3 p-4`}>
          <h2 className="font-semibold text-white">{form.id ? String(form.plate) : t('vehicles.add')}</h2>
          <div className="flex flex-wrap items-end gap-3">
            {formField('plate', { maxLength: 15, className: `${input} w-32 uppercase` })}
            {formField('name')}
            <label className="flex flex-col gap-1 text-slate-300">{t('vehicles.fuel')}<select value={String(form.fuel)} onChange={e => setForm({ ...form, fuel: e.target.value })} className={input}>{['DIESEL', 'PETROL', 'LPG', 'ELECTRIC'].map(f => <option key={f} value={f}>{t(`vehicles.fuel_${f}`)}</option>)}</select></label>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {formField('startDate', { type: 'date' })}
            {formField('startOdometer', { ...small, inputMode: 'numeric' })}
            {formField('startTank', small)}
            {!form.id && formField('norm', small)}
            {!form.id && formField('orderNo', { className: `${input} w-32` })}
          </div>
          <p className="max-w-3xl text-xs text-slate-400">{t('vehicles.normHint')}</p>
          {form.id && <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-emerald-500" checked={Boolean(form.active)} onChange={e => setForm({ ...form, active: e.target.checked })} />{t('vehicles.active')}</label>}
          <div className="flex gap-2">
            <button type="button" onClick={saveForm} className={primary}>{t('vehicles.save')}</button>
            <button type="button" onClick={() => setForm(null)} className="rounded-lg px-4 py-2 text-slate-300 hover:bg-slate-800">{t('vehicles.cancel')}</button>
            {form.id && <button type="button" onClick={() => removeVehicle(Number(form.id), String(form.plate))} className="ml-auto px-2 text-rose-300">{t('vehicles.delete')}</button>}
          </div>
        </section>
      )}

      {r && (<>
        <section className={card}>
          <div className="grid gap-3 p-4 sm:grid-cols-4">
            <p>{t('vehicles.km')}<br /><span className="font-mono text-base">{r.km}</span>{r.privateKm > 0 && <span className="block text-xs text-slate-400">{t('vehicles.privateKm', { km: r.privateKm })}</span>}</p>
            <p>{t('vehicles.byNorm')}<br /><span className="font-mono text-base">{r.fuel.norm.toFixed(2)} {unit}</span></p>
            <p>{t(r.tank.measured ? 'vehicles.actual' : 'vehicles.actualByNorm')}<br /><span className="font-mono text-base">{r.fuel.actual.toFixed(2)} {unit}</span></p>
            <p>{t('vehicles.overNorm')}<br /><span className={`font-mono text-base ${r.fuel.overNorm ? 'text-amber-300' : ''}`}>{r.fuel.overNorm.toFixed(2)} {unit}{r.fuel.overNorm > 0 && ` · ${money(r.fuel.amounts.overNorm)}`}</span></p>
          </div>
          {r.warnings.map(w => <p key={w} className="px-4 pb-2 text-xs text-amber-300">{t(`vehicles.warn_${w}`, { km: r.gapKm })}</p>)}
          <div className="flex flex-wrap items-end gap-3 border-t border-slate-800 p-4">
            <p className="text-slate-300">{t('vehicles.tankLine', { opening: r.tank.opening.toFixed(2), filled: r.tank.filled.toFixed(2), closing: r.tank.closing.toFixed(2), unit })}</p>
            <Field label={t('vehicles.tankEnd', { unit })} value={tank} onChange={e => setTank(e.target.value)} {...small} />
            <button type="button" onClick={() => act('saveTank', { vehicleId: selected, month, tankEnd: tank })} className="px-2 py-2 font-semibold text-emerald-300">{t('vehicles.save')}</button>
            <p className="w-full max-w-3xl text-xs text-slate-400">{t('vehicles.tankHint')}</p>
          </div>
        </section>

        <section className={card}>
          <h2 className="border-b border-slate-800 p-4 font-semibold text-white">{t('vehicles.trips')}</h2>
          {r.trips.length === 0 ? <p className="p-4 text-slate-400">{t('vehicles.noTrips')}</p> : <div className="overflow-x-auto"><table className="w-full">
            <thead className="text-xs text-slate-400"><tr>{th('date')}{th('driver')}{th('route')}{th('purpose')}{th('odometer', true)}{th('km', true)}<th /></tr></thead>
            <tbody className="divide-y divide-slate-800/60">{r.trips.map(x => <tr key={x.id}>
              <td className="p-2 font-mono text-xs" data-label={t('vehicles.date')}>{x.date}</td>
              <td className="p-2" data-label={t('vehicles.driver')}>{x.driver}</td>
              <td className="p-2" data-label={t('vehicles.route')}>{x.route}{x.private === 1 && <span className="ml-2 text-xs text-amber-300">{t('vehicles.private')}</span>}</td>
              <td className="p-2" data-label={t('vehicles.purpose')}>{x.purpose || '—'}</td>
              <td className="p-2 text-right font-mono text-xs" data-label={t('vehicles.odometer')}>{x.odometerFrom} – {x.odometerTo}{x.gap > 0 && <span className="block text-amber-300">{t('vehicles.gapBefore', { km: x.gap })}</span>}</td>
              <td className="p-2 text-right font-mono" data-label={t('vehicles.km')}>{x.km}</td>
              <td className="p-2 text-right whitespace-nowrap"><button type="button" onClick={() => setTrip({ id: String(x.id), date: x.date, driver: x.driver, route: x.route, purpose: x.purpose || '', odometerFrom: String(x.odometerFrom), odometerTo: String(x.odometerTo), private: x.private === 1 })} className="px-2 text-emerald-300">{t('vehicles.edit')}</button><button type="button" onClick={() => remove('deleteTrip', { id: x.id }, t('vehicles.confirmTrip', { date: x.date, route: x.route }))} className="px-2 text-rose-300">{t('vehicles.delete')}</button></td>
            </tr>)}</tbody>
          </table></div>}
          <form onSubmit={e => { e.preventDefault(); void act('saveTrip', { ...trip, vehicleId: selected }); }} className="flex flex-wrap items-end gap-3 border-t border-slate-800 p-4">
            <Field label={t('vehicles.date')} type="date" required value={trip.date} onChange={e => setTrip({ ...trip, date: e.target.value })} />
            <Field label={t('vehicles.driver')} list="vehicle-drivers" required value={trip.driver} onChange={e => setTrip({ ...trip, driver: e.target.value })} />
            <Field label={t('vehicles.route')} required placeholder="Vilnius – Kaunas – Vilnius" value={trip.route} onChange={e => setTrip({ ...trip, route: e.target.value })} className={`${input} w-72 max-w-full`} />
            <Field label={t('vehicles.purpose')} value={trip.purpose} onChange={e => setTrip({ ...trip, purpose: e.target.value })} />
            <Field label={t('vehicles.odometerFrom')} required value={trip.odometerFrom} onChange={e => setTrip({ ...trip, odometerFrom: e.target.value })} {...small} inputMode="numeric" />
            <Field label={t('vehicles.odometerTo')} required value={trip.odometerTo} onChange={e => setTrip({ ...trip, odometerTo: e.target.value })} {...small} inputMode="numeric" />
            <label className="flex items-center gap-2 py-2"><input type="checkbox" className="h-4 w-4 accent-emerald-500" checked={trip.private} onChange={e => setTrip({ ...trip, private: e.target.checked })} />{t('vehicles.private')}</label>
            <button type="submit" className={primary}>{trip.id ? t('vehicles.save') : t('vehicles.addTrip')}</button>
            {trip.id && <button type="button" onClick={() => void loadReport()} className="px-2 py-2 text-slate-300">{t('vehicles.cancel')}</button>}
          </form>
        </section>

        <section className={card}>
          <h2 className="border-b border-slate-800 p-4 font-semibold text-white">{t('vehicles.fills')}</h2>
          {r.fills.length > 0 && <div className="overflow-x-auto"><table className="w-full">
            <thead className="text-xs text-slate-400"><tr>{th('date')}{th('document')}{th('quantity', true)}{th('amount', true)}<th /></tr></thead>
            <tbody className="divide-y divide-slate-800/60">{r.fills.map(f => <tr key={f.id}>
              <td className="p-2 font-mono text-xs" data-label={t('vehicles.date')}>{f.date}</td>
              <td className="p-2" data-label={t('vehicles.document')}>{f.purchase || f.note || '—'}</td>
              <td className="p-2 text-right font-mono" data-label={t('vehicles.quantity')}>{f.quantity.toFixed(2)} {unit}</td>
              <td className="p-2 text-right font-mono" data-label={t('vehicles.amount')}>{money(f.amount)}</td>
              <td className="p-2 text-right"><button type="button" onClick={() => remove('deleteFill', { id: f.id }, t('vehicles.confirmFill', { date: f.date }))} className="px-2 text-rose-300">{t('vehicles.delete')}</button></td>
            </tr>)}</tbody>
          </table></div>}
          <form onSubmit={e => { e.preventDefault(); void act('saveFill', { ...fill, vehicleId: selected }); }} className="flex flex-wrap items-end gap-3 border-t border-slate-800 p-4">
            <label className="flex min-w-0 flex-col gap-1 text-slate-300">{t('vehicles.purchase')}<select value={fill.purchaseId} onChange={e => { const p = data?.purchases.find(x => String(x.id) === e.target.value); setFill({ ...fill, purchaseId: e.target.value, ...(p ? { date: p.date.startsWith(month) ? p.date : fill.date, amount: String(p.cost) } : {}) }); }} className={`${input} w-80 max-w-full`}><option value="">{t('vehicles.noPurchase')}</option>{data?.purchases.map(p => <option key={p.id} value={p.id}>{p.date} {p.clientName} {p.label} · {money(p.cost)}</option>)}</select></label>
            <Field label={t('vehicles.date')} type="date" required value={fill.date} onChange={e => setFill({ ...fill, date: e.target.value })} />
            <Field label={`${t('vehicles.quantity')}, ${unit}`} required value={fill.quantity} onChange={e => setFill({ ...fill, quantity: e.target.value })} {...small} />
            <Field label={t('vehicles.amount')} required value={fill.amount} onChange={e => setFill({ ...fill, amount: e.target.value })} {...small} />
            {!fill.purchaseId && <Field label={t('vehicles.note')} value={fill.note} onChange={e => setFill({ ...fill, note: e.target.value })} />}
            <button type="submit" className={primary}>{t('vehicles.addFill')}</button>
          </form>
        </section>

        <section className={`${card} space-y-3 p-4`}>
          <h2 className="font-semibold text-white">{t('vehicles.norms')}</h2>
          <ul className="space-y-1">{r.norms.map(x => <li key={x.validFrom}><span className="font-mono text-xs">{x.validFrom}</span> · {x.norm} {unit} / 100 km{x.orderNo && ` · ${t('vehicles.orderNo')} ${x.orderNo}`}{r.norms.length > 1 && <button type="button" onClick={() => remove('deleteNorm', { vehicleId: selected, validFrom: x.validFrom }, t('vehicles.confirmNorm', { date: x.validFrom }))} className="px-2 text-rose-300">{t('vehicles.delete')}</button>}</li>)}</ul>
          <form onSubmit={e => { e.preventDefault(); void act('saveNorm', { ...norm, vehicleId: selected }); }} className="flex flex-wrap items-end gap-3">
            <Field label={t('vehicles.validFrom')} type="date" required value={norm.validFrom} onChange={e => setNorm({ ...norm, validFrom: e.target.value })} />
            <Field label={t('vehicles.norm')} required value={norm.norm} onChange={e => setNorm({ ...norm, norm: e.target.value })} {...small} />
            <Field label={t('vehicles.orderNo')} value={norm.orderNo} onChange={e => setNorm({ ...norm, orderNo: e.target.value })} className={`${input} w-32`} />
            <button type="submit" className="px-2 py-2 font-semibold text-emerald-300">{t('vehicles.addNorm')}</button>
          </form>
          <p className="max-w-3xl text-xs text-slate-400">{t('vehicles.normHint')}</p>
        </section>
      </>)}
    </div>
  );
}
