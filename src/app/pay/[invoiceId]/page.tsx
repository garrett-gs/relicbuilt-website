"use client";

import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { amountDueNow, calcTotal, calcPaid } from "@/lib/invoice-balance";

interface PaymentRow {
  amount?: number;
  method?: string;
  date?: string;
  note?: string;
}

interface LineItemRow {
  quantity?: number;
  unit_price?: number;
  description?: string;
}

interface Invoice {
  id: string;
  invoice_number: string;
  client_name: string;
  client_email?: string;
  description?: string;
  subtotal: number;
  delivery_fee: number;
  discount: number;
  tax_rate: number;
  status: string;
  entity?: string;
  line_items?: LineItemRow[];
  payments?: PaymentRow[];
  deposit_amount?: number | null;
  invoice_type?: string | null;
  // Auditable sign-off (v54). Populated once the client signs on this page;
  // shown back on return visits so they can see what they already agreed to.
  signed_name?: string | null;
  signed_at?: string | null;
  signed_amount?: number | null;
  signed_method?: string | null;
}

interface Brand {
  name: string;
  logoUrl?: string;
  footer?: string;
  phone?: string;
  website?: string;
  accent?: string;
  onAccent?: string;
  venmoUsername?: string;
  venmoUrl?: string;
}

function money(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n || 0);
}

function calcCardFee(total: number) {
  return Math.round(total * 0.029 * 100 + 30) / 100;
}
function calcAchFee(total: number) {
  return Math.min(Math.round(total * 0.008 * 100), 500) / 100;
}

type Method = "card" | "ach" | "venmo";

