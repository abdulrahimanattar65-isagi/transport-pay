import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Loading, TripTable, useApi, useT } from '../ui';
import { inr } from '../util';

export default function Search() {
  const t = useT();
  const [sp] = useSearchParams();
  const term = sp.get('q') || '';
  const [q, setQ] = useState(term);
  const nav = useNavigate();
  const { data, error } = useApi(term ? `/search?q=${encodeURIComponent(term)}` : null);
  useEffect(() => { setQ(term); }, [term]);
  useEffect(() => { if (data && data.exact) nav(`/trips/${data.exact}`, { replace: true }); }, [data, nav]);
  return (
    <>
      <form className="search-big card" onSubmit={(e) => { e.preventDefault(); nav(`/search?q=${encodeURIComponent(q)}`); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={'🔍 ' + t('LR No, vehicle number or labour name')} autoFocus />
        <button className="btn">{t('Search')}</button>
      </form>
      {term && !data && <Loading error={error} />}
      {data && data.payees.length > 0 && (
        <>
          <h2>{t('Labour / Drivers')}</h2>
          <div className="tbl-wrap"><table><tbody>
            <tr><th>{t('Name')}</th><th>{t('Phone')}</th><th className="num">{t('Pending now')}</th><th /></tr>
            {data.payees.map((p) => (
              <tr key={p.id}><td><Link to={`/labour/${p.id}`}><b>{p.name}</b></Link></td><td>{p.phone}</td>
                <td className="num pos">{inr(p.pending)}</td>
                <td><Link className="btn sm light" to={`/labour/${p.id}`}>{t('Payment history')}</Link></td></tr>
            ))}
          </tbody></table></div>
        </>
      )}
      {data && data.trips.length > 0 && <><h2>{t('Trips')}</h2><TripTable rows={data.trips} /></>}
      {data && !data.trips.length && !data.payees.length && <div className="card empty">Nothing found for "{term}".</div>}
    </>
  );
}
