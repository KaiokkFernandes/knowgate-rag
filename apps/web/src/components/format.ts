const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const numberFormat = new Intl.NumberFormat('pt-BR');
const usdFormat = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 4,
});

export const formatDate = (iso: string) => dateFormat.format(new Date(iso));
export const formatNumber = (value: number) => numberFormat.format(value);
export const formatUsd = (value: number) => usdFormat.format(value);