export default function PayInvoicePage() {
  const params = useParams<{ invoiceId: string }>();
  const invoiceId = params?.invoiceId as string;

  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [alreadyPaid, setAlreadyPaid] = useState(false);
  const [method, setMethod] = useState<Method>("ach");
  const [signedName, setSignedName] = useState("");
  const [redirecting, setRedirecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Initial state before the public-invoice API resolves. Default to RELIC so
  // a RELIC invoice never flashes Wallflower branding on first paint; a WR
  // invoice's fetched brand overrides this.
  const [brand, setBrand] = useState<Brand>({
    name: "RELIC",
    logoUrl: "",
    phone: "",
    website: "relicbuilt.com",
    accent: "#906a3a",
    onAccent: "#ffffff",
  });

  useEffect(() => {
    if (!invoiceId) return;
    fetch(`/api/public-invoice/${invoiceId}`)
      .then(async (res) => {
        setLoading(false);
        if (!res.ok) {
          setNotFound(true);
          return;
        }
        const body = await res.json();
        if (body?.brand?.name) setBrand(body.brand as Brand);
        const data = body?.invoice as Invoice | undefined;
        if (!data) {
          setNotFound(true);
          return;
        }
        if (data.status === "paid") {
          setAlreadyPaid(true);
          setInvoice(data);
          return;
        }
        setInvoice(data);
      })
      .catch(() => {
        setLoading(false);
        setNotFound(true);
      });
  }, [invoiceId]);

  const projectTotal = invoice ? calcTotal(invoice) : 0;
  const amountDue = invoice ? amountDueNow(invoice) : 0;
  const paidSoFar = invoice ? calcPaid(invoice) : 0;
  const cardFee = calcCardFee(amountDue);
  const achFee = calcAchFee(amountDue);
  const fee = method === "venmo" ? 0 : method === "ach" ? achFee : cardFee;
  const totalCharged = amountDue + fee;
  const venmoOffered = !!brand.venmoUsername;
  const hasPriorPayments = (invoice?.payments?.length ?? 0) > 0;
  const isRelic = invoice?.entity === "relic";

  const venmoQr = useMemo(() => {
    if (!brand.venmoUrl) return "";
    try {
      const qr = qrcode(0, "M");
      qr.addData(brand.venmoUrl);
      qr.make();
      return qr.createDataURL(5, 2);
    } catch {
      return "";
    }
  }, [brand.venmoUrl]);

  function pickMethod(next: Method) {
    setMethod(next);
    // Switching method invalidates the signature — fee (and therefore the
    // signed amount) differs, so they need to re-sign.
    setSignedName("");
    setError(null);
  }

  // Persist the client's typed signature + the exact amount + method they
  // agreed to BEFORE kicking off payment. This gives us an auditable record
  // even if Stripe or Venmo never completes.
  async function recordSignature(): Promise<boolean> {
    const name = signedName.trim();
    if (!name) {
      setError("Please sign your name to continue.");
      return false;
    }
    try {
      const res = await fetch(`/api/sign-invoice/${invoiceId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signedName: name,
          method,
          signedAmount: totalCharged,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Could not record signature. Please try again.");
        return false;
      }
      return true;
    } catch {
      setError("Network error. Please try again.");
      return false;
    }
  }

  async function handlePay() {
    if (redirecting) return;
    setRedirecting(true);
    setError(null);
    const signed = await recordSignature();
    if (!signed) {
      setRedirecting(false);
      return;
    }
    try {
      const res = await fetch("/api/pay-invoice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId, method }),
      });
      const data = await res.json();
      if (!res.ok || !data.url) {
        setError(data.error || "Something went wrong. Please try again.");
        setRedirecting(false);
        return;
      }
      window.location.href = data.url;
    } catch {
      setError("Network error. Please try again.");
      setRedirecting(false);
    }
  }

  // Venmo is out-of-band — we still capture the signature here so the record
  // exists; the Venmo redirect follows only on success.
  async function handleVenmoRedirect(e: React.MouseEvent<HTMLAnchorElement>) {
    e.preventDefault();
    if (!brand.venmoUrl) return;
    setError(null);
    const signed = await recordSignature();
    if (!signed) return;
    window.open(brand.venmoUrl, "_blank", "noopener,noreferrer");
  }

  if (isRelic) {
    return (
      <RelicPayPage
        loading={loading}
        notFound={notFound}
        alreadyPaid={alreadyPaid}
        invoice={invoice}
        brand={brand}
        method={method}
        pickMethod={pickMethod}
        signedName={signedName}
        setSignedName={setSignedName}
        redirecting={redirecting}
        error={error}
        projectTotal={projectTotal}
        amountDue={amountDue}
        paidSoFar={paidSoFar}
        cardFee={cardFee}
        achFee={achFee}
        fee={fee}
        totalCharged={totalCharged}
        venmoOffered={venmoOffered}
        venmoQr={venmoQr}
        hasPriorPayments={hasPriorPayments}
        handlePay={handlePay}
        handleVenmoRedirect={handleVenmoRedirect}
      />
    );
  }

  // --- Wallflower (legacy) theme ---
  const accent = brand.accent || "#5b642e";
  const onAccent = brand.onAccent || "#ffffff";
  const logoEl = brand.logoUrl
    ? <img src={brand.logoUrl} alt={brand.name} style={{ height: 32, objectFit: "contain", display: "block" }} />
    : <span style={{ fontSize: 18, fontWeight: 700, color: "#111" }}>{brand.name}</span>;
  const telHref = `tel:${(brand.phone || "").replace(/\D/g, "")}`;

  const pageStyle: React.CSSProperties = {
    minHeight: "100vh",
    background: "#f5f5f5",
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "center",
    padding: "48px 16px",
    fontFamily: "Arial, Helvetica, sans-serif",
  };
  const cardStyle: React.CSSProperties = {
    background: "#fff",
    maxWidth: 520,
    width: "100%",
    boxShadow: "0 2px 16px rgba(0,0,0,0.08)",
  };
  const headerStyle: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "20px 28px",
    borderBottom: `3px solid ${accent}`,
  };
  const dividerStyle: React.CSSProperties = { height: 1, background: "#e5e0d8", margin: "0" };
  const bodyStyle: React.CSSProperties = { padding: "28px 28px 32px" };

  if (loading) {
    return (
      <div style={pageStyle}>
        <div style={cardStyle}>
          <div style={headerStyle}>
            {logoEl}
            <span style={{ fontSize: 15, color: "#888", fontWeight: 600 }}>Invoice Payment</span>
          </div>
          <div style={{ ...bodyStyle, textAlign: "center", padding: "48px 28px", color: "#888" }}>
            Loading&hellip;
          </div>
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div style={pageStyle}>
        <div style={cardStyle}>
          <div style={headerStyle}>
            {logoEl}
            <span style={{ fontSize: 15, color: "#888", fontWeight: 600 }}>Invoice Payment</span>
          </div>
          <div style={bodyStyle}>
            <p style={{ fontSize: 16, color: "#555", textAlign: "center", marginTop: 16 }}>Invoice not found.</p>
            <p style={{ fontSize: 13, color: "#aaa", textAlign: "center", marginTop: 8 }}>
              Please check your link{brand.phone ? ` or contact us at ${brand.phone}` : ""}.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (alreadyPaid) {
    return (
      <div style={pageStyle}>
        <div style={cardStyle}>
          <div style={headerStyle}>
            {logoEl}
            <span style={{ fontSize: 15, color: "#888", fontWeight: 600 }}>Invoice Payment</span>
          </div>
          <div style={bodyStyle}>
            <div style={{ textAlign: "center", padding: "16px 0 8px" }}>
              <div style={{
                width: 64, height: 64, borderRadius: "50%", background: "#e6f4ea",
                display: "flex", alignItems: "center", justifyContent: "center",
                margin: "0 auto 16px",
              }}>
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#2e7d32" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
              <p style={{ fontSize: 18, fontWeight: 700, color: "#111", margin: "0 0 8px" }}>This invoice has already been paid.</p>
              {invoice && (
                <p style={{ fontSize: 14, color: "#888", margin: "0 0 8px" }}>Invoice #{invoice.invoice_number}</p>
              )}
              <p style={{ fontSize: 13, color: "#aaa", marginTop: 12 }}>
                Questions?{brand.phone ? ` Call us at ${brand.phone}.` : ""}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!invoice) return null;

  const signatureReady = signedName.trim().length > 0;

  return (
    <div style={pageStyle}>
      <div style={cardStyle}>
        <div style={headerStyle}>
          {logoEl}
          <span style={{ fontSize: 15, color: "#888", fontWeight: 600 }}>Invoice Payment</span>
        </div>
        <div style={dividerStyle} />
        <div style={bodyStyle}>
          <div style={{
            background: "#f8f6f0",
            border: "1px solid #e5e0d8",
            padding: "20px 22px",
            marginBottom: 24,
          }}>
            <p style={{ margin: "0 0 4px", fontSize: 12, color: "#999", letterSpacing: "0.05em", textTransform: "uppercase" }}>
              Invoice #{invoice.invoice_number}
            </p>
            {invoice.description && (
              <p style={{ margin: "0 0 6px", fontSize: 17, fontWeight: 700, color: "#111" }}>
                {invoice.description}
              </p>
            )}
            <p style={{ margin: "0 0 14px", fontSize: 14, color: "#666" }}>
              {invoice.client_name}
            </p>
            {hasPriorPayments ? (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, fontSize: 13, color: "#666" }}>
                  <span>Project total</span>
                  <span style={{ fontFamily: "monospace" }}>{money(projectTotal)}</span>
                </div>
                {(invoice.payments || []).map((p, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, fontSize: 13, color: "#2e7d32" }}>
                    <span>
                      ✓ {p.method || "Payment"} received{p.date ? ` ${new Date(p.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}
                    </span>
                    <span style={{ fontFamily: "monospace" }}>−{money(Number(p.amount) || 0)}</span>
                  </div>
                ))}
                <div style={{ borderTop: "1px solid #e5e0d8", margin: "10px 0 8px" }} />
                <p style={{ margin: 0, fontSize: 13, color: "#888" }}>
                  {amountDue + 0.005 < projectTotal - paidSoFar ? "Remaining deposit due" : "Balance due"}
                </p>
                <p style={{ margin: "4px 0 0", fontSize: 28, fontWeight: 700, color: accent, fontFamily: "monospace" }}>
                  {money(amountDue)}
                </p>
              </>
            ) : (
              <>
                <p style={{ margin: 0, fontSize: 13, color: "#888" }}>
                  {invoice.deposit_amount != null && amountDue + 0.005 < projectTotal ? "Deposit due now" : "Amount Due"}
                </p>
                <p style={{ margin: "4px 0 0", fontSize: 28, fontWeight: 700, color: accent, fontFamily: "monospace" }}>
                  {money(amountDue)}
                </p>
                {invoice.deposit_amount != null && amountDue + 0.005 < projectTotal && (
                  <p style={{ margin: "6px 0 0", fontSize: 12, color: "#888" }}>
                    of a {money(projectTotal)} project total. Balance due on completion.
                  </p>
                )}
              </>
            )}
          </div>

          <div style={{ marginBottom: 20 }}>
            <p style={{ fontSize: 14, fontWeight: 700, color: "#111", margin: "0 0 12px", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              Choose Payment Method
            </p>
            <div style={{ display: "grid", gridTemplateColumns: venmoOffered ? "1fr 1fr 1fr" : "1fr 1fr", gap: 10, marginBottom: 16 }}>
              <button
                type="button"
                onClick={() => pickMethod("ach")}
                style={{
                  textAlign: "left",
                  background: method === "ach" ? "#fdf6e3" : "#fff",
                  border: method === "ach" ? `2px solid ${accent}` : "1px solid #e5e0d8",
                  padding: "14px 16px",
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                <p style={{ margin: "0 0 4px", fontSize: 14, fontWeight: 700, color: "#111" }}>ACH (Bank)</p>
                <p style={{ margin: "0 0 6px", fontSize: 11, color: "#888", lineHeight: 1.5 }}>US bank transfer. 3–5 business days.</p>
                <p style={{ margin: 0, fontSize: 12, fontFamily: "monospace", color: accent, fontWeight: 700 }}>
                  +{money(achFee)} fee
                  {achFee >= 5 && <span style={{ color: "#888", fontWeight: 400, marginLeft: 4 }}>(capped)</span>}
                </p>
              </button>
              <button
                type="button"
                onClick={() => pickMethod("card")}
                style={{
                  textAlign: "left",
                  background: method === "card" ? "#fdf6e3" : "#fff",
                  border: method === "card" ? `2px solid ${accent}` : "1px solid #e5e0d8",
                  padding: "14px 16px",
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                <p style={{ margin: "0 0 4px", fontSize: 14, fontWeight: 700, color: "#111" }}>Credit Card</p>
                <p style={{ margin: "0 0 6px", fontSize: 11, color: "#888", lineHeight: 1.5 }}>Credit or debit. Pays immediately.</p>
                <p style={{ margin: 0, fontSize: 12, fontFamily: "monospace", color: accent, fontWeight: 700 }}>+{money(cardFee)} fee</p>
              </button>
              {venmoOffered && (
                <button
                  type="button"
                  onClick={() => pickMethod("venmo")}
                  style={{
                    textAlign: "left",
                    background: method === "venmo" ? "#fdf6e3" : "#fff",
                    border: method === "venmo" ? `2px solid ${accent}` : "1px solid #e5e0d8",
                    padding: "14px 16px",
                    cursor: "pointer",
                    fontFamily: "inherit",
                  }}
                >
                  <p style={{ margin: "0 0 4px", fontSize: 14, fontWeight: 700, color: "#111" }}>Venmo</p>
                  <p style={{ margin: "0 0 6px", fontSize: 11, color: "#888", lineHeight: 1.5 }}>Pay from the Venmo app.</p>
                  <p style={{ margin: 0, fontSize: 12, fontFamily: "monospace", color: "#2e7d32", fontWeight: 700 }}>No added fee</p>
                </button>
              )}
            </div>

            {method !== "venmo" && (
              <div style={{
                border: "1px solid #e5e0d8",
                padding: "14px 18px",
                marginBottom: 16,
                fontSize: 14,
              }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8, color: "#555" }}>
                  <span>Base amount</span>
                  <span style={{ fontFamily: "monospace" }}>{money(amountDue)}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 12, color: "#888", fontSize: 13 }}>
                  <span>
                    {method === "ach"
                      ? "Processing fee (0.8%, max $5 — ACH)"
                      : "Processing fee (2.9% + $0.30 — Card)"}
                  </span>
                  <span style={{ fontFamily: "monospace" }}>{money(fee)}</span>
                </div>
                <div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  borderTop: "1px solid #e5e0d8",
                  paddingTop: 10,
                  fontWeight: 700,
                  color: "#111",
                  fontSize: 15,
                }}>
                  <span>Total charged</span>
                  <span style={{ fontFamily: "monospace", color: accent }}>{money(totalCharged)}</span>
                </div>
              </div>
            )}

            {/* Sign-off: typed signature acknowledges design, pricing, and (for
                Stripe methods) the processing fee added to the client's total. */}
            <div style={{
              border: `2px solid ${accent}`,
              padding: "16px 18px",
              marginBottom: 18,
              background: "#fdfbf5",
            }}>
              <p style={{ margin: "0 0 10px", fontSize: 13, fontWeight: 700, color: "#111", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                Sign-off
              </p>
              <ul style={{ margin: "0 0 12px", paddingLeft: 20, fontSize: 13, color: "#333", lineHeight: 1.55 }}>
                <li>The <strong>design and work</strong> on this invoice have been delivered as agreed.</li>
                <li>The <strong>pricing</strong> on this invoice is as I expected.</li>
                {method !== "venmo" && (
                  <li>I accept the <strong>{money(fee)} {method === "ach" ? "ACH" : "card"} processing fee</strong>, which is added to my total.</li>
                )}
              </ul>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 10px", margin: "0 0 12px", background: "#fff", border: "1px solid #e5e0d8", fontSize: 13 }}>
                <span style={{ color: "#666" }}>Total charged to me</span>
                <strong style={{ fontFamily: "monospace", color: accent }}>{money(totalCharged)}</strong>
              </div>
              <label htmlFor="sig-name" style={{ display: "block", fontSize: 11, color: "#888", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 4 }}>Signature</label>
              <input
                id="sig-name"
                type="text"
                value={signedName}
                onChange={(e) => setSignedName(e.target.value)}
                placeholder="Type your full name"
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  background: "#fff",
                  border: 0,
                  borderBottom: `1px solid ${accent}`,
                  padding: "6px 2px",
                  fontSize: 18,
                  fontFamily: "'Brush Script MT', 'Lucida Handwriting', cursive",
                  color: "#111",
                  outline: "none",
                }}
              />
            </div>

            {method === "venmo" ? (
              <div style={{ border: "1px solid #e5e0d8", padding: "22px 18px", marginBottom: 16, textAlign: "center" }}>
                <p style={{ margin: "0 0 4px", fontSize: 20, fontWeight: 800, color: "#008CFF", letterSpacing: "-0.01em" }}>@{brand.venmoUsername}</p>
                <p style={{ margin: "0 0 16px", fontSize: 13, color: "#666", lineHeight: 1.55 }}>
                  Pay <strong>{money(amountDue)}</strong> to this Venmo — no processing fee.
                </p>
                {venmoQr && (
                  <img
                    src={venmoQr}
                    alt={`Venmo QR for @${brand.venmoUsername}`}
                    style={{ width: 168, height: 168, display: "block", margin: "0 auto 16px", border: "1px solid #e5e0d8", padding: 8, background: "#fff" }}
                  />
                )}
                <a
                  href={brand.venmoUrl}
                  onClick={handleVenmoRedirect}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 9,
                    width: "100%",
                    boxSizing: "border-box",
                    background: signatureReady ? "#008CFF" : "#9ccaff",
                    color: "#fff",
                    padding: "14px 0",
                    fontSize: 16,
                    fontWeight: 700,
                    textDecoration: "none",
                    letterSpacing: "0.01em",
                    cursor: signatureReady ? "pointer" : "not-allowed",
                  }}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="#fff" aria-hidden="true">
                    <path d="M19.5 3.2c.56.93.81 1.88.81 3.09 0 3.85-3.29 8.85-5.96 12.36H8.27L5.83 4.03l5.33-.5 1.29 10.37c1.2-1.96 2.69-5.04 2.69-7.13 0-1.15-.2-1.93-.5-2.57l4.86-.97z" />
                  </svg>
                  {signatureReady ? "Pay with Venmo" : "Sign above to continue"}
                </a>
                <div style={{ margin: "14px 0 0", padding: "12px 14px", background: "#eef7ff", border: "1px solid #bfe0ff", fontSize: 12.5, color: "#1f5e8c", lineHeight: 1.55, textAlign: "left" }}>
                  <strong style={{ color: "#0b3c5d" }}>Please put Invoice #{invoice.invoice_number} in the Venmo note</strong> so we can match your payment.
                </div>
              </div>
            ) : (
              <>
                {error && (
                  <p style={{ fontSize: 13, color: "#c0392b", margin: "0 0 14px", padding: "10px 14px", background: "#fef2f2", border: "1px solid #fca5a5" }}>
                    {error}
                  </p>
                )}
                <button
                  onClick={handlePay}
                  disabled={!signatureReady || redirecting}
                  style={{
                    display: "block",
                    width: "100%",
                    background: signatureReady && !redirecting ? accent : "#d9c9a0",
                    color: signatureReady && !redirecting ? onAccent : "#fff",
                    border: "none",
                    padding: "14px 0",
                    fontSize: 16,
                    fontWeight: 700,
                    cursor: signatureReady && !redirecting ? "pointer" : "not-allowed",
                    letterSpacing: "0.02em",
                    transition: "background 0.15s",
                  }}
                >
                  {redirecting ? "Redirecting to payment…" : signatureReady ? `Pay ${money(totalCharged)} Now →` : "Sign above to continue"}
                </button>
              </>
            )}

            <p style={{ fontSize: 12, color: "#aaa", textAlign: "center", marginTop: 12, marginBottom: 0, lineHeight: "1.6" }}>
              Prefer to pay by check or other method?{" "}
              <a href={telHref} style={{ color: accent, textDecoration: "none" }}>Call us at {brand.phone}</a>
            </p>
            <p style={{ fontSize: 12, color: "#aaa", textAlign: "center", marginTop: 8, marginBottom: 0, lineHeight: "1.6" }}>
              Need our W-9 for your records?{" "}
              <a href="/api/w9" target="_blank" rel="noopener noreferrer" style={{ color: accent, textDecoration: "none", fontWeight: 600 }}>Download it →</a>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

