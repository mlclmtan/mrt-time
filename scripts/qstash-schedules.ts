/**
 * The app keeps NO recurring QStash schedules (v3.3). Disruption checks are
 * on demand (the "Check disruptions" button, GET /api/disruptions): the old
 * 5-minute schedule kept the Neon database awake ~20 h a day.
 *
 * This removes that old disruption-check schedule if an earlier version
 * created it, and creates nothing. "Leave now" reminders are one-off
 * messages, not schedules, and are left alone.
 *
 *   pnpm qstash:schedules
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });
import { deleteSchedulesTo, qstashClient } from "../src/lib/push/qstash";
import { legacyDisruptionsUrl } from "../src/lib/push/config";

async function main() {
  if (!process.env.QSTASH_TOKEN?.trim() || !process.env.APP_URL?.trim())
    throw new Error("QSTASH_TOKEN and APP_URL are needed (see .env.example).");
  const removed = await deleteSchedulesTo(qstashClient(), legacyDisruptionsUrl());
  console.log(removed ? `Removed ${removed} old disruption-check schedule(s).` : "No disruption-check schedule found. Nothing to do.");
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
