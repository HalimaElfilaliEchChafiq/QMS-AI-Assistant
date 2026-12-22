import { Skeleton } from '@kit/ui/skeleton';

/** Page skeleton while a work screen loads: header, a metric strip and two panels. */
export default function HomeLoading() {
  return (
    <div
      className="flex flex-col gap-4 py-5 lg:px-4"
      role="status"
      aria-busy="true"
      aria-label="Loading"
    >
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-4 w-64" />
      <Skeleton className="mt-2 h-20 w-full" />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Skeleton className="h-96 xl:col-span-8" />
        <Skeleton className="h-96 xl:col-span-4" />
      </div>
    </div>
  );
}
