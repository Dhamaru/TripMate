// Emails used by our own checks. They must never count as real travellers.
// Covers the reserved test domains, our own test domain, throwaway inboxes
// and the "qa." style names earlier checks signed up with.
export const TEST_EMAIL_RE =
  /@(.*\.)?(example\.(com|org|net)|tripmate\.dev|tripmate-test\.com|test\.com|yopmail\.com|mailinator\.com|mailnull\.com)$|\.(test|example|invalid)$|^(qa|qatest|sec|golden_eval)[._-]/i;
