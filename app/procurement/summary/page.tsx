import { ProcurementSummaryTable } from "@/components/procurement-summary-table";
import { LiveAutoRefresh } from "@/components/live-auto-refresh";
import { ProcurementSummaryHeader } from "@/components/procurement/procurement-back-link";
import { ProcurementPageLayout } from "@/components/procurement/procurement-page-layout";
import { getCurrentUserLiveVersion } from "@/lib/live-version-current";
import { getSummaryPage, parseSummaryFilter } from "@/lib/procurement-summary-query";

export default async function ProcurementSummaryPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filter = parseSummaryFilter(await searchParams);
  const [liveVersion, result] = await Promise.all([
    getCurrentUserLiveVersion("procurement-dashboard"), getSummaryPage(filter),
  ]);
  return <>
    <LiveAutoRefresh scope="procurement-dashboard" initialVersion={liveVersion} intervalMs={10000} />
    <ProcurementSummaryHeader />
    <ProcurementPageLayout>
      <ProcurementSummaryTable {...result} team={filter.team} techGroup={filter.techGroup} />
    </ProcurementPageLayout>
  </>;
}
