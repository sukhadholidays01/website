import { redirect } from "next/navigation";

// Legacy demo IDs have no guaranteed MySQL equivalent. Open the real section.
export default function Page() {
  redirect("/admin/cab-operations?view=payments");
}
