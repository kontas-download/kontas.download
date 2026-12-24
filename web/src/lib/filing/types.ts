import type Database from 'better-sqlite3';
import type { ApiProvider, Access, ConnectionStatus } from '../api-access';
import type { SoapPost } from './soap';

// Filing providers are the state systems a file may be sent to. Neither system takes a final submission from the program: VMI EDS keeps
// the file unconfirmed and Sodra EDAS keeps it as a draft until a person confirms or signs it there.
export type FilingProviderId = Extract<ApiProvider, 'VMI_EDS' | 'SODRA_EDAS' | 'RC'>;
// SENDING: written before the request, stays when the program stopped in the middle. UNKNOWN: no answer, the file may have arrived.
export type FilingResultCode = 'NOT_IMPLEMENTED' | 'SENDING' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'ERROR' | 'UNKNOWN';
export interface FilingResult {
  result: FilingResultCode;
  /** The program's own sentence (Lithuanian, translated for the screen). */
  message: string;
  /** The words of the institution, shown as received. */
  detail?: string | null;
  ref: string | null;
  /** Where the person continues: the document in EDAS. Short-lived, so it is never stored. */
  link?: string | null;
}
export interface FilingDoc { name: string; content: string; description: string; personCode: string }

export interface FilingProvider {
  id: FilingProviderId;
  label: string;
  /** Where the file is filed by hand. */
  manualUrl: string;
  supports(formCode: string): boolean;
  status(db: Database.Database, companyId: number): ConnectionStatus;
  submit(access: Access, doc: FilingDoc, post: SoapPost): Promise<FilingResult>;
  checkStatus(access: Access, ref: string, post: SoapPost): Promise<FilingResult>;
  /** Tries the user name and the password without sending any document. Null when they work, otherwise the reason. */
  testAccess(access: Access, post: SoapPost): Promise<string | null>;
}
