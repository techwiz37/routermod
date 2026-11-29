"use client";

import dynamic from "next/dynamic";
import PageLoadBadge from "@/shared/components/PageLoadBadge";
import { prefetchLoginStats } from "./loginStats";

prefetchLoginStats();

const LoginForm = dynamic(() => import("./LoginForm"), {
  ssr: false,
  loading: () => null,
});

export default function LoginPage() {
  return (
    <>
      <LoginForm />
      <PageLoadBadge variant="antares" />
    </>
  );
}
