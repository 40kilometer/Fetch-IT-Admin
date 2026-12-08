import { Prisma, type BookingType, type VehicleClass } from "@prisma/client";
import { db } from "./db";

export const PERFORMANCE_SERVICES = ["DELIVERY", "RIDE"] as const;
export const PERFORMANCE_SERVICE_LABEL = { DELIVERY: "Delivery", RIDE: "Passenger rides" } as const;
export const FLAG_CUSTOMERS = 3;
export const STRONG_MIN_RATINGS = 5;
export const STRONG_AVERAGE = 4.5;
const WINDOW_DAYS = 30;

export type ServicePerformance = { average: number | null; ratings: number; lowCustomers: number };
const emptyScore: ServicePerformance = { average: null, ratings: 0, lowCustomers: 0 };
type PerformanceService = Record<BookingType, ServicePerformance>;

export function assessRider(services: PerformanceService) {
  const flagged = PERFORMANCE_SERVICES.filter(service => services[service].lowCustomers >= FLAG_CUSTOMERS);
  const established = PERFORMANCE_SERVICES.filter(service => services[service].ratings >= STRONG_MIN_RATINGS);
  const strong = flagged.length === 0 && established.length > 0 &&
    established.every(service => (services[service].average ?? 0) >= STRONG_AVERAGE);
  return { flagged, strong };
}

export function performanceWindow(now = new Date()) {
  return { since: new Date(now.getTime() - WINDOW_DAYS * 86_400_000), now };
}

type PerformanceRow = {
  id: string;
  name: string;
  vehicle: VehicleClass | null;
  completed: number;
  deliveryAverage: number | null;
  deliveryRatings: number;
  deliveryLowCustomers: number;
  rideAverage: number | null;
  rideRatings: number;
  rideLowCustomers: number;
};

export async function getRiderPerformance({ name = "", riderId }: { name?: string; riderId?: string } = {}) {
  const { since, now } = performanceWindow();
  const rows = await db.$queryRaw<PerformanceRow[]>`
    WITH riders AS (
      SELECT u.id, u.name, p."vehicleClass" AS vehicle
      FROM "User" u LEFT JOIN "RiderProfile" p ON p."userId" = u.id
      WHERE u.role = 'RIDER'
      ${riderId ? Prisma.sql`AND u.id = ${riderId}` : Prisma.empty}
      ${name ? Prisma.sql`AND strpos(lower(u.name), lower(${name})) > 0` : Prisma.empty}
    ), scores AS (
      SELECT cr."riderId", b.type, AVG(cr.rating)::float8 AS average,
        COUNT(*)::int AS ratings,
        (COUNT(DISTINCT cr."customerId") FILTER (WHERE cr.rating <= 2))::int AS "lowCustomers"
      FROM "CustomerReview" cr JOIN "Booking" b ON b.id = cr."bookingId"
      JOIN riders ON riders.id = cr."riderId"
      WHERE cr."createdAt" >= ${since} AND cr."createdAt" <= ${now}
      GROUP BY cr."riderId", b.type
    ), completed AS (
      SELECT b."riderId", COUNT(*)::int AS total FROM "Booking" b JOIN riders ON riders.id = b."riderId"
      WHERE b.status = 'DELIVERED' AND b."deliveredAt" >= ${since} AND b."deliveredAt" <= ${now}
      GROUP BY b."riderId"
    )
    SELECT riders.id, riders.name, riders.vehicle, COALESCE(completed.total, 0) AS completed,
      delivery.average AS "deliveryAverage", COALESCE(delivery.ratings, 0) AS "deliveryRatings",
      COALESCE(delivery."lowCustomers", 0) AS "deliveryLowCustomers",
      ride.average AS "rideAverage", COALESCE(ride.ratings, 0) AS "rideRatings",
      COALESCE(ride."lowCustomers", 0) AS "rideLowCustomers"
    FROM riders
    LEFT JOIN scores delivery ON delivery."riderId" = riders.id AND delivery.type = 'DELIVERY'
    LEFT JOIN scores ride ON ride."riderId" = riders.id AND ride.type = 'RIDE'
    LEFT JOIN completed ON completed."riderId" = riders.id
    ORDER BY lower(riders.name), riders.id`;

  return rows.map(row => {
    const services = {
      DELIVERY: { average: row.deliveryAverage, ratings: row.deliveryRatings, lowCustomers: row.deliveryLowCustomers },
      RIDE: { average: row.rideAverage, ratings: row.rideRatings, lowCustomers: row.rideLowCustomers },
    };
    return { id: row.id, name: row.name, vehicle: row.vehicle, completed: row.completed, services, ...assessRider(services) };
  });
}

export function serviceScore(services: PerformanceService | undefined, service: BookingType) {
  return services?.[service] ?? emptyScore;
}
