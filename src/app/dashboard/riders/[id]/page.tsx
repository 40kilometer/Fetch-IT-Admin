import { requireAdminPage } from "@/lib/admin-access";
import type { Booking } from '@prisma/client';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { ACTIVE_STATUSES } from '@/lib/operations';
import { VEHICLE_LABEL } from '@/lib/constants';
import { queryValue, type SearchParams } from '@/lib/admin-ui';
import { getRiderPerformance, PERFORMANCE_SERVICES, PERFORMANCE_SERVICE_LABEL, serviceScore } from '@/lib/rider-performance';
import { StatusBadge } from '../../status-badge';
import { BanButton } from '../../ban-button';
import { RiderCoverageEditor } from '@/components/rider-coverage-editor';
import { riderCoverageOptions } from '@/lib/rider-coverage';
import styles from '../../rider-performance/performance.module.css';
import bookingStyles from './profile-bookings.module.css';

const bookingFields = { id: true, refCode: true, status: true, type: true, dropoffLabel: true, totalFare: true } as const;
type ProfileBooking = Pick<Booking, keyof typeof bookingFields>;

function ProfileBookings({ id, title, empty, bookings }: { id: string; title: string; empty: string; bookings: ProfileBooking[] }) {
  return <section className={`card ${bookingStyles.panel}`} aria-labelledby={id}>
    <h2 className={bookingStyles.heading} id={id}>{title}</h2>
    {bookings.length > 0 ? <ul className={bookingStyles.list}>
      {bookings.map(booking => <li key={booking.id}>
        <Link className={bookingStyles.row} href={`/dashboard/bookings/${booking.id}`}>
          <span className={bookingStyles.identity}>
            <strong>{booking.refCode}</strong>
            <span className={bookingStyles.service} data-service={booking.type}>{PERFORMANCE_SERVICE_LABEL[booking.type]}</span>
          </span>
          <span className={bookingStyles.destination}>{booking.dropoffLabel}</span>
          <span className={bookingStyles.fare}><span className={bookingStyles.visuallyHidden}>Fare </span>₱{booking.totalFare.toFixed(2)}</span>
          <span className={bookingStyles.status}><StatusBadge status={booking.status} type={booking.type} /></span>
          <span className={bookingStyles.arrow} aria-hidden="true">→</span>
        </Link>
      </li>)}
    </ul> : <p className={bookingStyles.empty}>{empty}</p>}
  </section>;
}

