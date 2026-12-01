import { AlertTriangle } from "lucide-react";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { Button } from "./button";
import { Dialog } from "./dialog";

type Ask = { title?: string; message: ReactNode; ok?: string; cancel?: string; danger?: boolean };
const Ctx = createContext<((a: Ask) => Promise<boolean>) | null>(null);

/** App-drawn replacement for window.confirm(): ``if (!(await confirm({...}))) return;`` */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [ask, setAsk] = useState<Ask | null>(null);
  const resolver = useRef<(v: boolean) => void>(undefined);
  const confirm = useCallback((a: Ask) => new Promise<boolean>((res) => { resolver.current = res; setAsk(a); }), []);
  const done = (v: boolean) => { resolver.current?.(v); resolver.current = undefined; setAsk(null); };
  return (
    <Ctx.Provider value={confirm}>
      {children}
      <Dialog open={!!ask} onClose={() => done(false)} title={ask?.title ?? t("cf.title")} className="w-[min(92vw,440px)]"
        footer={<>
          <Button variant="ghost" onClick={() => done(false)}>{ask?.cancel ?? t("common.cancel")}</Button>
          <Button variant={ask?.danger ? "danger" : "primary"} className={ask?.danger ? "border-danger bg-danger text-white hover:bg-danger/90" : ""} autoFocus onClick={() => done(true)}>{ask?.ok ?? t("cf.ok")}</Button>
        </>}>
        <div className="flex gap-3 text-[13.5px] leading-relaxed">
          {ask?.danger && <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-danger-soft text-danger"><AlertTriangle className="size-4.5" /></span>}
          <div className="pt-1.5">{ask?.message}</div>
        </div>
      </Dialog>
    </Ctx.Provider>
  );
}

export function useConfirm() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useConfirm outside ConfirmProvider");
  return c;
}