// =====================================================================
// RELIC-themed customer view: bronze on black, Relic Blueprint display
// type, services-only (no per-line pricing), explicit fee disclosure, and
// a sign-off block that attests to design + pricing + fee acceptance at a
// specific dollar amount. The typed signature + method + amount is written
// to the invoice row via /api/sign-invoice before any payment kicks off.
// =====================================================================

interface RelicPayPageProps {
  loading: boolean;
  notFound: boolean;
  alreadyPaid: boolean;
  invoice: Invoice | null;
  brand: Brand;
  method: Method;
  pickMethod: (m: Method) => void;
  signedName: string;
  setSignedName: (v: string) => void;
  redirecting: boolean;
  error: string | null;
  projectTotal: number;
  amountDue: number;
  paidSoFar: number;
  cardFee: number;
  achFee: number;
  fee: number;
  totalCharged: number;
  venmoOffered: boolean;
  venmoQr: string;
  hasPriorPayments: boolean;
  handlePay: () => Promise<void>;
  handleVenmoRedirect: (e: React.MouseEvent<HTMLAnchorElement>) => Promise<void>;
}

const RELIC_BRONZE = "#906a3a";
const RELIC_LIT = "#cb9c5e";
const RELIC_BG = "#121310";
const RELIC_CARD = "#1b1c19";
const RELIC_RAISED = "#262723";
const RELIC_FG = "#ede6d6";
const RELIC_MUTED = "#aba9a0";
const RELIC_BORDER = "#3b3c36";
const RELIC_DIVIDER = "#2e2f2a";
const RELIC_ALERT = "#a63d2a";

