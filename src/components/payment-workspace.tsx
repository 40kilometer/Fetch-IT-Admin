import Link from "next/link";

export function PaymentTabs({ label, items }: {
  label: string;
  items: readonly { label: string; href: string; current: boolean }[];
}) {
  return <nav className="queue-tabs" aria-label={label}>
    {items.map(item => <Link key={item.href} href={item.href} aria-current={item.current ? "page" : undefined}
      className={item.current ? "btn btn-primary" : "btn"}>{item.label}</Link>)}
  </nav>;
}

export function PaymentSearch({ action, values, query, label, placeholder, clearHref }: {
  action: string;
  values: Record<string, string>;
  query: string;
  label: string;
  placeholder: string;
  clearHref: string;
}) {
  return <form key={query} action={action} className="card filters payment-search" role="search" aria-label={label}>
    {Object.entries(values).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    <label>{label}<input className="input" type="search" name="q" defaultValue={query} maxLength={100} placeholder={placeholder} /></label>
    <div className="filter-actions"><button className="btn btn-primary">Search</button>
      {query && <Link className="btn" href={clearHref}>Clear search</Link>}
    </div>
  </form>;
}
