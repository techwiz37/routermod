import { connection } from "next/server";

export default async function KeyDashboardRootLayout({ children }) {
  await connection();
  return children;
}