const RELIC_MONO: React.CSSProperties = { fontFamily: "ui-monospace, Menlo, 'SF Mono', monospace" };

function RelicShell({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        minHeight: "100vh",
        background: RELIC_BG,
        color: RELIC_FG,
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "40px 16px 60px",
      }}
    >
      <div style={{ width: "100%", maxWidth: 560, background: RELIC_CARD, border: `2px solid ${RELIC_BRONZE}` }}>
        {children}
      </div>
    </div>
  );
}

function RelicTitleBar({ invoiceNumber }: { invoiceNumber: string }) {
  const chars = invoiceNumber.split("");
  return (
    <div style={{
      background: RELIC_BRONZE,
      color: "#ffffff",
      padding: "12px 20px",
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    }}>
      <div className="font-blueprint" style={{ fontWeight: 700, fontSize: 16 }}>Invoice</div>
      <div
        aria-label={invoiceNumber}
        style={{ display: "inline-flex", border: `1px solid ${RELIC_LIT}`, background: RELIC_BG }}
      >
        {chars.map((c, i) => (
          <span
            key={i}
            className="font-blueprint"
            style={{
              width: 22,
              textAlign: "center",
              lineHeight: "30px",
              fontWeight: 700,
              color: RELIC_FG,
              borderLeft: i === 0 ? "none" : `1px solid ${RELIC_LIT}`,
            }}
          >
            {c}
          </span>
        ))}
      </div>
    </div>
  );
}

