export function inr(v, decimals) {
  const n = Number(v) || 0;
  const s = Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: decimals ? 2 : 0, maximumFractionDigits: 2 });
  return (n < 0 ? '-' : '') + '₹' + s;
}
export function fmtDate(s) {
  if (!s) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : s;
}
const p2 = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const today = () => iso(new Date());
export const thisMonth = () => today().slice(0, 7);
export function quickRanges() {
  const t = new Date();
  const week = new Date(t); week.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  const mStart = new Date(t.getFullYear(), t.getMonth(), 1);
  const mEnd = new Date(t.getFullYear(), t.getMonth() + 1, 0);
  const lmEnd = new Date(t.getFullYear(), t.getMonth(), 0);
  const lmStart = new Date(lmEnd.getFullYear(), lmEnd.getMonth(), 1);
  return [['Today', iso(t), iso(t)], ['This week', iso(week), iso(t)],
    ['This month', iso(mStart), iso(mEnd)], ['Last month', iso(lmStart), iso(lmEnd)]];
}
export const num = (v) => parseFloat(String(v ?? '').replace(/[,₹\s]/g, '')) || 0;
