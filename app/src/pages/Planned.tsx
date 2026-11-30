import { Construction } from "lucide-react";
import type { NavItem } from "@/components/shell/Sidebar";
import { Card, PageHeader } from "@/components/ui/misc";
import { useI18n, type TKey } from "@/lib/i18n";

export function PlannedPage({ item }: { item: NavItem }) {
  const { t } = useI18n();
  const desc = `planned.${item.key}` as TKey;
  return (
    <>
      <PageHeader title={t(item.label)} />
      <Card className="flex gap-4 p-6">
        <Construction className="mt-0.5 size-6 shrink-0 text-warning" />
        <div className="space-y-2 text-[14px]">
          <div className="font-semibold">{t("planned.title")}</div>
          <p className="text-muted">{t("planned.body", { n: item.phase ?? "" })}</p>
          <p>{t(desc)}</p>
          <p className="text-[13px] text-muted">{t("planned.engineReady")}</p>
        </div>
      </Card>
    </>
  );
}