function RelicPayPage(p: RelicPayPageProps) {
  if (p.loading) {
    return (
      <RelicShell>
        <RelicTitleBar invoiceNumber="LOADING" />
        <div style={{ padding: "48px 24px", textAlign: "center", color: RELIC_MUTED }}>Loading…</div>
      </RelicShell>
    );
  }
  if (p.notFound) {
    return (
      <RelicShell>
        <RelicTitleBar invoiceNumber="NOT-FOUND" />
        <div style={{ padding: "36px 24px", color: RELIC_FG, textAlign: "center" }}>
          <p style={{ fontSize: 16, margin: "0 0 10px" }}>Invoice not found.</p>
          <p style={{ fontSize: 13, color: RELIC_MUTED, margin: 0 }}>
            Please check your link{p.brand.phone ? ` or contact us at ${p.brand.phone}` : ""}.
          </p>
        </div>
      </RelicShell>
    );
  }
  if (p.alreadyPaid && p.invoice) {
    return (
      <RelicShell>
        <RelicTitleBar invoiceNumber={p.invoice.invoice_number} />
        <div style={{ padding: "36px 24px", textAlign: "center" }}>
          <div style={{
            width: 56, height: 56, borderRadius: "50%", margin: "0 auto 14px",
            background: "transparent", border: `1px solid ${RELIC_LIT}`,
            display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke={RELIC_LIT} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="20 6 9 17 4 12" />
            </svg>
          </div>
          <p className="font-blueprint" style={{ fontSize: 18, fontWeight: 700, color: RELIC_FG, margin: "0 0 6px", textTransform: "uppercase", letterSpacing: "0.04em" }}>
            Paid in full
          </p>
          <p style={{ fontSize: 13, color: RELIC_MUTED, margin: "0 0 6px" }}>Invoice #{p.invoice.invoice_number}</p>
          {p.invoice.signed_name && (
            <p style={{ fontSize: 12, color: RELIC_MUTED, margin: 0 }}>
              Signed by {p.invoice.signed_name}
              {p.invoice.signed_at ? ` · ${new Date(p.invoice.signed_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}
            </p>
          )}
        </div>
      </RelicShell>
    );
  }
  if (!p.invoice) return null;

  const invoice = p.invoice;
  const services: LineItemRow[] = (invoice.line_items && invoice.line_items.length > 0)
    ? invoice.line_items
    : invoice.description ? [{ description: invoice.description }] : [];
  const signatureReady = p.signedName.trim().length > 0;
  const methodLabel = p.method === "ach" ? "ACH" : p.method === "card" ? "card" : "venmo";
  const telHref = `tel:${(p.brand.phone || "").replace(/\D/g, "")}`;

  return (
    <RelicShell>
      <RelicTitleBar invoiceNumber={invoice.invoice_number} />

      {/* Identity row */}
      <div style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        padding: "20px 24px 18px",
        borderBottom: `1px solid ${RELIC_DIVIDER}`,
        background: RELIC_BG,
      }}>
        <img
          src="/brand/relic/shield-bronze-lg.png"
          alt=""
          style={{ width: 48, height: 48, borderRadius: "50%", border: `1px solid ${RELIC_FG}` }}
        />
        <div>
          <div className="font-blueprint" style={{ fontWeight: 700, fontSize: 24, color: RELIC_FG, lineHeight: 1 }}>RELIC</div>
          <div style={{ fontSize: 12, color: RELIC_MUTED, marginTop: 4 }}>Architectural Furnishings &amp; Objects</div>
        </div>
      </div>

      {/* Billed to + Project */}
      <div style={{
        padding: "20px 24px",
        display: "grid",
        gridTemplateColumns: "1fr 1fr",
        gap: 24,
        borderBottom: `1px solid ${RELIC_DIVIDER}`,
      }}>
        <div>
          <div style={{ fontSize: 11, color: RELIC_MUTED, textTransform: "uppercase", letterSpacing: "0.08em" }}>Billed to</div>
          <div style={{ color: RELIC_FG, marginTop: 6, fontWeight: 600 }}>{invoice.client_name}</div>
          {invoice.client_email && (
            <div style={{ ...RELIC_MONO,  fontSize: 12, color: RELIC_MUTED, marginTop: 2  }}>{invoice.client_email}</div>
          )}
        </div>
        <div>
          <div style={{ fontSize: 11, color: RELIC_MUTED, textTransform: "uppercase", letterSpacing: "0.08em" }}>Project</div>
          <div style={{ color: RELIC_FG, marginTop: 6, fontWeight: 600, lineHeight: 1.35 }}>
            {invoice.description || "—"}
          </div>
        </div>
      </div>

      {/* What's included — services only, no prices */}
      <div style={{ background: RELIC_RAISED, padding: "10px 24px", marginTop: 0 }}>
        <div className="font-blueprint" style={{ fontWeight: 700, fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase", color: RELIC_LIT }}>
          What&rsquo;s included
        </div>
      </div>
      <div style={{ padding: "4px 24px 14px" }}>
        {services.length === 0 ? (
          <div style={{ padding: "16px 0", fontSize: 13, color: RELIC_MUTED }}>No line items.</div>
        ) : services.map((it, i) => (
          <div
            key={i}
            style={{
              padding: "12px 0",
              borderBottom: i === services.length - 1 ? "none" : `1px solid ${RELIC_DIVIDER}`,
            }}
          >
            <div style={{ color: RELIC_FG, fontWeight: 600 }}>{it.description || `Service ${i + 1}`}</div>
          </div>
        ))}
      </div>

      {/* Totals — project-level only */}
      <div style={{ padding: "10px 24px 10px", borderTop: `1px solid ${RELIC_DIVIDER}` }}>
        {p.hasPriorPayments && (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", fontSize: 14 }}>
              <div style={{ color: RELIC_MUTED }}>Project total</div>
              <div style={{ ...RELIC_MONO,  color: RELIC_FG  }}>{money(p.projectTotal)}</div>
            </div>
            {(invoice.payments || []).map((pay, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", fontSize: 14 }}>
                <div style={{ color: RELIC_MUTED }}>
                  {pay.method || "Payment"} received{pay.date ? ` · ${new Date(pay.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}
                </div>
                <div style={{ ...RELIC_MONO,  color: RELIC_MUTED  }}>−{money(Number(pay.amount) || 0)}</div>
              </div>
            ))}
          </>
        )}
        {!p.hasPriorPayments && (
          <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", fontSize: 14 }}>
            <div style={{ color: RELIC_MUTED }}>Project total</div>
            <div style={{ ...RELIC_MONO,  color: RELIC_FG  }}>{money(p.projectTotal)}</div>
          </div>
        )}
      </div>

      {/* Amount due */}
      <div style={{
        margin: "6px 24px 20px",
        padding: "14px 16px",
        background: RELIC_BG,
        border: `1px solid ${RELIC_BRONZE}`,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "baseline",
      }}>
        <div className="font-blueprint" style={{ fontWeight: 700, fontSize: 14, letterSpacing: "0.06em", textTransform: "uppercase", color: RELIC_LIT }}>
          Amount due
        </div>
        <div style={{ ...RELIC_MONO,  color: RELIC_FG, fontWeight: 700, fontSize: 28  }}>{money(p.amountDue)}</div>
      </div>

      {/* Pay with */}
      <div style={{ padding: "0 24px 10px" }}>
        <div style={{ fontSize: 11, color: RELIC_MUTED, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 8 }}>Pay with</div>
        <div style={{
          display: "grid",
          gridTemplateColumns: p.venmoOffered ? "1fr 1fr 1fr" : "1fr 1fr",
          border: `1px solid ${RELIC_BORDER}`,
        }}>
          <MethodChip label="ACH" active={p.method === "ach"} onClick={() => p.pickMethod("ach")} first />
          <MethodChip label="Card" active={p.method === "card"} onClick={() => p.pickMethod("card")} />
          {p.venmoOffered && (
            <MethodChip label="Venmo" active={p.method === "venmo"} onClick={() => p.pickMethod("venmo")} />
          )}
        </div>
        <p style={{ fontSize: 12, color: RELIC_MUTED, lineHeight: 1.5, margin: "10px 0 0" }}>
          {p.method === "venmo"
            ? "Venmo has no added fee — you pay directly through the Venmo app."
            : p.method === "ach"
              ? <>ACH transfers add a <span style={{ color: RELIC_FG, fontWeight: 600 }}>{money(p.achFee)}</span> processing fee ({p.achFee >= 5 ? "capped at $5.00" : "0.8%"}). The fee is added to your total — not absorbed by RELIC.</>
              : <>Card payments add a <span style={{ color: RELIC_FG, fontWeight: 600 }}>{money(p.cardFee)}</span> processing fee (2.9% + $0.30). The fee is added to your total — not absorbed by RELIC.</>
          }
        </p>
      </div>

      {/* Sign-off */}
      <div style={{
        margin: "16px 24px 0",
        padding: 18,
        border: `1px solid ${RELIC_BRONZE}`,
        background: RELIC_BG,
      }}>
        <div className="font-blueprint" style={{ fontWeight: 700, fontSize: 13, letterSpacing: "0.08em", textTransform: "uppercase", color: RELIC_LIT, marginBottom: 10 }}>
          Sign-off
        </div>
        <p style={{ fontSize: 13, color: RELIC_FG, lineHeight: 1.55, margin: "0 0 12px" }}>By signing I confirm:</p>
        <ul style={{ fontSize: 13, color: RELIC_FG, lineHeight: 1.55, margin: "0 0 14px", paddingLeft: 20 }}>
          <li style={{ marginBottom: 4 }}>
            The <span style={{ color: RELIC_LIT, fontWeight: 600 }}>design and work</span> shown above have been delivered as agreed.
          </li>
          <li style={{ marginBottom: 4 }}>
            The <span style={{ color: RELIC_LIT, fontWeight: 600 }}>pricing</span> on this invoice is as I expected.
          </li>
          {p.method !== "venmo" && (
            <li>
              I accept the <span style={{ color: RELIC_LIT, fontWeight: 600 }}>{money(p.fee)} {methodLabel} processing fee</span>, which is added to my total.
            </li>
          )}
        </ul>

        <div style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          padding: "10px 12px",
          marginBottom: 14,
          background: RELIC_CARD,
          border: `1px solid ${RELIC_DIVIDER}`,
        }}>
          <div style={{ fontSize: 12, color: RELIC_MUTED, textTransform: "uppercase", letterSpacing: "0.08em" }}>
            Total charged to me
          </div>
          <div style={{ ...RELIC_MONO,  color: RELIC_FG, fontWeight: 700, fontSize: 20  }}>{money(p.totalCharged)}</div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 140px", gap: 12, alignItems: "end" }}>
          <div>
            <label htmlFor="relic-sig" style={{ fontSize: 11, color: RELIC_MUTED, textTransform: "uppercase", letterSpacing: "0.08em", display: "block", marginBottom: 6 }}>
              Signature
            </label>
            <input
              id="relic-sig"
              type="text"
              value={p.signedName}
              onChange={(e) => p.setSignedName(e.target.value)}
              placeholder="Type your full name"
              style={{
                width: "100%",
                boxSizing: "border-box",
                background: "transparent",
                border: 0,
                borderBottom: `1px solid ${RELIC_LIT}`,
                color: RELIC_FG,
                padding: "6px 2px",
                fontFamily: "'Brush Script MT', 'Lucida Handwriting', cursive",
                fontSize: 26,
                outline: "none",
              }}
            />
          </div>
          <div>
            <label style={{ fontSize: 11, color: RELIC_MUTED, textTransform: "uppercase", letterSpacing: "0.08em", display: "block", marginBottom: 6 }}>Date</label>
            <input
              type="text"
              value={new Date().toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "2-digit" })}
              readOnly
              style={{
                ...RELIC_MONO,
                width: "100%",
                boxSizing: "border-box",
                background: "transparent",
                border: 0,
                borderBottom: `1px solid ${RELIC_BORDER}`,
                color: RELIC_FG,
                padding: "10px 2px",
                fontSize: 14,
                outline: "none",
              }}
            />
          </div>
        </div>
      </div>

      {/* Venmo panel (only when venmo picked) */}
      {p.method === "venmo" && p.brand.venmoUrl && (
        <div style={{
          margin: "16px 24px 0",
          padding: "18px 16px",
          border: `1px solid ${RELIC_BORDER}`,
          background: RELIC_BG,
          textAlign: "center",
        }}>
          <div className="font-blueprint" style={{ fontWeight: 700, fontSize: 18, color: RELIC_FG, marginBottom: 6, letterSpacing: "0.02em" }}>
            @{p.brand.venmoUsername}
          </div>
          {p.venmoQr && (
            <img
              src={p.venmoQr}
              alt={`Venmo QR for @${p.brand.venmoUsername}`}
              style={{ width: 160, height: 160, display: "block", margin: "0 auto 12px", background: "#ffffff", padding: 6 }}
            />
          )}
          <p style={{ fontSize: 12, color: RELIC_MUTED, margin: "0 0 12px", lineHeight: 1.55 }}>
            Put <strong style={{ color: RELIC_FG }}>Invoice #{invoice.invoice_number}</strong> in the note so we can match your payment.
          </p>
          <a
            href={p.brand.venmoUrl}
            onClick={p.handleVenmoRedirect}
            style={{
              display: "block",
              background: signatureReady ? "#008CFF" : "#2d4d66",
              color: "#ffffff",
              padding: "14px 0",
              fontSize: 15,
              fontWeight: 700,
              textDecoration: "none",
              cursor: signatureReady ? "pointer" : "not-allowed",
            }}
          >
            {signatureReady ? "Open Venmo" : "Sign above to continue"}
          </a>
        </div>
      )}

      {/* Error + Pay */}
      <div style={{ padding: "16px 24px 24px" }}>
        {p.error && (
          <div style={{
            padding: "10px 14px",
            marginBottom: 12,
            border: `1px solid ${RELIC_ALERT}`,
            background: "rgba(166,61,42,0.12)",
            color: RELIC_FG,
            fontSize: 13,
          }}>
            {p.error}
          </div>
        )}
        {p.method !== "venmo" && (
          <>
            <button
              type="button"
              onClick={p.handlePay}
              disabled={!signatureReady || p.redirecting}
              className="font-blueprint"
              style={{
                width: "100%",
                padding: "16px 20px",
                background: signatureReady && !p.redirecting ? RELIC_BRONZE : "#4b3a23",
                color: "#ffffff",
                border: 0,
                fontWeight: 700,
                fontSize: 15,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                cursor: signatureReady && !p.redirecting ? "pointer" : "not-allowed",
              }}
            >
              {p.redirecting ? "Redirecting…" : signatureReady ? `Pay ${money(p.totalCharged)}` : "Sign above to continue"}
            </button>
            <div style={{ fontSize: 11, color: RELIC_MUTED, textAlign: "center", marginTop: 10 }}>
              Processed by Stripe. You&rsquo;ll land back here when you&rsquo;re done.
            </div>
          </>
        )}
        <p style={{ fontSize: 12, color: RELIC_MUTED, textAlign: "center", marginTop: 14, marginBottom: 0 }}>
          Prefer to pay by check?{" "}
          <a href={telHref} style={{ color: RELIC_LIT, textDecoration: "none" }}>
            Call {p.brand.phone}
          </a>
        </p>
      </div>

      {/* Footer */}
      <div style={{
        background: RELIC_BG,
        borderTop: `1px solid ${RELIC_DIVIDER}`,
        padding: "14px 24px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        fontSize: 12,
        color: RELIC_MUTED,
      }}>
        <div>
          Questions?{" "}
          <a href={telHref} style={{ color: RELIC_LIT, textDecoration: "none" }}>{p.brand.phone}</a>
        </div>
        <div style={RELIC_MONO}>{p.brand.website || "relicbuilt.com"}</div>
      </div>
    </RelicShell>
  );
}

function MethodChip({ label, active, onClick, first }: { label: string; active: boolean; onClick: () => void; first?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className="font-blueprint"
      style={{
        padding: "11px 10px",
        background: active ? RELIC_BRONZE : "transparent",
        color: active ? "#ffffff" : RELIC_MUTED,
        fontWeight: 700,
        fontSize: 13,
        letterSpacing: "0.04em",
        textTransform: "uppercase",
        border: 0,
        borderLeft: first ? "none" : `1px solid ${RELIC_BORDER}`,
        cursor: "pointer",
      }}
    >
      {label}
    </button>
  );
}
