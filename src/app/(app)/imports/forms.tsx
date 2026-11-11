"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ActionForm, SelectField, SubmitButton, TextField } from "@/components/form";
import { NativeSelect } from "@/components/ui/input";
import { chooseSheetAction, dryRunAction, uploadImportAction } from "./actions";

export function UploadForm({ kinds }: { kinds: Array<{ value: string; label: string }> }) {
  return (
    <ActionForm action={uploadImportAction}>
      <SelectField name="kind" label="The file contains" options={kinds} defaultValue={kinds[0]?.value} />
      <TextField name="file" label="Excel (.xlsx) or CSV file, up to 10 MB" type="file" accept=".xlsx,.csv" className="h-auto py-2" required />
      <SubmitButton pendingText="Uploading…">Upload and map columns</SubmitButton>
    </ActionForm>
  );
}

/** Shown when the workbook has more than one sheet with data. */
export function SheetForm({ id, sheets, current }: { id: number; sheets: string[]; current: string | null }) {
  return (
    <ActionForm action={chooseSheetAction} className="flex flex-wrap items-end gap-2 space-y-0">
      <input type="hidden" name="id" value={id} />
      <SelectField
        name="sheet"
        label="Sheet to import"
        options={sheets.map((s) => ({ value: s, label: s }))}
        defaultValue={current}
        wrapperClassName="min-w-48 flex-1"
      />
      <SubmitButton variant="secondary" pendingText="Reading…">
        Read this sheet
      </SubmitButton>
    </ActionForm>
  );
}

export function MappingForm({
  id,
  fields,
  headers,
  mapping,
  samples,
}: {
  id: number;
  fields: Array<{ key: string; label: string; group: string; required?: boolean }>;
  headers: string[];
  mapping: Record<string, string>;
  samples: Record<string, string[]>;
}) {
  const groups = [...new Set(fields.map((f) => f.group))];
  return (
    <ActionForm action={dryRunAction}>
      <input type="hidden" name="id" value={id} />
      {groups.map((g) => (
        <fieldset key={g} className="space-y-2">
          <legend className="mb-1 text-sm font-semibold">{g}</legend>
          {fields
            .filter((f) => f.group === g)
            .map((f) => (
              <div key={f.key} className="grid items-center gap-1 rounded-lg bg-muted/50 p-2 md:grid-cols-[1fr_1.2fr_1.5fr] md:gap-3">
                <label htmlFor={`map-${f.key}`} className="text-sm font-medium">
                  {f.label}
                  {f.required && <span className="text-destructive"> *</span>}
                </label>
                <NativeSelect id={`map-${f.key}`} name={`map.${f.key}`} defaultValue={mapping[f.key] ?? ""} className="h-10">
                  <option value="">Not in this file</option>
                  {headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </NativeSelect>
                <p className="truncate text-xs text-muted-foreground">{mapping[f.key] ? (samples[mapping[f.key]!] ?? []).join(" · ") : ""}</p>
              </div>
            ))}
        </fieldset>
      ))}
      <SubmitButton pendingText="Checking every row…">Run dry run</SubmitButton>
    </ActionForm>
  );
}

/** Refreshes the page every few seconds while an import is running. */
export function AutoRefresh({ seconds = 3 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  return null;
}
