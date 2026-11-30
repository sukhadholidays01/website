import { redirect } from "next/navigation";

// Match the existing /admin/cabs alias without treating demo IDs as real records.
export default function Page() {
  redirect("/admin/cab-operations");
}
