"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { CustomWork } from "@/types/axiom";
import { CheckCircle, Loader2, MessageSquare } from "lucide-react";

// Axiom is RELIC. Wallflower RELIC is a Nexus concept and must never appear
// on an Axiom-rendered page. Logo is a repo asset; name / phone / website
// come back from the portal route (settings-driven).
const BRAND_LOGO = "/brand/relic/wordmark.png";
const BRAND_ACCENT = "#906a3a"; // bronze
const BRAND_ACCENT_DARK = "#1a1a17"; // ink

function money(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n || 0);
}

export default function ApprovePage() {
  const params = useParams();
  const token = params.token as string;

  const [project, setProject] = useState<CustomWork | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(true);
  const [approving, setApproving] = useState(false);
  const [approved, setApproved] = useState(false);
  const [alreadyApproved, setAlreadyApproved] = useState(false);
  const [error, setError] = useState("");
  // Deposit invoice to pay right after approval (or on a return visit).
  const [payInfo, setPayInfo] = useState<{ id: string; amount: number; status?: string } | null>(null);
  // Request-changes state.
  const [showFeedback, setShowFeedback] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [declining, setDeclining] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [alreadyDeclined, setAlreadyDeclined] = useState(false);
  const [brand, setBrand] = useState<{ name: string; phone: string; website: string }>({
    name: "RELIC",
    phone: "",
    website: "relicbuilt.com",
  });

  useEffect(() => {
    if (!token) return;
    fetch(`/api/portal/proposal/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { project: null }))
      .catch(() => ({ project: null }))
      .then(async ({ project: data, brand: b }: { project: CustomWork | null; brand?: { name: string; phone: string; website: string } }) => {
        setLoading(false);
        if (!data) { setNotFound(true); return; }
        setProject(data as CustomWork);
        if (b) setBrand({ name: b.name || "RELIC", phone: b.phone || "", website: b.website || "relicbuilt.com" });
        if (data.proposal_status === "declined") {
          setAlreadyDeclined(true);
          return;
        }
        if (data.proposal_status === "approved") {
          setAlreadyApproved(true);
          // Returning visitor who approved earlier but may not have paid yet —
          // pull the deposit invoice so we can still surface a "Pay Now" button.
          try {
            const res = await fetch("/api/approve-proposal", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ token }),
            });
            const d = await res.json();
            if (d.deposit_invoice_id) {
              setPayInfo({ id: d.deposit_invoice_id, amount: d.deposit_amount ?? 0, status: d.deposit_status });
            }
          } catch { /* non-fatal — they can still use the emailed link */ }
        }
      });
  }, [token]);

  async function handleApprove() {
    setApproving(true);
    setError("");
    try {
      const res = await fetch("/api/approve-proposal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Something went wrong. Please try again or contact us.");
        setApproving(false);
        return;
      }
      if (data.deposit_invoice_id) {
        setPayInfo({ id: data.deposit_invoice_id, amount: data.deposit_amount ?? 0, status: data.deposit_status });
      }
      if (data.already_approved) {
        setAlreadyApproved(true);
      } else {
        setApproved(true);
      }
    } catch {
      setError("Network error. Please try again.");
    }
    setApproving(false);
  }

  async function handleDecline() {
    setDeclining(true);
    setError("");
    try {
      const res = await fetch("/api/decline-proposal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, reason: feedback.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not send your feedback. Please try again.");
        setDeclining(false);
        return;
      }
      setDeclined(true);
    } catch {
      setError("Network error. Please try again.");
    }
    setDeclining(false);
  }

  const stripeColor = BRAND_ACCENT_DARK;

  // Loading state
  if (loading) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center">
        <Loader2 size={28} className="animate-spin text-gray-400" />
      </div>
    );
  }

  // Not found
  if (notFound) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center p-6">
        <div className="bg-white max-w-md w-full p-10 text-center shadow-sm">
          <img src={BRAND_LOGO} alt={brand.name} className="h-10 object-contain mx-auto mb-8 max-w-full" />
          <p className="text-gray-500 text-sm">This proposal link is invalid or has expired.</p>
          <p className="mt-2 text-xs text-gray-400">Please contact us if you believe this is an error.</p>
          <p className="mt-6 text-xs text-gray-400">{brand.name}{brand.phone ? ` ${"\u00A0·\u00A0"}${brand.phone}` : ""}</p>
        </div>
      </div>
    );
  }

  // Already declined on a prior visit (or just declined this visit)
  if ((alreadyDeclined || declined) && project) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center p-6">
        <div className="bg-white max-w-md w-full p-10 text-center shadow-sm">
          <img src={BRAND_LOGO} alt={brand.name} className="h-10 object-contain mx-auto mb-8 max-w-full" />
          <div className="w-16 h-16 rounded-full bg-amber-100 flex items-center justify-center mx-auto mb-6">
            <MessageSquare size={30} className="text-amber-600" />
          </div>
          <h2 className="text-xl font-bold text-gray-900 mb-3">
            {declined ? "Thanks — we've got your feedback" : "Changes Requested"}
          </h2>
          <p className="text-gray-600 text-sm mb-6">
            {declined ? (
              <>
                We&apos;ve sent your notes on <strong>{project.project_name}</strong> back to the shop.
                You&apos;ll hear from us with a revised proposal soon.
              </>
            ) : (
              <>
                Changes have been requested on this proposal for <strong>{project.project_name}</strong>.
                We&apos;re working on a revision — you&apos;ll receive it soon.
              </>
            )}
          </p>
          <p className="mt-6 text-xs text-gray-400">
            {brand.phone ? `Questions? Call us at ${brand.phone}` : "Questions? Reply to the proposal email."}
          </p>
        </div>
      </div>
    );
  }

  // Already approved
  if (alreadyApproved || !project) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center p-6">
        <div className="bg-white max-w-md w-full p-10 text-center shadow-sm">
          <img src={BRAND_LOGO} alt={brand.name} className="h-10 object-contain mx-auto mb-8 max-w-full" />
          <div className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center mx-auto mb-6">
            <CheckCircle size={32} className="text-green-500" />
          </div>
          <h2 className="text-xl font-bold text-gray-900 mb-3">Proposal Approved</h2>
          {payInfo && payInfo.status !== "paid" ? (
            <>
              <p className="text-gray-600 text-sm mb-5">
                This proposal for <strong>{project?.project_name}</strong> is approved.
                Your deposit is still outstanding — pay it now to get started.
              </p>
              <a
                href={`/pay/${payInfo.id}`}
                className="block w-full text-center text-white font-bold py-4 px-6 rounded shadow-sm hover:opacity-90 transition-opacity"
                style={{ background: BRAND_ACCENT }}
              >
                Pay Deposit{payInfo.amount ? ` — ${money(payInfo.amount)}` : ""} &rarr;
              </a>
            </>
          ) : payInfo && payInfo.status === "paid" ? (
            <p className="text-gray-500 text-sm">
              This proposal for <strong>{project?.project_name}</strong> is approved and your
              deposit has been paid. We&apos;ll be in touch with next steps.
            </p>
          ) : (
            <p className="text-gray-500 text-sm">
              This proposal for <strong>{project?.project_name}</strong> has already been approved.
              You should receive a deposit invoice by email.
            </p>
          )}
          <p className="mt-6 text-xs text-gray-400">
            {brand.phone ? `Questions? Call us at ${brand.phone}` : "Questions? Reply to the proposal email."}
          </p>
        </div>
      </div>
    );
  }

  // Success state after clicking Approve
  if (approved) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center p-6">
        <div className="bg-white max-w-md w-full p-10 text-center shadow-sm">
          <img src={BRAND_LOGO} alt={brand.name} className="h-10 object-contain mx-auto mb-8 max-w-full" />
          <div className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center mx-auto mb-6">
            <CheckCircle size={32} className="text-green-500" />
          </div>
          <h2 className="text-xl font-bold text-gray-900 mb-3">Proposal Approved!</h2>
          <p className="text-gray-700 text-sm mb-6">
            Thank you, <strong>{project.client_name}</strong>! Your proposal for{" "}
            <strong>{project.project_name}</strong> has been approved.
          </p>
          {payInfo && payInfo.status !== "paid" ? (
            <div className="mb-6">
              <p className="text-sm text-gray-600 mb-4">
                Secure your spot and get started right away by paying your deposit now.
              </p>
              <a
                href={`/pay/${payInfo.id}`}
                className="block w-full text-center text-white font-bold py-4 px-6 rounded shadow-sm hover:opacity-90 transition-opacity"
                style={{ background: BRAND_ACCENT }}
              >
                Pay Deposit{payInfo.amount ? ` — ${money(payInfo.amount)}` : ""} &rarr;
              </a>
              <p className="mt-3 text-xs text-gray-400">
                A copy of this invoice was also emailed to {project.client_email}.
              </p>
            </div>
          ) : (
            <p className="text-gray-500 text-sm mb-6">
              A deposit invoice has been sent to <strong>{project.client_email}</strong>.
              We&apos;ll be in touch shortly to get started.
            </p>
          )}
          <div className="border-t border-gray-100 pt-6">
            <p className="text-xs text-gray-400">{brand.name}</p>
            <p className="text-xs text-gray-400">{[brand.phone, brand.website].filter(Boolean).join(" \u00A0·\u00A0 ")}</p>
          </div>
        </div>
      </div>
    );
  }

  // Proposal summary + Approve button
  const costSection = project.proposal_cost_section?.included !== false ? project.proposal_cost_section : null;
  const totalAmount = project.quoted_amount || 0;
  const depositAmount = costSection?.deposit_amount || 0;
  const balanceAmount = depositAmount > 0 ? totalAmount - depositAmount : 0;
  const highlights = (project.proposal_highlights || []).filter((h) => h.included !== false);
  const scope = project.proposal_scope?.included !== false ? project.proposal_scope?.body : "";

  return (
    <div className="min-h-screen bg-gray-100 py-10 px-4">
      <div className="max-w-2xl mx-auto bg-white shadow-sm">

        {/* Header */}
        <div className="px-8 pt-8 pb-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={BRAND_LOGO} alt={brand.name} className="h-12 object-contain object-left" />
          <div className="flex justify-between items-baseline mt-6">
            <h1 className="text-2xl font-bold text-gray-900 tracking-wide">PROPOSAL</h1>
            <p className="text-xs text-gray-400">{brand.website}</p>
          </div>
        </div>

        <div className="mx-8 border-t border-gray-200" />

        {/* Client info */}
        <div className="px-8 py-6">
          <p className="text-[10px] font-bold uppercase tracking-wider mb-2" style={{ color: BRAND_ACCENT }}>Prepared For</p>
          <p className="font-bold text-gray-900 text-lg">{project.client_name}</p>
          {project.client_email && <p className="text-sm text-gray-500 mt-0.5">{project.client_email}</p>}
        </div>

        {/* Project stripe */}
        <div className="px-8 py-3" style={{ background: stripeColor }}>
          <p className="text-sm font-bold text-white uppercase tracking-widest">Project</p>
        </div>
        <div className="px-8 py-5 border-b border-gray-100">
          <p className="font-bold text-gray-900">{project.project_name}</p>
          {project.project_description && (
            <p className="text-sm text-gray-500 mt-2 leading-relaxed">{project.project_description}</p>
          )}
        </div>

        {/* Scope */}
        {scope && (
          <>
            <div className="px-8 py-3" style={{ background: stripeColor }}>
              <p className="text-sm font-bold text-white uppercase tracking-widest">Scope of Work</p>
            </div>
            <div className="px-8 py-5 border-b border-gray-100">
              <p className="text-sm text-gray-600 leading-relaxed whitespace-pre-wrap">{scope}</p>
            </div>
          </>
        )}

        {/* Highlights */}
        {highlights.length > 0 && (
          <>
            <div className="px-8 py-3" style={{ background: stripeColor }}>
              <p className="text-sm font-bold text-white uppercase tracking-widest">Project Highlights</p>
            </div>
            <div className="px-8 py-5 border-b border-gray-100">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {highlights.map((h, i) => (
                  <div key={i} className="border-l-4 pl-4 py-1" style={{ borderColor: BRAND_ACCENT }}>
                    <p className="font-semibold text-gray-900 text-sm mb-1">{h.title}</p>
                    <p className="text-sm text-gray-600 leading-relaxed">{h.body}</p>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {/* Pricing */}
        {costSection && costSection.items.length > 0 && (
          <>
            <div className="px-8 py-3" style={{ background: stripeColor }}>
              <p className="text-sm font-bold text-white uppercase tracking-widest">Pricing</p>
            </div>
            {costSection.items.map((item, i) => (
              <div key={i} className="flex justify-between px-8 py-3 border-b border-gray-100 text-sm">
                <span className="text-gray-700">{item.description}</span>
                <span className="font-bold font-mono text-gray-900">{money(item.cost || 0)}</span>
              </div>
            ))}
            {costSection.show_total !== false && (() => {
              const costTotal = costSection.items.reduce((s, it) => s + (it.cost || 0), 0);
              const dep = costSection.deposit_amount || 0;
              const bal = costTotal - dep;
              return (
                <div className="px-8 py-4">
                  <div className="flex justify-between bg-gray-100 px-4 py-3 font-bold text-sm text-gray-900">
                    <span>Total:</span>
                    <span className="font-mono">{money(costTotal)}</span>
                  </div>
                  {dep > 0 && (
                    <>
                      <div className="flex justify-between px-4 py-2 text-sm font-semibold text-gray-700 border border-t-0 border-gray-200">
                        <span>Deposit Due:</span>
                        <span className="font-mono">{money(dep)}</span>
                      </div>
                      <div className="flex justify-between px-4 py-1 text-xs text-gray-400">
                        <span>Balance Due at Completion:</span>
                        <span className="font-mono">{money(bal)}</span>
                      </div>
                    </>
                  )}
                </div>
              );
            })()}
          </>
        )}

        {/* Specialty amendment — per-proposal addendum, rendered right above
            the signature so it's clearly part of what the client is signing. */}
        {project.proposal_amendment && (
          <div className="px-8 pt-6 pb-2">
            <p className="text-[10px] font-bold uppercase tracking-wider mb-2" style={{ color: "#906a3a" }}>Amendment</p>
            <div className="bg-amber-50 border-l-4 border-[#906a3a] px-4 py-3 text-sm text-gray-800 leading-relaxed whitespace-pre-wrap">
              {project.proposal_amendment}
            </div>
          </div>
        )}

        {/* Approve CTA */}
        <div className="px-8 py-8 border-t border-gray-200">
          {!showFeedback ? (
            <div className="bg-amber-50 border border-amber-200 rounded p-6 text-center">
              <p className="font-bold text-gray-900 text-base mb-2">Ready to move forward?</p>
              <p className="text-sm text-gray-600 mb-5">
                By clicking below, you approve this proposal for{" "}
                <strong>{project.project_name}</strong>
                {depositAmount > 0 && ` and agree to pay a deposit of ${money(depositAmount)}`}
                {balanceAmount > 0 && `, with a balance of ${money(balanceAmount)} due at completion`}.
              </p>

              {error && (
                <p className="text-red-500 text-sm mb-4">{error}</p>
              )}

              <button
                onClick={handleApprove}
                disabled={approving}
                className="inline-flex items-center justify-center gap-2 px-8 py-3 text-white font-bold text-base disabled:opacity-60 hover:opacity-90 transition-opacity"
                style={{ background: BRAND_ACCENT }}
              >
                {approving ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Approving…
                  </>
                ) : (
                  "Approve This Proposal →"
                )}
              </button>

              <p className="text-xs text-gray-400 mt-4">
                By approving, you agree to the terms of this proposal.
              </p>

              <div className="mt-6 pt-5 border-t border-amber-200">
                <p className="text-xs text-gray-500 mb-2">Not quite right?</p>
                <button
                  onClick={() => { setShowFeedback(true); setError(""); }}
                  className="inline-flex items-center gap-1.5 text-sm text-gray-700 hover:text-gray-900 underline underline-offset-4"
                >
                  <MessageSquare size={14} /> Request changes to this proposal
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-gray-200 rounded p-6">
              <p className="font-bold text-gray-900 text-base mb-1">Request Changes</p>
              <p className="text-sm text-gray-600 mb-4">
                Tell us what you&apos;d like us to change on this proposal — scope, pricing, timeline,
                anything. We&apos;ll revise and send a new version.
              </p>

              <textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                rows={5}
                maxLength={4000}
                disabled={declining}
                placeholder="What would you like to change?"
                className="w-full border border-gray-300 rounded px-3 py-2 text-sm text-gray-900 focus:outline-none focus:border-gray-500 resize-y"
              />

              {error && (
                <p className="text-red-500 text-sm mt-3">{error}</p>
              )}

              <div className="flex items-center gap-2 mt-4">
                <button
                  onClick={handleDecline}
                  disabled={declining}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-white font-bold text-sm disabled:opacity-60 hover:opacity-90 transition-opacity rounded"
                  style={{ background: "#906a3a" }}
                >
                  {declining ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      Sending…
                    </>
                  ) : (
                    "Send Feedback →"
                  )}
                </button>
                <button
                  onClick={() => { setShowFeedback(false); setFeedback(""); setError(""); }}
                  disabled={declining}
                  className="px-4 py-2.5 text-sm text-gray-600 hover:text-gray-900 disabled:opacity-60"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-8 pb-8">
          <p className="text-xs text-gray-300 text-center">
            {[brand.name, brand.phone, brand.website].filter(Boolean).join(" · ")}
          </p>
        </div>

      </div>
    </div>
  );
}
