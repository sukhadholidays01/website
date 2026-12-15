import { diagnoseGeoapifyOutboundIp } from "@/lib/cab/geoapify-ip-diagnostic";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = diagnoseGeoapifyOutboundIp;
