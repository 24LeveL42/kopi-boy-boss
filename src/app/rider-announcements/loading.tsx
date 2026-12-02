import { PageSkeleton, TableSkeleton } from "@/components/Skeleton";

export default function Loading() {
  return (
    <PageSkeleton title="Rider Announcements">
      <TableSkeleton columns={5} />
    </PageSkeleton>
  );
}
