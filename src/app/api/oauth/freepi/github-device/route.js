// Legacy path kept so older dashboard builds keep working.
// All logic lives in ../auth/route.js (GitHub device code + GitHub/Google browser connect).
import { POST as handleFreePiAuth } from "../auth/route";

export const dynamic = "force-dynamic";

export async function POST(request) {
  return handleFreePiAuth(request);
}
