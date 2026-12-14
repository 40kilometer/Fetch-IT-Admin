import Link from "next/link";
import { AdminIcon } from "./admin-icon";

export function PaymentTabs({ label, items, compact = false }: {
  label: string;
  items: readonly { label: string; href: string; current: boolean }[];
  compact?: boolean;
}) {
  return <nav className={compact ? "queue-tabs payment-status-tabs" : "queue-tabs payment-view-tabs"} aria-label={label}>
    {items.map(item => <Link key={item.href} href={item.href} aria-current={item.current ? "page" : undefined}
      className={item.current ? "btn btn-primary" : "btn"}>{item.label}</Link>)}
  </nav>;
}

export function PaymentSearch({ action, values, query, label, placeholder, clearHref, sort }: {
  action: string;
  values: Record<string, string>;
  query: string;
  label: string;
  placeholder: string;
  clearHref: string;
  sort?: { value: string; options: readonly { value: string; label: string }[] };
}) {
  return <form key={JSON.stringify([query, sort?.value])} action={action} className="payment-search" role="search" aria-label={label}>
    {Object.entries(values).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
    <label>{label}<span className="payment-search-field"><AdminIcon name="lookup" />
      <input className="input" type="search" name="q" defaultValue={query} maxLength={100} placeholder={placeholder} />
    </span></label>
    {sort && <label>Sort by<select className="input" name="sort" defaultValue={sort.value}>
      {sort.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select></label>}
    <div className="filter-actions"><button className="btn">{sort ? "Apply" : "Search"}</button>
      {query && <Link className="btn" href={clearHref}>Clear search</Link>}
    </div>
  </form>;
}
