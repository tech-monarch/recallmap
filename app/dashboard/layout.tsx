import React from "react";
import DashboardLayoutWrapper from "@/components/dashboard/DashLayout";
import { guardPage } from "@/lib/auth/server-guard";

export const dynamic = "force-dynamic";

export default async function Layout({ children }: { children: React.ReactNode }) {
  await guardPage("app");
  return <DashboardLayoutWrapper>{children}</DashboardLayoutWrapper>;
}
