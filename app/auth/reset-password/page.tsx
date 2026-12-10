import { redirect } from "next/navigation";
import { paths } from "@/utils/paths";

/** Accounts are created by signing in with Google; password reset does not exist. The old form components are parked. */
export default function Page() {
  redirect(paths.login);
}
