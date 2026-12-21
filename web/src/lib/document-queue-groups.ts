// Pure grouping of the received-document queue: documents that came in one e-mail (same batchId) are shown as one block.
export interface QueueChild { id: number; fileName: string; role: 'PAYMENT_RECEIPT' | 'ATTACHMENT' | string }
export interface QueueRow { id: number; batchId?: string | null; sender?: string | null; originalSender?: string | null; receivedAt: string; children?: QueueChild[]; summary?: { docKind?: string | null } | null }
// A receipt left without its invoice is a purchase of its own; only another document (delivery note, page) is a file of the e-mail. A document not yet recognized counts as a purchase.
const isPurchase = (r: QueueRow) => r.summary?.docKind !== 'OTHER';
export type QueueItem<T extends QueueRow> =
  | { kind: 'single'; row: T }
  | { kind: 'batch'; batchId: string; sender: string | null; receivedAt: string; rows: T[]; purchases: number; files: number };

// Keeps the order of `rows`; a block takes the place of its first (newest) member. A batch with only one visible member is an ordinary row.
export function groupQueueByBatch<T extends QueueRow>(rows: T[]): QueueItem<T>[] {
  const slots: ({ row: T } | { batchId: string; rows: T[] })[] = [];
  const batches = new Map<string, { batchId: string; rows: T[] }>();
  for (const row of rows) {
    if (!row.batchId) { slots.push({ row }); continue; }
    let batch = batches.get(row.batchId);
    if (!batch) { batch = { batchId: row.batchId, rows: [] }; batches.set(row.batchId, batch); slots.push(batch); }
    batch.rows.push(row);
  }
  return slots.map((slot): QueueItem<T> => {
    if ('row' in slot) return { kind: 'single', row: slot.row };
    if (slot.rows.length < 2) return { kind: 'single', row: slot.rows[0] };
    const files = slot.rows.reduce((sum, r) => sum + 1 + (r.children?.length ?? 0), 0);
    const receivedAt = slot.rows.reduce((min, r) => (r.receivedAt < min ? r.receivedAt : min), slot.rows[0].receivedAt);
    const sender = slot.rows.map(r => r.originalSender || r.sender).find(Boolean) ?? null;
    return { kind: 'batch', batchId: slot.batchId, sender, receivedAt, rows: slot.rows, purchases: slot.rows.filter(isPurchase).length, files };
  });
}

// Plural category of a count in the interface language (lt: one/few/other, ru: one/few/many, en: one/other).
export const pluralCategory = (n: number, locale: string): 'one' | 'few' | 'many' | 'other' => new Intl.PluralRules(locale).select(n) as 'one' | 'few' | 'many' | 'other';
