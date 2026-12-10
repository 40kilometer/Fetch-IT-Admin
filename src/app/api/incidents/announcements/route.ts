import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { staffRoute, StaffError, text } from "@/lib/staff-http";
import { teamBySlug } from "@/lib/staff-teams";

export const POST = staffRoute("resources.edit", async (request, staff) => {
  const input = await request.json();
  const team = typeof input?.team === "string" ? teamBySlug(input.team) : undefined;
  if (input?.team && !team) throw new StaffError("Choose an announcement audience.", 400);
  if (input?.kind && input.kind !== "ANNOUNCEMENT") throw new StaffError("Only announcements can be published here.", 400);
  const title = text(input?.title, 160);
  const body = text(input?.body, 4000);

  await db.$transaction(async tx => {
    const resource = await tx.staffResource.create({
      data: { kind: "ANNOUNCEMENT", title, body, updatedById: staff.id, audienceRoles: team ? [...team.roles] : [] },
    });
    await tx.adminAudit.create({
      data: {
        actorId: staff.id, actorName: staff.name, action: "RESOURCE_PUBLISHED", entityType: "RESOURCE",
        entityId: resource.id, details: { kind: resource.kind, title, ...(team ? { team: team.slug } : {}) },
      },
    });
  });

  return NextResponse.json({ message: "Announcement published." }, { status: 201 });
});
