import { paymentTotals } from "@/lib/payment-totals";
import styles from "./reports.module.css";
import { requireAdminPage } from "@/lib/admin-access";
import Link from 'next/link';
import { db } from '@/lib/db';
import { bookingWhere, dateBounds, bookingQuery, type BookingFilters } from '@/lib/operations';
import { BOOKING_STATUS_LABEL, VEHICLE_LABEL } from '@/lib/constants';
import { DashboardCharts, type DayPoint } from '../dashboard-charts';
export default async function ReportsPage({searchParams}:{searchParams:Promise<BookingFilters>}) {
  await requireAdminPage();
  const raw=await searchParams;const now=new Date();const today=new Date(now.getTime()+8*3600000).toISOString().slice(0,10);
  const from=typeof raw.from==='string'&&raw.from?raw.from:new Date(now.getTime()+8*3600000-29*86400000).toISOString().slice(0,10),to=typeof raw.to==='string'&&raw.to?raw.to:today,type=raw.type==='RIDE'||raw.type==='DELIVERY'?raw.type:'';
  let error='';try{const bounds=dateBounds(from,to);if(bounds.gte&&bounds.lte&&bounds.lte.getTime()-bounds.gte.getTime()>366*86400000)throw new Error('Choose a range of up to 366 days.');}catch(e){error=e instanceof Error?e.message:'Choose valid dates.';}
  const where=error?{}:bookingWhere({from,to,type});
  const [bookings,riderGroups]=error?[[],[]]:await Promise.all([
    db.booking.findMany({where,select:{paymentMethod:true,paymentStatus:true,status:true,vehicleClass:true,totalFare:true,rewardDiscount:true,customerPaidAmount:true,demoCommission:true,demoRiderEarnings:true,createdAt:true}}),
    db.booking.groupBy({where:{AND:[where,{riderId:{not:null}}]},by:['riderId','status'],_count:{_all:true},_sum:{totalFare:true}}),
  ]);
  const completed=bookings.filter(b=>b.status==='DELIVERED'),cancelled=bookings.filter(b=>b.status==='CANCELLED'),fare=completed.reduce((sum,b)=>sum+Number(b.totalFare),0);
  const { cash, online, commission, commissionAfterVouchers } = paymentTotals(bookings);
  const rate=(count:number)=>bookings.length?`${(count/bookings.length*100).toFixed(1)}%`:'—';
  const days:DayPoint[]=[];if(!error){for(let d=new Date(from+'T00:00:00Z');d<=new Date(to+'T00:00:00Z');d=new Date(d.getTime()+86400000)){const key=d.toISOString().slice(0,10);days.push({date:key,label:d.toLocaleDateString('en-PH',{month:'short',day:'numeric',timeZone:'UTC'}),bookings:0,revenue:0});}}
  const dayMap=new Map(days.map(d=>[d.date,d]));const status=new Map<string,number>(),vehicles=new Map<string,number>();
  for(const b of bookings){const d=dayMap.get(new Date(b.createdAt.getTime()+8*3600000).toISOString().slice(0,10));if(d){d.bookings++;if(b.status==='DELIVERED')d.revenue+=Number(b.totalFare);}status.set(b.status,(status.get(b.status)??0)+1);vehicles.set(b.vehicleClass,(vehicles.get(b.vehicleClass)??0)+1);}
  const riderMap=new Map<string,{assigned:number;completed:number;cancelled:number;fare:number}>();for(const g of riderGroups){const id=g.riderId!;const row=riderMap.get(id)??{assigned:0,completed:0,cancelled:0,fare:0};row.assigned+=g._count._all;if(g.status==='DELIVERED'){row.completed+=g._count._all;row.fare+=Number(g._sum.totalFare??0);}if(g.status==='CANCELLED')row.cancelled+=g._count._all;riderMap.set(id,row);}
  const riders=await db.user.findMany({where:{id:{in:[...riderMap.keys()]}},select:{id:true,name:true}});const names=new Map(riders.map(r=>[r.id,r.name]));
  const period = (length: number) => new Date(Date.parse(today) - (length - 1) * 86400000).toISOString().slice(0, 10);
  const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
  const date = new Intl.DateTimeFormat("en-PH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const service = type === "RIDE" ? "Rides" : type === "DELIVERY" ? "Deliveries" : "All services";
  const metrics = [
    ["Bookings", bookings.length.toLocaleString("en-PH"), service],
    ["Completion rate", rate(completed.length), completed.length + " completed"],
    ["Cancellation rate", rate(cancelled.length), cancelled.length + " cancelled"],
    ["Completed fare", money.format(fare), "Before vouchers and refunds"],
  ];

  return (
    <div className={styles.report}>
      <header className={styles.row}>
        <div>
          <h1>Reports</h1>
          {!error && <p>{service} · {date.format(Date.parse(from))} – {date.format(Date.parse(to))} · Philippine time</p>}
        </div>
        {!error && <div>
          <a className="btn" href={"/api/bookings/export?" + bookingQuery({ from, to, type })}>
            Export bookings (CSV)
          </a>
          {bookings.length > 5000 && <p>Export includes the latest 5,000 matches only.</p>}
        </div>}
      </header>

      <div className={"card " + styles.controls}>
        <nav aria-label="Report period">
          {[1, 7, 30].map(length => (
            <Link key={length} prefetch={false}
              aria-current={from === period(length) && to === today ? "page" : undefined}
              href={"/dashboard/reports?" + bookingQuery({ from: period(length), to: today, type })}>
              {length === 1 ? "Today" : "Last " + length + " days"}
            </Link>
          ))}
        </nav>
        <form key={bookingQuery({ from, to, type })}>
          <label>From date<input required className="input" type="date" name="from" defaultValue={from}/></label>
          <label>To date<input required className="input" type="date" name="to" defaultValue={to}/></label>
          <label>Service<select className="input" name="type" defaultValue={type}>
            <option value="">All services</option>
            <option value="DELIVERY">Delivery</option>
            <option value="RIDE">Ride</option>
          </select></label>
          <button className="btn btn-primary">Apply filters</button>
        </form>
      </div>

      {error ? <p className="error-message" role="alert">{error}</p> : <>
        <section aria-label="Booking summary" className={"card " + styles.summary}>
          <dl>
            {metrics.map(([label, value, note]) => <div key={label}>
              <dt>{label}</dt><dd>{value}</dd><dd>{note}</dd>
            </div>)}
          </dl>
          <details>
            <summary>How these numbers are calculated</summary>
            <p>Bookings are grouped by creation date in Philippine time. Rates use current outcomes and count unfinished bookings in the total. Completed fare adds the quoted fares of completed bookings.</p>
            <p>Collections exclude vouchers and refunds. Online payments are simulated. Fees apply only to completed bookings.</p>
          </details>
        </section>

        {!bookings.length ? <div className={"card " + styles.empty}>
          <h2>No matching bookings</h2><p>Try a longer period or select all services.</p>
        </div> : <DashboardCharts days={days}
          statusBreakdown={[...status].map(([s,count]) => ({status:s,label:BOOKING_STATUS_LABEL[s] ?? s,count}))}
          vehicleBreakdown={[...vehicles].map(([v,count]) => ({vehicleClass:v,label:VEHICLE_LABEL[v] ?? v,count}))}
          bookingTitle="Bookings by day" fareTitle="Gross completed fares by booking date"
        />}

        <section aria-label="Payments" className={styles.payments}>
          <div className="card">
            <h2>Cash collections</h2>
            <dl><div><dt>Confirmed cash</dt><dd>{money.format(cash.collected)}</dd></div><div><dt>Vouchers</dt><dd>{money.format(cash.vouchers)}</dd></div><div><dt>Refunds</dt><dd>{money.format(cash.refunded)}</dd></div></dl>
          </div>
          <div className="card">
            <h2>Online payments <span>Test only</span></h2>
            <dl>
              <div><dt>Collections</dt><dd>{money.format(online.collected)}</dd></div>
              <div><dt>Vouchers</dt><dd>{money.format(online.vouchers)}</dd></div>
              <div><dt>Refunds</dt><dd>{money.format(online.refunded)}</dd></div>
              <div><dt>Completed booking fees</dt><dd>{money.format(commission)}</dd></div>
              <div><dt>Fees after completed vouchers</dt><dd>{money.format(commissionAfterVouchers)}</dd></div>
            </dl>
          </div>
        </section>

        <section aria-labelledby="rider-performance">
          <div className={styles.row}>
            <div><h2 id="rider-performance">Rider performance</h2>
              <p>Assigned bookings in this period, sorted by most completed.</p></div>
            <strong>{riderMap.size} {riderMap.size === 1 ? "rider" : "riders"}</strong>
          </div>
          <div className={"card table-card " + styles.table} tabIndex={0} role="region" aria-label="Rider results">
            <table>
              <thead><tr>{["Rider","Assigned","Completed","Cancelled","Completion rate","Completed fare"].map(title =>
                <th scope="col" key={title}>{title}</th>)}</tr></thead>
              <tbody>
                {[...riderMap].sort((a,b) => b[1].completed - a[1].completed).map(([id,r]) => (
                  <tr key={id}>
                    <td><Link href={"/dashboard/riders/" + id}>{names.get(id) ?? "Rider"} &rarr;</Link></td>
                    <td>{r.assigned}</td><td>{r.completed}</td><td>{r.cancelled}</td>
                    <td>{(r.completed / r.assigned * 100).toFixed(1)}%</td>
                    <td>{money.format(r.fare)}</td>
                  </tr>
                ))}
                {!riderMap.size && <tr><td colSpan={6}>No rider assignments in this range.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </>}
    </div>
  );
}
