import { NextRequest, NextResponse } from "next/server";
import { REPORT_API_BASE_URL } from "@/lib/report";
import { isValidUUID } from "@/lib/utils";
import { hasAdminAccess } from "@/lib/auth/permissions";
import { reportServiceHeaders } from "@/lib/report-service";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const { jobId } = await params;

  if (!isValidUUID(jobId)) {
    return NextResponse.json(
      { error: "Invalid job ID format" },
      { status: 400 }
    );
  }

  if (!REPORT_API_BASE_URL) {
    return NextResponse.json(
      { error: "Report server is not configured" },
      { status: 500 }
    );
  }

  try {
    const res = await fetch(
      `${REPORT_API_BASE_URL}/reports/${jobId}?format=full`,
      { cache: "no-store", signal: AbortSignal.timeout(8000) }
    );

    if (!res.headers.get("content-type")?.includes("application/json")) {
      return NextResponse.json(
        { error: "Upstream returned non-JSON response" },
        { status: 502 }
      );
    }

    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch (error) {
    console.error("Error fetching report:", error);
    return NextResponse.json(
      { error: "Failed to fetch report" },
      { status: 500 }
    );
  }
}

/** Admin-only change to one report, forwarded with the service token. */
async function changeReport(
  request: NextRequest,
  params: Promise<{ jobId: string }>,
  method: "PATCH" | "DELETE"
) {
  const { jobId } = await params;
  if (!isValidUUID(jobId)) {
    return NextResponse.json({ error: "Invalid job ID format" }, { status: 400 });
  }
  if (!REPORT_API_BASE_URL) {
    return NextResponse.json({ error: "Report server is not configured" }, { status: 500 });
  }

  try {
    const { userId, title } = await request.json().catch(() => ({}));
    if (typeof userId !== "string" || !userId) {
      return NextResponse.json({ error: "userId is required" }, { status: 400 });
    }
    const adminCheck = await hasAdminAccess(userId);
    if (!adminCheck.allowed) {
      return NextResponse.json(
        { error: adminCheck.reason || "Admin access required" },
        { status: adminCheck.status ?? 403 }
      );
    }

    const res = await fetch(`${REPORT_API_BASE_URL}/reports/${jobId}`, {
      method,
      headers: reportServiceHeaders(),
      ...(method === "PATCH" ? { body: JSON.stringify({ title }) } : {}),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.headers.get("content-type")?.includes("application/json")) {
      return NextResponse.json({ error: "Upstream returned non-JSON response" }, { status: 502 });
    }
    // A refused service token is this server's fault, not a reason for the browser to sign in again.
    if (res.status === 401) {
      return NextResponse.json({ error: "Report server refused the request" }, { status: 502 });
    }
    return NextResponse.json(await res.json(), { status: res.status });
  } catch (error) {
    console.error("Error changing report:", error);
    return NextResponse.json({ error: "Failed to change report" }, { status: 500 });
  }
}

type Context = { params: Promise<{ jobId: string }> };

export async function PATCH(request: NextRequest, { params }: Context) {
  return changeReport(request, params, "PATCH");
}

export async function DELETE(request: NextRequest, { params }: Context) {
  return changeReport(request, params, "DELETE");
}
