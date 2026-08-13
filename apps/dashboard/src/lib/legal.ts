/**
 * Single source of truth for the legal pages (/terms, /privacy, /refund-policy).
 *
 * You do NOT need a registered company. Paddle supports selling as an individual
 * / sole trader — you complete an identity check instead of business
 * verification. So `registrationNumber` and `address` are optional here: leave
 * them as empty strings and the pages simply omit them.
 *
 * ⚠️ `legalName` and `jurisdiction` DO need real values. Terms and a privacy
 * notice have to say who the customer is contracting with and who is
 * responsible for their data — a policy that identifies nobody fails both
 * Paddle's review and basic data-protection expectations. As an individual,
 * your own full legal name is the correct value.
 */
export interface CompanyDetails {
  /** Trading / product name shown to customers. */
  productName: string;
  /** Your full legal name (individual/sole trader) or registered company name. */
  legalName: string;
  /** Country (or state) whose law governs. e.g. "Kenya". */
  jurisdiction: string;
  /** Optional. Leave '' to omit — sensible if this would be your home address. */
  address: string;
  /** Optional. Leave '' to omit — individuals/sole traders usually have none. */
  registrationNumber: string;
  supportEmail: string;
  privacyEmail: string;
  websiteUrl: string;
}

export const COMPANY: CompanyDetails = {
  productName: 'Villa Code',
  legalName: 'Jordan Sserugo',
  jurisdiction: 'Uganda',
  address: '',
  registrationNumber: '',
  supportEmail: 'jomodes82@gmail.com',
  privacyEmail: 'jomodes82@gmail.com',
  websiteUrl: 'https://villacode.site'
};

/**
 * One sentence identifying who is behind the service, built from whatever
 * details are actually filled in. Keeps the legal pages readable whether you
 * are an individual with just a name, or a company with a full registration.
 */
export function operatorIdentity(): string {
  const parts = [COMPANY.legalName];
  if (COMPANY.registrationNumber) parts.push(`company number ${COMPANY.registrationNumber}`);
  if (COMPANY.address) parts.push(`of ${COMPANY.address}`);
  else if (COMPANY.jurisdiction) parts.push(`based in ${COMPANY.jurisdiction}`);
  return parts.join(', ');
}

/** Shown as "Last updated" on every legal page. Bump when you change the text. */
export const LEGAL_LAST_UPDATED = '12 August 2026';
