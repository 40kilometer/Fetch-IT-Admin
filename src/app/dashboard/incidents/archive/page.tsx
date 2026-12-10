import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireStaffPage } from "@/lib/staff-access";
import { hasPermission } from "@/lib/staff-policy";

const archiveKinds = [
  { value: "KNOWLEDGE", label: "Guide" },
  { value: "TEMPLATE", label: "Reply template" },
  { value: "SAFETY_GUIDE", label: "Safety guide" },
];

export default async function Page({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await requireStaffPage();
  const { q, kind, page: requested } = await searchParams;
  const search = typeof q === "string" ? q.trim().slice(0, 100) : "";
  const operations = hasPermission(staff.role, "operations");
  const kinds = operations ? archiveKinds : archiveKinds.filter(item =>
    staff.role === "SAFETY" ? item.value === "SAFETY_GUIDE" : staff.role === "SUPPORT" && item.value !== "SAFETY_GUIDE");
  const selected = kinds.find(item => item.value === kind)?.value ?? "";
  const where: Prisma.StaffResourceWhereInput = {
    kind: { in: selected ? [selected] : kinds.map(item => item.value) },
    AND: [
      ...(!operations ? [{ OR: [{ audienceRoles: { isEmpty: true } }, { audienceRoles: { has: staff.role } }] }] : []),
      ...(search ? [{ OR: [
        { title: { contains: search, mode: "insensitive" as const } },
        { body: { contains: search, mode: "insensitive" as const } },
      ] }] : []),
    ],
  };
  const pageSize = 20;
  const total = await db.staffResource.count({ where });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const pageNumber = typeof requested === "string" ? Number(requested) : 1;
  const page = Math.min(pages, Number.isSafeInteger(pageNumber) && pageNumber > 0 ? pageNumber : 1);
  const records = await db.staffResource.findMany({
    where, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: pageSize, skip: (page - 1) * pageSize,
  });
  const href = (next: number) => "/dashboard/incidents/archive?" + new URLSearchParams({ q: search, kind: selected, page: String(next) });

  return <div>
    <Link className="back-link" href="/dashboard/incidents">← Operational advisories</Link>
    <div className="page-heading"><div><h1>Guides &amp; templates archive</h1><p className="muted">Previously published staff material is available to read here.</p></div></div>
    <form key={search + ":" + selected} className="card filters directory-filters" aria-label="Search the archive">
      <label>Search archived items<input className="input" type="search" name="q" defaultValue={search} maxLength={100} /></label>
      <label>Type<select className="input" name="kind" defaultValue={selected}>
        <option value="">All available types</option>
        {kinds.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select></label>
      <div className="filter-actions"><button className="btn">Search</button>{(search || selected) && <Link className="btn" href="/dashboard/incidents/archive">Clear filters</Link>}</div>
    </form>
    {records.map(record => <article className="card conversation section-block" key={record.id}>
      <p className="muted small">{kinds.find(item => item.value === record.kind)?.label}</p>
      <h2>{record.title}</h2>
      <p className="preserve-lines">{record.body}</p>
      <time className="muted small" dateTime={record.updatedAt.toISOString()}>Updated {record.updatedAt.toLocaleString("en-PH", { timeZone: "Asia/Manila" })} · Philippine time</time>
    </article>)}
    {records.length === 0 && <p className="card empty-state">No archived guides or templates match these filters.</p>}
    {pages > 1 && <nav className="pagination" aria-label="Archive pages">
      <span>{total} archived items · Page {page} of {pages}</span>
      {page > 1 && <Link className="btn" href={href(page - 1)}>Previous</Link>}
      {page < pages && <Link className="btn" href={href(page + 1)}>Next</Link>}
    </nav>}
  </div>;
}
