/** Plain-language meaning of the OracleGuard reason codes. */
const REASONS: Record<string, string> = {
  OK: 'Both price feeds are recent and agree.',
  DIVERGE: 'The two price feeds disagree by more than the limit.',
  DEPEG: 'A price is too far from $1.00.',
  STALE: 'At least one price feed has not been updated within the time limit.',
  STEP_JUMP: 'The price moved too far since the last accepted price.',
  BAD_PRICE: 'A feed returned a price that is not valid.',
  NO_FEED: 'A price feed did not answer.',
  TRIPPED: 'The breaker was tripped earlier and has not been reset.',
};

export const describeReason = (code: string): string =>
  REASONS[code] ?? `The safety check reported ${code}.`;
