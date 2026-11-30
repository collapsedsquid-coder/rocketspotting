// Number formatting shared by the planner's messages and the UI.

/** Tonnes as "123.4 t", or kilograms below a tonne ("340 kg", "12 kg", "0.4 kg"). */
export function fmtMass(t: number): string {
  const a = Math.abs(t);
  if (a >= 1 || a === 0) return `${(Math.round(t * 10) / 10).toLocaleString('en-US')}\u00a0t`; // non-breaking space keeps number and unit together
  const kg = t * 1000;
  const r = Math.abs(kg) >= 10 ? Math.round(kg) : Math.round(kg * 10) / 10;
  return `${r.toLocaleString('en-US')}\u00a0kg`;
}
