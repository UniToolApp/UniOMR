import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter,
  AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, Copy, Lock, MoveHorizontal, MoveVertical, Trash2, Unlock,
} from "lucide-react";
import type { ReactNode } from "react";
import { useI18n, type TKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type AlignMode = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom" | "dist-h" | "dist-v" | "same-w" | "same-h";

/** Align / distribute / size / lock tools for the selected element(s). The
 * page itself is always laid out left-to-right, so the icons are physical. */
export function ArrangeBar({ count, locked, canSize, onAlign, onLock, onCopy, onDelete }: {
  count: number; locked: boolean; canSize: boolean;
  onAlign: (m: AlignMode) => void; onLock: () => void; onCopy: () => void; onDelete: () => void;
}) {
  const { t } = useI18n();
  const multi = count > 1;
  const Btn = ({ k, icon, onClick, disabled, active }: { k: TKey; icon: ReactNode; onClick: () => void; disabled?: boolean; active?: boolean }) => (
    <button type="button" title={t(k)} aria-label={t(k)} disabled={disabled} onClick={onClick}
      className={cn("flex size-8 items-center justify-center rounded-md border border-transparent text-fg/80 transition-colors hover:border-border hover:bg-surface-2 disabled:opacity-30 [&_svg]:size-4",
        active && "border-accent/40 bg-accent-soft text-accent-strong")}>{icon}</button>
  );
  return (
    <div className="space-y-2 border-b border-border px-4 py-3">
      <div className="flex items-center justify-between text-[12px] text-muted">
        <span>{multi ? t("ed.selectedN", { n: count }) : t("ed.alignPage")}</span>
      </div>
      <div dir="ltr" className="flex flex-wrap items-center gap-0.5">
        <Btn k="ed.left" icon={<AlignStartVertical />} onClick={() => onAlign("left")} disabled={locked} />
        <Btn k="ed.hcenter" icon={<AlignCenterVertical />} onClick={() => onAlign("hcenter")} disabled={locked} />
        <Btn k="ed.right" icon={<AlignEndVertical />} onClick={() => onAlign("right")} disabled={locked} />
        <span className="mx-1 h-5 w-px bg-border" />
        <Btn k="ed.top" icon={<AlignStartHorizontal />} onClick={() => onAlign("top")} disabled={locked} />
        <Btn k="ed.vcenter" icon={<AlignCenterHorizontal />} onClick={() => onAlign("vcenter")} disabled={locked} />
        <Btn k="ed.bottom" icon={<AlignEndHorizontal />} onClick={() => onAlign("bottom")} disabled={locked} />
        <span className="mx-1 h-5 w-px bg-border" />
        <Btn k="ed.distH" icon={<AlignHorizontalDistributeCenter />} onClick={() => onAlign("dist-h")} disabled={count < 3 || locked} />
        <Btn k="ed.distV" icon={<AlignVerticalDistributeCenter />} onClick={() => onAlign("dist-v")} disabled={count < 3 || locked} />
        <Btn k="ed.sameW" icon={<MoveHorizontal />} onClick={() => onAlign("same-w")} disabled={!canSize || locked} />
        <Btn k="ed.sameH" icon={<MoveVertical />} onClick={() => onAlign("same-h")} disabled={!canSize || locked} />
        <span className="mx-1 h-5 w-px bg-border" />
        <Btn k={locked ? "ed.unlock" : "ed.lock"} icon={locked ? <Unlock /> : <Lock />} onClick={onLock} active={locked} />
        <Btn k="ed.duplicate" icon={<Copy />} onClick={onCopy} />
        <Btn k="ed.delete" icon={<Trash2 />} onClick={onDelete} />
      </div>
    </div>
  );
}
