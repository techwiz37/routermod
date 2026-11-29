import DashboardLayout from "@/shared/components/layouts/DashboardLayout";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default function DashboardRootLayout({ children }) {
  return <DashboardLayout>{children}</DashboardLayout>;
}
