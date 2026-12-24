import { connectionStatus } from '../api-access';
import { edasCheck, edasSubmit, edasTestAccess } from './edas';
import { edsCheck, edsSubmit, edsTestAccess } from './eds';
import type { FilingProvider, FilingProviderId, FilingResult } from './types';

// Form code -> the system it is filed to. FORM_PROVIDER is the single mapping. i.SAF is not here: it is filed in several steps with a client certificate (lib/imas).
export const FORM_PROVIDER: Record<string, FilingProviderId> = {
  FR0600: 'VMI_EDS', FR0564: 'VMI_EDS', GPM313: 'VMI_EDS', GPM312: 'VMI_EDS', PLN204: 'VMI_EDS',
  SAM: 'SODRA_EDAS', '1-SD': 'SODRA_EDAS', '2-SD': 'SODRA_EDAS',
  FS: 'RC',
};

type Calls = Pick<FilingProvider, 'submit' | 'checkStatus' | 'testAccess'>;
const provider = (id: FilingProviderId, label: string, manualUrl: string, calls: Calls): FilingProvider =>
  ({ id, label, manualUrl, supports: formCode => FORM_PROVIDER[formCode] === id, status: (db, companyId) => connectionStatus(db, companyId, id), ...calls });

const noRc: FilingResult = { result: 'NOT_IMPLEMENTED', message: 'Duomenų siuntimas į Registrų centrą neįmanomas: finansinių ataskaitų teikimo sąsajos nėra. Atsisiųskite failą ir pateikite Registrų centro e. paslaugose rankiniu būdu.', ref: null };

export const PROVIDERS: Record<FilingProviderId, FilingProvider> = {
  VMI_EDS: provider('VMI_EDS', 'VMI EDS', 'https://deklaravimas.vmi.lt', { submit: edsSubmit, checkStatus: edsCheck, testAccess: edsTestAccess }),
  SODRA_EDAS: provider('SODRA_EDAS', 'Sodra EDAS', 'https://draudejai.sodra.lt', { submit: edasSubmit, checkStatus: edasCheck, testAccess: edasTestAccess }),
  RC: provider('RC', 'Registrų centras', 'https://www.registrucentras.lt', { submit: async () => noRc, checkStatus: async () => noRc, testAccess: async () => noRc.message }),
};
