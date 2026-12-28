import { NextRequest, NextResponse } from "next/server";
import { requireTeamMember } from "@/lib/api-auth";

export async function POST(req: NextRequest) {
  const auth = await requireTeamMember(req);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await req.json();
    const { to, subject, html, from_name, from_email } = body;

    if (!to || !subject || !html) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    // Accept a single address, an array, or a comma/semicolon-separated
    // string so the compose drawer can send to multiple people at once.
    const recipients = (Array.isArray(to) ? to : String(to).split(/[,;]+/))
      .map((x) => String(x).trim())
      .filter(Boolean);

    if (recipients.length === 0) {
      return NextResponse.json({ error: "No recipients" }, { status: 400 });
    }

    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) {
      return NextResponse.json({ error: "RESEND_API_KEY not configured" }, { status: 500 });
    }

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: `${from_name || "RELIC"} <${from_email || "notifications@relicbuilt.com"}>`,
        to: recipients,
        subject,
        html,
      }),
    });

    if (!res.ok) {
      const err = await res.json();
      return NextResponse.json({ error: err.message || "Failed to send" }, { status: 500 });
    }

    const data = await res.json();
    return NextResponse.json({ success: true, id: data.id });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
