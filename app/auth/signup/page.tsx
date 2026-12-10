import { redirect } from "next/navigation";
import { paths } from "@/utils/paths";

/** Accounts are created by signing in with Google; email/password is not offered. The old form components are parked. */
export default function Page() {
  redirect(paths.login);
}
