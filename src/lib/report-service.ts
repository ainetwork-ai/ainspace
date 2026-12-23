import { INGEST_TOKEN } from "@/lib/backend/config";

/** Headers for a report write. Server only: the token must never reach the browser. */
export function reportServiceHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(INGEST_TOKEN ? { Authorization: `Bearer ${INGEST_TOKEN}` } : {}),
  };
}
