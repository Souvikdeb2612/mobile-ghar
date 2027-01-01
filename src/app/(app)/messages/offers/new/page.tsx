import Link from "next/link";
import { getPool } from "@/server/db";
import { PageHeader, ProgressSteps } from "@/components/page";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { formatPlainDate } from "@/lib/dates";
import { formatBasisPoints, formatMillipaise, formatPaise } from "@/lib/money";
import { maskMobile } from "@/lib/phone";
import { LANGUAGE_CODES, LANGUAGES } from "@/lib/schemas";
import { renderTemplate } from "@/lib/templates";
import { getDb } from "@/server/db";
import { listEntries } from "@/server/services/reference";
import { offerTemplateGroups } from "@/server/services/templates";
import { requirePermission } from "@/server/session";
import { audienceRecipients, audienceSummary, offerParams, pickVersion, reviewOffer } from "@/server/whatsapp/offers";
import { filtersFromParams, toSearchParams } from "../../offer-params";
import { SendOfferForm } from "./send-form";

export const metadata = { title: "New offer" };
const OFFER_STEPS = ["Choose customers", "Choose template", "Review and send"];

function Checkboxes({ name, options, selected }: { name: string; options: Array<{ value: string; label: string }>; selected: string[] }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
      {options.map((o) => (
        <label key={o.value} className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-accent/40">
          <input type="checkbox" name={name} value={o.value} defaultChecked={selected.includes(o.value)} className="size-4 accent-[var(--primary)]" />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export default async function NewOfferPage({ searchParams }: PageProps<"/messages/offers/new">) {
  await requirePermission("sendOffers");
  const p = toSearchParams(await searchParams);
  const db = getDb();
  const [brands, lenders, groups] = await Promise.all([listEntries(db, "brand"), listEntries(db, "lender"), offerTemplateGroups(db)]);
  const filters = filtersFromParams(p);
  const counted = p.has("count");
  const templateName = p.get("template") ?? "";
  const group = groups.find((g) => g.name === templateName);
  const text: Record<string, string> = {};
  for (const [k, v] of p.entries()) if (/^t\d+$/.test(k)) text[k.slice(1)] = v;
  const media = p.get("media") ?? "";
  const selectedLangs = p.has("count") ? p.getAll("lang") : [...LANGUAGE_CODES];

  const summary = counted ? await audienceSummary(db, filters, group?.languages ?? null) : null;
  let review: Awaited<ReturnType<typeof reviewOffer>> | null = null;
  let reviewError: string | null = null;
  if (counted && group) {
    try {
      review = await reviewOffer(db, { name: "preview", templateName, filters, text, headerMediaUrl: media || undefined });
    } catch (err) {
      reviewError = err instanceof Error ? err.message : "Couldn't prepare the preview.";
    }
  }
  const evidence = counted && filters.purchasedFrom && filters.purchasedTo ? (await getPool().query(`
    SELECT count(*) AS buyers,
      count(*) FILTER (WHERE offers_opt_in AND offers_opt_in_at IS NOT NULL AND nullif(trim(offers_opt_in_source),'') IS NOT NULL) AS documented,
      count(*) FILTER (WHERE EXISTS (SELECT FROM audit_log a WHERE a.customer_id=c.id AND a.after->>'offersOptIn'='true')) AS historical,
      count(*) FILTER (WHERE opted_out_at IS NOT NULL OR offers_withdrawn_at IS NOT NULL OR EXISTS
        (SELECT FROM inbound_events i WHERE i.is_opt_out AND (i.customer_id=c.id OR i.from_mobile=c.mobile))) AS blocked
    FROM customers c WHERE archived_at IS NULL AND EXISTS
      (SELECT FROM purchases s WHERE s.customer_id=c.id AND s.archived_at IS NULL AND s.purchase_date BETWEEN $1::date AND $2::date)
    `,[filters.purchasedFrom,filters.purchasedTo])).rows[0] : null;
  const samples = review ? await audienceRecipients(db, filters, 3) : [];
  const base = review?.base;
  const mediaProblem = review?.needsMedia && !/^https:\/\/\S+$/.test(media) ? "Add a public https:// link to the image or video for the header." : null;
  const ready =
    review && review.summary.recipients > 0 && review.cap.allowed && review.missingText.length === 0 && review.versionProblems.length === 0 && !mediaProblem;
  const hidden: Array<[string, string]> = [...p.entries()].filter(([k]) => k !== "offerName" && k !== "confirm");
  const days = review && review.dailyLimit > 0 ? Math.ceil(review.summary.recipients / review.dailyLimit) : 0;

  return (
    <div className="space-y-5">
      {evidence && <aside className="rounded-lg border p-3">Billing permission audit · All brands, selected dates only · Buyers {evidence.buyers} · Recorded opt-ins {evidence.documented} · Historical opt-ins {evidence.historical} · STOP / withdrawn {evidence.blocked}. History alone does not permit messaging.</aside>}
      <PageHeader
        title="New offer"
        back={{ href: "/messages/offers", label: "Offers" }}
        description="Offers go only to customers who agreed to receive them and haven't opted out. Each one is a paid marketing message."
      />
      <ProgressSteps label="Offer steps" steps={OFFER_STEPS} current={review ? 2 : summary ? 1 : 0} />
      {groups.length === 0 && (
        <Alert tone="warning" title="No offer templates registered">
          Offers must use a template approved in WhatsApp Manager. Register it in <Link href="/settings/templates" className="underline">Settings → Templates</Link> first.
        </Alert>
      )}

      <form action="#offer-audience" className="space-y-5">
        <input type="hidden" name="count" value="1" />
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Choose customers</CardTitle>
              <CardDescription>Leave a filter empty to include everyone.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <p className="text-sm font-medium">Brand bought</p>
              <Checkboxes name="brand" options={brands.map((b) => ({ value: String(b.id), label: b.name }))} selected={p.getAll("brand")} />
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="o-model">Model contains</Label>
                <Input id="o-model" name="model" defaultValue={p.get("model") ?? ""} placeholder="e.g. Galaxy A" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="o-payment">Cash or finance</Label>
                <NativeSelect id="o-payment" name="payment" defaultValue={p.get("payment") ?? ""}>
                  <option value="">Either</option>
                  <option value="cash">Cash</option>
                  <option value="finance">Finance</option>
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="o-emi">Active EMI</Label>
                <NativeSelect id="o-emi" name="emi" defaultValue={p.get("emi") ?? ""}>
                  <option value="">Doesn&apos;t matter</option>
                  <option value="yes">Yes, paying an EMI now</option>
                  <option value="no">No active EMI</option>
                </NativeSelect>
              </div>
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium">Finance company</p>
              <Checkboxes name="lender" options={lenders.map((l) => ({ value: String(l.id), label: l.name }))} selected={p.getAll("lender")} />
            </div>
            <div className="grid gap-4 md:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="o-min">Bought at least … months ago</Label>
                <Input id="o-min" name="minMonths" type="number" min={0} inputMode="numeric" defaultValue={p.get("minMonths") ?? ""} placeholder="18" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="o-max">and at most … months ago</Label>
                <Input id="o-max" name="maxMonths" type="number" min={1} inputMode="numeric" defaultValue={p.get("maxMonths") ?? ""} placeholder="30" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="o-from">Or bought from</Label>
                <Input id="o-from" name="from" type="date" defaultValue={p.get("from") ?? ""} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="o-to">to</Label>
                <Input id="o-to" name="to" type="date" defaultValue={p.get("to") ?? ""} />
              </div>
            </div>
            {(filters.purchasedFrom || filters.purchasedTo) && (
              <p className="text-xs text-muted-foreground">
                Purchases {filters.purchasedFrom ? `from ${formatPlainDate(filters.purchasedFrom)}` : ""} {filters.purchasedTo ? `to ${formatPlainDate(filters.purchasedTo)}` : ""}
              </p>
            )}
            <div className="space-y-2">
              <p className="text-sm font-medium">Message language</p>
              <Checkboxes name="lang" options={LANGUAGE_CODES.map((l) => ({ value: l, label: LANGUAGES[l] }))} selected={selectedLangs} />
            </div>
            <Button type="submit" formNoValidate variant={summary ? "outline" : "default"}>
              {summary ? "Count again" : "Count customers"}
            </Button>
          </CardContent>
        </Card>

        {summary && (
          <Card id="offer-audience" tabIndex={-1}>
            <CardHeader>
              <div>
                <CardTitle>Audience and template</CardTitle>
                <CardDescription>{summary.matched.toLocaleString("en-IN")} customers match the filters.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-3xl font-semibold text-primary">
                {summary.recipients.toLocaleString("en-IN")} <span className="text-base font-normal text-muted-foreground">can receive this offer</span>
              </p>
              <ul className="space-y-1 text-sm">
                <li>{summary.excluded.notOptedIn.toLocaleString("en-IN")} excluded: haven&apos;t agreed to offers</li>
                <li>{summary.excluded.optedOut.toLocaleString("en-IN")} excluded: opted out of WhatsApp messages</li>
                {summary.excluded.noName > 0 && <li>{summary.excluded.noName.toLocaleString("en-IN")} excluded: no name in the app yet</li>}
                {group && <li>{summary.excluded.noTemplate.toLocaleString("en-IN")} excluded: no template in their language and no English version</li>}
              </ul>
              <p className="text-xs text-muted-foreground">
                By language: {LANGUAGE_CODES.map((l) => `${LANGUAGES[l]} ${summary.byLanguage[l]}`).join(" · ")}. Each customer gets their language, or English if there is no version in it.
              </p>

              <div className="space-y-1.5">
                <Label htmlFor="o-template">Approved template</Label>
                <NativeSelect id="o-template" name="template" defaultValue={templateName} required>
                  <option value="">Choose a template</option>
                  {groups.map((g) => (
                    <option key={g.name} value={g.name}>
                      {g.name} ({g.languages.map((l) => LANGUAGES[l]).join(", ")})
                    </option>
                  ))}
                </NativeSelect>
              </div>
              {base && (
                <div className="grid gap-4 md:grid-cols-2">
                  {base.variables.map((v, i) =>
                    v.source === "text" ? (
                      <div key={i} className="space-y-1.5">
                        <Label htmlFor={`o-t${i + 1}`}>
                          {v.label || `Text for {{${i + 1}}}`} <span className="text-muted-foreground">{`{{${i + 1}}}`}</span>
                        </Label>
                        <Input id={`o-t${i + 1}`} name={`t${i + 1}`} defaultValue={text[String(i + 1)] ?? ""} maxLength={200} />
                      </div>
                    ) : null,
                  )}
                  {review?.needsMedia && (
                    <div className="space-y-1.5 md:col-span-2">
                      <Label htmlFor="o-media">Header {base.headerType} link</Label>
                      <Input id="o-media" name="media" type="url" defaultValue={media} placeholder="https://…" />
                      <p className="text-xs text-muted-foreground">A public https:// link. WhatsApp downloads it when sending.</p>
                    </div>
                  )}
                </div>
              )}
              <Button type="submit" formAction="#offer-review">{group ? "Update preview and cost" : "Preview and review cost"}</Button>
            </CardContent>
          </Card>
        )}
      </form>

      {reviewError && <div id="offer-review" tabIndex={-1}><Alert tone="danger">{reviewError}</Alert></div>}

      {review && base && (
        <div id="offer-review" tabIndex={-1} className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>WhatsApp preview</CardTitle>
                <CardDescription>{samples[0] ? `As ${samples[0].name} (${maskMobile(samples[0].mobile)}) would see it` : "No customers to preview with yet."}</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <div className="max-w-sm rounded-xl bg-[#e7f6ec] p-3 shadow-xs">
                {review.needsMedia && (
                  <div className="mb-2 flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-muted text-xs text-muted-foreground">
                    {media ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={media} alt="Header" className="h-full w-full object-cover" />
                    ) : (
                      `${base.headerType} header`
                    )}
                  </div>
                )}
                {samples.slice(0, 1).map((s) => {
                  const version = pickVersion(review!.group.versions, s.language) ?? base;
                  return (
                    <p key={s.id} className="whitespace-pre-line text-sm">
                      {renderTemplate(version.body, offerParams(version, s, review!.labelText))}
                    </p>
                  );
                })}
                {samples.length === 0 && <p className="whitespace-pre-line text-sm">{base.body}</p>}
                {base.buttonText && <p className="mt-2 border-t border-black/10 pt-2 text-center text-sm font-medium text-[#027eb5]">{base.buttonText}</p>}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Cost review</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">Recipients</dt>
                  <dd className="text-2xl font-semibold">{review.summary.recipients.toLocaleString("en-IN")}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Estimated cost</dt>
                  <dd className="text-2xl font-semibold text-primary">{formatPaise(review.estimatePaise)}</dd>
                  <dd className="text-xs text-muted-foreground">
                    {review.summary.recipients} × {formatMillipaise(review.pricePerMessageMillipaise)} + {formatBasisPoints(review.gstBasisPoints)} GST, rounded per message
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Offer spend this month</dt>
                  <dd className="text-2xl font-semibold">{formatPaise(review.spentPaise)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Monthly cap</dt>
                  <dd className="text-2xl font-semibold">{formatPaise(review.capPaise)}</dd>
                  <dd className="text-xs text-muted-foreground">After this offer: {formatPaise(review.cap.afterPaise)}</dd>
                </div>
              </dl>
              {!review.cap.allowed && (
                <Alert tone="danger" title="This offer would go over the monthly cap">
                  Narrow the selection, or ask the admin to raise the cap in <Link className="underline" href="/settings">Settings</Link>.
                </Alert>
              )}
              {review.missingText.length > 0 && <Alert tone="warning">Fill in: {review.missingText.join(", ")}.</Alert>}
              {review.versionProblems.map((p) => (
                <Alert key={p} tone="warning">
                  {p}
                </Alert>
              ))}
              {mediaProblem && <Alert tone="warning">{mediaProblem}</Alert>}
              {review.summary.recipients === 0 && <Alert tone="warning">No customers in this selection can receive offers.</Alert>}
              {days > 1 && (
                <Alert tone="info">
                  With a daily limit of {review.dailyLimit.toLocaleString("en-IN")} new conversations, this takes about {days} days to send. EMI reminders always go first.
                </Alert>
              )}
              {ready && (
                <SendOfferForm hidden={hidden} recipients={review.summary.recipients} costLabel={formatPaise(review.estimatePaise)} />
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
