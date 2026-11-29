import { NextResponse } from "next/server";
import { deletePlan, updatePlan } from "@/lib/db/repos/plansRepo.js";

export const dynamic = "force-dynamic";

export async function PUT(request, { params }) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const result = await updatePlan(id, body);
    if (result.notFound) return NextResponse.json({ error: result.error }, { status: 404 });
    if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({ plan: result.plan });
  } catch (error) {
    console.log("Error updating plan:", error);
    return NextResponse.json({ error: "Failed to update package" }, { status: 500 });
  }
}

export async function DELETE(request, { params }) {
  try {
    const { id } = await params;
    await deletePlan(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.log("Error deleting plan:", error);
    return NextResponse.json({ error: "Failed to delete package" }, { status: 500 });
  }
}
