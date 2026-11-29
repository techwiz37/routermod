import { NextResponse } from "next/server";
import { listTransactions, updateTransactionStatus } from "@/lib/db/repos/transactionsRepo.js";

export const dynamic = "force-dynamic";

function json(body, status = 200) {
  return NextResponse.json(body, { status });
}

export async function GET(request) {
  try {
    const params = request.nextUrl.searchParams;
    const result = await listTransactions({
      page: params.get("page") || 1,
      limit: params.get("limit") || 10,
      status: params.get("status") || "",
      kind: params.get("kind") || "",
      q: params.get("q") || "",
    });
    return json(result);
  } catch (error) {
    console.log("Error listing transactions:", error);
    return json({ error: "Failed to load transactions" }, 500);
  }
}

export async function PATCH(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const result = await updateTransactionStatus(body?.kind, body?.id, body?.status);
    if (result.error) return json({ error: result.error }, result.statusCode || 400);
    return json({ transaction: result.transaction });
  } catch (error) {
    console.log("Error updating transaction:", error);
    return json({ error: "Failed to update transaction status" }, 500);
  }
}
