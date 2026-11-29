import { PageSkeleton, TableSkeleton } from "@/components/Skeleton";

export default function Loading() {
  return (
    <PageSkeleton title="Onboarding pipeline">
      <TableSkeleton columns={6} />
    </PageSkeleton>
  );
}
