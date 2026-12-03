// Issues the cash order of a movement (or finds the issued one) and shows its PDF in a new tab, opened at once so that it is not blocked as a pop-up.
export async function openCashOrder(source: string, fallback: string): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const res = await fetch('/api/cash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || fallback);
    const url = `/api/cash/orders/${data.order.id}/pdf`;
    if (tab) tab.location.href = url; else window.location.href = url;
  } catch (e) {
    tab?.close();
    throw e;
  }
}
