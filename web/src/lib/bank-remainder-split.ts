// Shared by the bank page in the browser and the server, so it must not import server code.
export const FEE_ACCOUNT = '6118', LOSS_ACCOUNT = '6803', GAIN_ACCOUNT = '5803';
export interface RemainderPart { account: string; amount: number }
export const cents = (value: number) => Math.round(value * 100);

/** The bank's exchange fee as printed on the card line ("VALIUTOS KEITIMO MOK 0.48 EUR"); 0 when the text has none. */
export function exchangeFee(notes: string | null | undefined): number {
  const m = /KEITIMO\s+MOK[^\s\d]*\s+(\d+)[.,](\d{2})\s+EUR\b/i.exec(notes || '');
  return m ? Number(`${m[1]}.${m[2]}`) : 0;
}

/** Signed SQL sum of what is already booked from the remainder of bank row `t`. */
export const BOOKED_REMAINDER = `COALESCE((SELECT SUM(CASE WHEN e.creditAccount='4430' THEN e.amount ELSE -e.amount END) FROM GeneralEntry e WHERE e.companyId=t.companyId AND e.sourceType='BANK_REMAINDER' AND e.sourceId=t.id),0)`;
