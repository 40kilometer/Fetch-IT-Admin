import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { ActionForm } from "@/components/action-form";
import { requireStaffPage } from "@/lib/staff-access";
import { db } from "@/lib/db";
import { hasPermission } from "@/lib/staff-policy";
import { refreshOperationalSignals } from "@/lib/staff-notifications";
import { STAFF_TEAMS } from "@/lib/staff-teams";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: {
  searchParams: Promise<{ announcement?: string | string[] }>;
}) {
  const staff = await requireStaffPage();
  const { announcement } = await searchParams;
  const selected = typeof announcement === "string" ? announcement.slice(0, 100) : "";
  const visibleAdvisories: Prisma.StaffResourceWhereInput = {
    kind: "ANNOUNCEMENT",
    ...(!hasPermission(staff.role, "operations") ? {
      OR: [{ audienceRoles: { isEmpty: true } }, { audienceRoles: { has: staff.role } }],
    } : {}),
  };

  await refreshOperationalSignals(db);
  const [incidents, recent, linked] = await Promise.all([
    db.platformIncident.findMany({
      where: { OR: [{ active: true }, { resolvedAt: { gt: new Date(Date.now() - 7 * 86400000) } }] },
      orderBy: [{ active: "desc" }, { updatedAt: "desc" }], take: 100,
    }),
    db.staffResource.findMany({ where: visibleAdvisories, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 20 }),
    selected ? db.staffResource.findFirst({ where: { ...visibleAdvisories, id: selected } }) : null,
  ]);
  const advisories = linked ? [linked, ...recent.filter(item => item.id !== linked.id)] : recent;

  return <div>
    <div className="page-heading">
      <div><h1>Operational advisories</h1><p className="muted">Service incidents and staff announcements.</p></div>
      <Link className="btn" href="/dashboard/incidents/archive">Guides &amp; templates archive</Link>
    </div>
    <section className="section-block" aria-labelledby="shared-advisories-title">
      <h2 id="shared-advisories-title">Team advisories</h2>
      {hasPermission(staff.role, "resources.edit") && <details className="action-disclosure section-block">
        <summary className="btn">Write an announcement</summary>

        <ActionForm url="/api/incidents/announcements" label="Publish announcement" confirm
          fields={[
            { name: "team", label: "Audience", options: [
              { value: "", label: "All staff teams" },
              ...STAFF_TEAMS.map(team => ({ value: team.slug, label: team.label })),
            ] },
            { name: "title", label: "Title", required: true },
            { name: "body", label: "Announcement", type: "textarea", required: true },
          ]} />
      </details>}
      {selected && !linked && <p className="muted">This announcement is unavailable.</p>}
      {!advisories.length && <p className="card empty-state">No announcements have been published.</p>}
      {advisories.map(item => <article className="card conversation section-block" key={item.id} id={`announcement-${item.id}`}>
        <h3>{item.title}</h3>
        <p className="preserve-lines">{item.body}</p>
        <time className="muted small" dateTime={item.updatedAt.toISOString()}>Updated {item.updatedAt.toLocaleString("en-PH", { timeZone: "Asia/Manila" })} · Philippine time</time>
      </article>)}
    </section>
    <section className="section-block" aria-labelledby="platform-incidents-title">
      <div className="section-heading">
        <h2 id="platform-incidents-title">Platform incidents</h2>

      </div>
      {!incidents.length && <p className="card empty-state">No active or recently recovered incidents have been reported.</p>}
      {incidents.map(incident => <article className="card conversation section-block" key={incident.id}>
        <h3>{incident.title}</h3>
        <span className={`badge ${incident.active ? "badge-amber" : "badge-green"}`}>{incident.active ? incident.severity : "Recovered"}</span>
        <p>{incident.scope}</p>
        <p>{incident.detail}</p>
        <p className="muted small">Updated {incident.updatedAt.toLocaleString("en-PH", { timeZone: "Asia/Manila" })} · Philippine time</p>

      </article>)}
    </section>
  </div>;
}
