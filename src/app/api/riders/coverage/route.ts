import { db } from "@/lib/db";
import { parseRiderCoverage } from "@/lib/rider-coverage";
import { StaffError, staffRoute, text } from "@/lib/staff-http";

export const PATCH = staffRoute("operations", async (request, admin) => {
  const body = await request.json().catch(() => null);
  const riderId = text(body?.riderId, 100);
  const reason = text(body?.reason, 500);
  const coverageAreas = parseRiderCoverage(body?.coverageAreas);
  const previousAreas = parseRiderCoverage(body?.previousAreas);
  if (!coverageAreas || !previousAreas) throw new StaffError("Choose at least one valid service area.");

  await db.$transaction(async tx => {
    const rider = await tx.user.findFirst({
      where: { id: riderId, role: "RIDER" },
      select: { riderCoverageAreas: true },
    });
    if (!rider) throw new StaffError("Rider account unavailable.", 404);
    const from = rider.riderCoverageAreas;
    if (from.length !== previousAreas.length || from.some((area, index) => area !== previousAreas[index])) {
      throw new StaffError("Coverage changed. Refresh the profile and try again.", 409);
    }
    if (from.length === coverageAreas.length && from.every(area => coverageAreas.includes(area))) return;
    const updated = await tx.user.updateMany({
      where: { id: riderId, role: "RIDER", riderCoverageAreas: { equals: from } },
      data: { riderCoverageAreas: coverageAreas },
    });
    if (!updated.count) throw new StaffError("Coverage changed. Refresh the profile and try again.", 409);
    await tx.adminAudit.create({
      data: { actorId: admin.id, actorName: admin.name, action: "RIDER_COVERAGE_UPDATED", entityType: "USER", entityId: riderId,
        details: { previousAreas: from, coverageAreas, reason } },
    });
  });
  return Response.json({ coverageAreas });
});
