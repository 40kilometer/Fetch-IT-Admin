import Link from "next/link";
import { AdminIcon } from "@/components/admin-icon";
import { Pager } from "@/components/admin-ui";
import { requireAdminPage } from "@/lib/admin-access";
import { queryLink, queryValue, type SearchParams } from "@/lib/admin-ui";
import { VEHICLE_LABEL } from "@/lib/constants";
import { FLAG_CUSTOMERS, getRiderPerformance, PERFORMANCE_SERVICE_LABEL, STRONG_AVERAGE, STRONG_MIN_RATINGS, type ServicePerformance } from "@/lib/rider-performance";
import styles from "./performance.module.css";

const path = "/dashboard/rider-performance";
const pageSize = 20;
const tabs = [
  { value: "", label: "All riders", icon: "riders", tone: "neutral" },
  { value: "flagged", label: "Needs review", icon: "cases", tone: "flagged" },
  { value: "strong", label: "Performing well", icon: "reports", tone: "strong" },
] as const;

function Score({ label, score }: { label: string; score: ServicePerformance }) {
  return <div className={styles.score}>
    <span className={styles.mobileLabel}>{label}</span>
    {score.average === null ? <span className={styles.meta}>No ratings</span> : <>
      <strong><span className={styles.star} aria-hidden="true">★</span> {score.average.toFixed(1)}<span className={styles.visuallyHidden}> out of 5</span></strong>
      <span className={styles.meta}>{score.ratings} {score.ratings === 1 ? "rating" : "ratings"}</span>
    </>}
  </div>;
}

export default async function RiderPerformancePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdminPage();
  const query = await searchParams;
  const q = queryValue(query, "q").trim().slice(0, 100);
  const requestedStatus = queryValue(query, "status");
  const status = tabs.find(tab => tab.value === requestedStatus)?.value ?? "";
  const riders = await getRiderPerformance({ name: q });
  const flagged = riders.filter(rider => rider.flagged.length > 0);
  const strong = riders.filter(rider => rider.strong);
  const sortByFlag = (a: typeof riders[number], b: typeof riders[number]) => Number(b.flagged.length > 0) - Number(a.flagged.length > 0);
  const results = status === "flagged" ? flagged : status === "strong" ? strong : [...riders].sort(sortByFlag);
  const totals = { "": riders.length, flagged: flagged.length, strong: strong.length };
  const pages = Math.max(1, Math.ceil(results.length / pageSize));
  const requestedPage = Number(queryValue(query, "page"));
  const page = Number.isSafeInteger(requestedPage) ? Math.max(1, Math.min(pages, requestedPage)) : 1;
  const visible = results.slice((page - 1) * pageSize, page * pageSize);

  return <div className={styles.workspace}>
    <header className={styles.header}>
      <div><p className={styles.period}>Last 30 days</p><h1>Rider Performance</h1><p className={styles.subtitle}>Compare customer ratings across services and spot riders who need a review.</p></div>
      <Link className={`btn ${styles.control}`} href="/dashboard/cases?team=safety"><AdminIcon name="cases" /> Open safety cases</Link>
    </header>

    <nav className={styles.summary} aria-label="Filter riders by performance">
      {tabs.map(tab => <Link key={tab.value} href={queryLink(path, { status: tab.value, q })} aria-current={status === tab.value ? "true" : undefined} className={styles.tile} data-tone={tab.tone}>
        <span className={styles.tileIcon}><AdminIcon name={tab.icon} /></span>
        <span className={styles.tileLabel}>{tab.label}</span>
        <strong>{totals[tab.value].toLocaleString("en-PH")}</strong>
        <span className={styles.arrow} aria-hidden="true">→</span>
      </Link>)}
    </nav>

    <section className={`card ${styles.riderPanel}`} aria-labelledby="performance-riders">
      <div className={styles.toolbar}>
        <div><h2 id="performance-riders">{tabs.find(tab => tab.value === status)?.label}</h2>
          <p className={styles.meta}>{results.length.toLocaleString("en-PH")} {results.length === 1 ? "rider" : "riders"}{q ? " found" : ""}</p></div>
        <form action={path} className={styles.search} role="search" aria-label="Find a rider">
          {status && <input type="hidden" name="status" value={status} />}
          <label className={styles.visuallyHidden} htmlFor="performance-search">Rider name</label>
          <input key={q} id="performance-search" className={`input ${styles.control}`} name="q" type="search" defaultValue={q} placeholder="Search rider name" maxLength={100} />
          <button className={`btn ${styles.control}`} type="submit">Search</button>
          {q && <Link className={`btn ${styles.control}`} href={queryLink(path, { status })}>Clear</Link>}
        </form>
      </div>

      {visible.length ? <>
        <div className={styles.columnNames} aria-hidden="true"><span>Rider</span><span>Delivery</span><span>Passenger rides</span><span>Completed</span><span>Status</span></div>
        <ul className={styles.list}>
          {visible.map(rider => {
            const needsReview = rider.flagged.length > 0;
            const details = needsReview ? rider.flagged.map(service => PERFORMANCE_SERVICE_LABEL[service]).join(" · ") : null;
            const serviceParam = rider.flagged.length === 1 ? `?service=${rider.flagged[0]}` : "";
            const statusLabel = needsReview ? "Needs review" : rider.strong ? "Performing well" : rider.services.DELIVERY.ratings || rider.services.RIDE.ratings ? "Rated" : "Unrated";
            return <li key={rider.id}>
              <Link className={styles.rider} href={`/dashboard/riders/${rider.id}${serviceParam}#customer-reviews`} data-tone={needsReview ? "flagged" : rider.strong ? "strong" : "neutral"}>
                <div className={styles.identity}><strong>{rider.name}</strong><span className={styles.meta}>{rider.vehicle ? VEHICLE_LABEL[rider.vehicle] : "Vehicle not set"}</span></div>
                <Score label="Delivery" score={rider.services.DELIVERY} />
                <Score label="Passenger rides" score={rider.services.RIDE} />
                <div className={styles.completed}><span className={styles.mobileLabel}>Completed</span><strong>{rider.completed.toLocaleString("en-PH")}</strong></div>
                <div className={styles.state}><span className={styles.badge}>{statusLabel}</span>{details && <span className={styles.meta}>{details}</span>}</div>
                <span className={styles.rowArrow} aria-hidden="true">→</span>
              </Link>
            </li>;
          })}
        </ul>
      </> : <div className={styles.empty}><AdminIcon name={status === "flagged" ? "cases" : "riders"} /><h3>{q ? "No riders match this search" : status === "flagged" ? "No riders flagged" : status === "strong" ? "No riders meet the rating benchmark yet" : "No riders to show"}</h3>{q && <Link className="text-link" href={queryLink(path, { status })}>Clear search</Link>}</div>}
    </section>
    {pages > 1 && <Pager page={page} pages={pages} total={results.length} noun="riders" href={next => queryLink(path, { status, q }, next)} />}
    <details className={styles.rules}><summary>How performance is assessed</summary>
      <p><strong>Needs review</strong> means at least {FLAG_CUSTOMERS} different customers left a 1- or 2-star rating for the same service in the last 30 days. Admin can open the rider record to check the reviews and bookings.</p>
      <p><strong>Performing well</strong> means the rider has at least {STRONG_MIN_RATINGS} ratings in a service and averages {STRONG_AVERAGE} stars or more in each service with that many ratings, with no flag.</p>
    </details>
  </div>;
}
