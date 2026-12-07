import { PageSkeleton, TableSkeleton } from "@/components/Skeleton";

export default function Loading() {
  return (
    <PageSkeleton title="Hawker centres">
      <TableSkeleton columns={6} />
    </PageSkeleton>
  );
}
