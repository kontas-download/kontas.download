// Companies whose first-steps list the user has put away; kept in a cookie so that the server does not render the list at all.
export const STEPS_COOKIE = 'steps_hidden';
const ids = (value: string | undefined) => (value || '').split('.').filter(x => /^\d+$/.test(x));

export const stepsHidden = (value: string | undefined, companyId: number) => ids(value).includes(String(companyId));
export const hideSteps = (value: string | undefined, companyId: number) => [...new Set([...ids(value), String(companyId)])].slice(-200).join('.');