export default async function RiderProfile({params, searchParams}:{params:Promise<{id:string}>; searchParams:Promise<SearchParams>}) {
  await requireAdminPage();
  const [{id}, query] = await Promise.all([params, searchParams]);
  const filter = PERFORMANCE_SERVICES.find(service => service === queryValue(query, 'service'));
  const rider=await db.user.findUnique({where:{id},include:{riderProfile:true,riderPresence:true}});if(!rider||rider.role!=='RIDER') notFound();
  const [active,recent,reviews,completed,cancelled,total,[performance],rating]=await Promise.all([
    db.booking.findMany({where:{riderId:id,status:{in:ACTIVE_STATUSES}},orderBy:{createdAt:'desc'},take:50,select:bookingFields}),
    db.booking.findMany({where:{riderId:id,status:{in:['DELIVERED','CANCELLED']}},orderBy:[{updatedAt:'desc'},{id:'desc'}],take:25,select:bookingFields}),
    db.customerReview.findMany({where:{riderId:id,...(filter ? {booking:{type:filter}} : {})},include:{customer:{select:{name:true}},booking:{select:{refCode:true,type:true}}},orderBy:[{createdAt:'desc'},{id:'desc'}],take:20}),
    db.booking.count({where:{riderId:id,status:'DELIVERED'}}),db.booking.count({where:{riderId:id,status:'CANCELLED'}}),db.booking.count({where:{riderId:id}}),getRiderPerformance({riderId:id}),
    db.customerReview.aggregate({where:{riderId:id},_avg:{rating:true}}),
  ]);
  const stamp=(d:Date)=>d.toLocaleString('en-PH',{timeZone:'Asia/Manila'});
  return <div><Link className="muted small" href="/dashboard/riders">← Back to riders</Link><div className="page-heading" style={{marginTop:20}}><div><div className="eyebrow">RIDER PROFILE</div><h1>{rider.name}</h1><p className="muted small">{rider.email} · {rider.phone??'No phone supplied'}</p></div><BanButton userId={id} name={rider.name} isBanned={rider.isBanned}/></div>
  <section className="card profile-header"><div><span className={`badge ${rider.isBanned?'badge-red':rider.riderPresence?.isOnline?'badge-green':'badge-gray'}`}>{rider.isBanned?'Restricted':rider.riderPresence?.isOnline?'Online':'Offline'}</span><p>{VEHICLE_LABEL[rider.riderProfile?.vehicleClass??'']??'Vehicle not set'} · {rider.riderProfile?.vehiclePlate??'No plate supplied'}</p>{rider.banReason&&<p className="error-message">{rider.banReason}</p>}</div><div><p className="muted small">Last location update</p><strong>{rider.riderPresence?.locationAt?stamp(rider.riderPresence?.locationAt):'No location recorded'}</strong><p className="muted small">Profile updated {stamp(rider.riderProfile?.updatedAt ?? rider.updatedAt)}</p></div></section>
  <p><Link className="text-link" href={`/dashboard/audit?q=${encodeURIComponent(id)}`}>View restriction and restoration history →</Link></p><div className="stat-grid" style={{margin:'20px 0'}}>{[['Completed',completed],['Cancelled',cancelled],['Assigned bookings',total],['Overall customer rating',rating._avg.rating == null ? 'Not rated' : rating._avg.rating.toFixed(1)+' / 5']].map(([label,value])=><div className="card" style={{padding:20}} key={label}><p className="muted small">{label}</p><strong style={{fontSize:26}}>{value}</strong></div>)}</div>
  <RiderCoverageEditor riderId={id} initialAreas={rider.riderCoverageAreas} options={riderCoverageOptions}/>
  <div className={bookingStyles.sections}>
    <ProfileBookings id="current-assignments" title="Current assignments" empty="No active assignments." bookings={active} />
    <ProfileBookings id="recent-bookings" title="Recent booking history" empty="No finished bookings yet." bookings={recent} />
  </div>
  <section id="customer-reviews" className={styles.profileReviews} aria-labelledby="customer-reviews-heading">
    <h2 id="customer-reviews-heading">Customer reviews</h2>
    <p className="muted small">Service ratings in the last 30 days</p>
    <div className={styles.reviewScores}>{PERFORMANCE_SERVICES.map(service => {
      const score = serviceScore(performance?.services, service);
      return <div key={service} className={`card ${styles.reviewScore}`} data-service={service}>
        <h3>{PERFORMANCE_SERVICE_LABEL[service]}</h3>
        {score.average === null ? <small>No ratings</small> : <><strong>{score.average.toFixed(1)} / 5</strong><small>{score.ratings} {score.ratings === 1 ? 'rating' : 'ratings'}</small></>}
        {performance?.flagged.includes(service) && <p className={styles.reviewFlag}>Needs review · {score.lowCustomers} customers gave 1–2 stars</p>}
      </div>;
    })}</div>
    <nav className={styles.reviewFilters} aria-label="Filter customer reviews">
      {[undefined, ...PERFORMANCE_SERVICES].map(service => <Link key={service ?? 'all'} className={`btn ${styles.control}`} aria-current={filter === service ? 'true' : undefined} href={`/dashboard/riders/${id}${service ? `?service=${service}` : ''}#customer-reviews`}>{service ? PERFORMANCE_SERVICE_LABEL[service] : 'All reviews'}</Link>)}
    </nav>
    {reviews.length > 0 ? <div className={bookingStyles.reviews}>{reviews.map(r => <article className={`card ${bookingStyles.review}`} key={r.id}>
      <header className={bookingStyles.reviewHeader}>
        <div><strong>{r.customer.name}</strong><span className={bookingStyles.reviewRating}>★ {r.rating}/5</span></div>
        <Link className={`text-link ${bookingStyles.reviewLink}`} href={`/dashboard/bookings/${r.bookingId}`}>{r.booking.refCode} <span aria-hidden="true">→</span></Link>
      </header>
      {r.comment && <p className={bookingStyles.reviewComment}>{r.comment}</p>}
      <div className={bookingStyles.reviewMeta}>
        <span className={bookingStyles.service} data-service={r.booking.type}>{PERFORMANCE_SERVICE_LABEL[r.booking.type]}</span>
        <time dateTime={r.createdAt.toISOString()}>{stamp(r.createdAt)}</time>
      </div>
    </article>)}</div> : <div className="card empty-state">{filter ? `No ${filter === 'RIDE' ? 'passenger ride' : 'delivery'} reviews yet.` : 'No reviews yet.'}</div>}
  </section></div>;
}
