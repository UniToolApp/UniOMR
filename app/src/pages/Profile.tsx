import { ImageUp, Save, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ErrorPanel } from "@/components/shell/EngineError";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Card, CardHeader, Field, PageHeader, Spinner } from "@/components/ui/misc";
import { PageSkeleton } from "@/components/ui/motion";
import { useToast } from "@/components/ui/toast";
import { api, call, EngineError } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";
import type { Design, Profile } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";

const FIELDS: { key: keyof Profile; multiline?: boolean; dir?: "auto" }[] = [
  { key: "university_name" },
  { key: "university_name_alt" },
  { key: "college_name" },
  { key: "department_name" },
  { key: "faculty_info", multiline: true },
  { key: "exam_header" },
  { key: "contact_info", multiline: true },
];

/** Rasterise an SVG file to PNG in the browser so the engine needs no SVG parser. */
async function svgToPngBase64(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error("Invalid SVG"));
      img.src = url;
    });
    const w = img.naturalWidth || 512;
    const h = img.naturalHeight || 512;
    const scale = 1200 / Math.max(w, h);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png").split(",")[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1]);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

export function ProfilePage() {
  const { t } = useI18n();
  const toast = useToast();
  const { data, error, loading, reload, setData } = useAsync(() => api.profile.get(), []);
  const [form, setForm] = useState<Partial<Profile>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<string>();
  const [previewTick, setPreviewTick] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const loaded = useRef(false);
  useEffect(() => {
    if (data && !loaded.current) {
      loaded.current = true;
      setForm(data);
    }
  }, [data]);
  const setLogoState = (p: Profile) => setData((d) => (d ? { ...d, has_logo: p.has_logo, logo_data_url: p.logo_data_url } : p));

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const d = await call<Design>("designer.default_design", { question_count: 10, options: 4 });
        d.header.exam_title = d.header.exam_title || "—";
        const p = await api.designer.preview(d, 100);
        if (alive) setPreview(p.png_base64);
      } catch {
        /* preview is optional */
      }
    })();
    return () => {
      alive = false;
    };
  }, [previewTick]);

  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  if (loading || !data) return <PageSkeleton stats={0} rows={7} />;

  const dirty = FIELDS.some((f) => (form[f.key] ?? "") !== (data[f.key] ?? ""));

  async function save() {
    setSaving(true);
    setErrors({});
    try {
      const p = await api.profile.save(form);
      setData(p);
      setForm(p);
      toast("success", t("profile.savedOk"));
      setPreviewTick((x) => x + 1);
    } catch (e) {
      if (e instanceof EngineError && e.code === "validation") setErrors((e.data as Record<string, string>) ?? {});
      toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function onLogo(file: File) {
    try {
      const b64 = file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg") ? await svgToPngBase64(file) : await fileToBase64(file);
      const p = await api.profile.setLogo(b64, file.name);
      setLogoState(p);
      setPreviewTick((x) => x + 1);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <>
      <PageHeader
        title={t("profile.title")}
        subtitle={t("profile.subtitle")}
        actions={<Button variant="primary" onClick={save} disabled={saving || !dirty}>{saving ? <Spinner /> : <Save />}{t("common.save")}</Button>}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card>
          <CardHeader title={t("profile.identity")} />
          <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            {FIELDS.map((f) => {
              const id = `pf-${f.key}`;
              const props = {
                id,
                dir: "auto" as const,
                value: String(form[f.key] ?? ""),
                "aria-invalid": !!errors[f.key],
                onChange: (e: { target: { value: string } }) => setForm((s) => ({ ...s, [f.key]: e.target.value })),
              };
              return (
                <Field key={f.key} label={<>{t(`profile.${f.key}` as TKey)}{f.key === "university_name" && <span className="text-danger"> *</span>}</>} htmlFor={id} error={errors[f.key]} className={f.multiline || f.key === "exam_header" ? "sm:col-span-2" : ""}>
                  {f.multiline ? <Textarea rows={2} {...props} /> : <Input {...props} />}
                </Field>
              );
            })}
          </form>
        </Card>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title={t("profile.logo")} description={t("profile.logoHint")} />
            <div className="flex flex-col items-center gap-4 p-5">
              <div className="flex h-36 w-full items-center justify-center rounded-lg border border-dashed border-border-strong bg-[repeating-conic-gradient(var(--surface-2)_0_25%,var(--surface)_0_50%)] bg-[length:16px_16px]">
                {data.logo_data_url ? <img src={data.logo_data_url} alt="" className="max-h-32 max-w-[90%] object-contain" /> : <ImageUp className="size-8 text-muted" />}
              </div>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/svg+xml,.svg" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onLogo(f); e.target.value = ""; }} />
              <div className="flex gap-2">
                <Button onClick={() => fileRef.current?.click()}><ImageUp />{t("profile.upload")}</Button>
                {data.has_logo && (
                  <Button variant="danger" onClick={async () => { const p = await api.profile.clearLogo(); setLogoState(p); setPreviewTick((x) => x + 1); }}>
                    <Trash2 />{t("profile.removeLogo")}
                  </Button>
                )}
              </div>
            </div>
          </Card>
          <Card className="overflow-hidden">
            <CardHeader title={t("profile.preview")} />
            <div className="bg-canvas p-3">
              {preview ? (
                <div className="overflow-hidden rounded-sm bg-white shadow" style={{ aspectRatio: "210 / 52" }}>
                  <img src={`data:image/png;base64,${preview}`} alt="" className="w-full" />
                </div>
              ) : (
                <div className="flex h-24 items-center justify-center text-muted"><Spinner /></div>
              )}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
