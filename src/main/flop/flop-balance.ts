const PLANCK = 10n ** 18n;

export function formatFlopAmount(planck: string): string | null {
  if (!/^\d+$/u.test(planck)) return null;
  const value = BigInt(planck);
  const whole = value / PLANCK;
  const fraction = (value % PLANCK).toString().padStart(18, "0").slice(0, 4).replace(/0+$/u, "");
  return fraction.length === 0 ? whole.toString() : `${whole}.${fraction}`;
}

export function formatFlopBalance(free: string, reserved: string): string | null {
  if (!/^\d+$/u.test(free) || !/^\d+$/u.test(reserved)) return null;
  return formatFlopAmount((BigInt(free) + BigInt(reserved)).toString());
}
