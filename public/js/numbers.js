const numberFormat = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 2, useGrouping: false });

export function formatNumber(value) {
  return numberFormat.format(Math.abs(value) < 0.005 ? 0 : value);
}
