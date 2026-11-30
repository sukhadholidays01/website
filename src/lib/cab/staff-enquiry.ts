import { z } from "zod";
import { customerSchema, journeySchema } from "./validation";

export const enquirySources = { PHONE: "Phone call", WALK_IN: "Walk-in", STAFF_ENTRY: "Direct staff communication" } as const;
export type EnquirySource = keyof typeof enquirySources;
export type IntakeSource = EnquirySource | "WHATSAPP";
export const staffEnquirySchema = z.object({
  requestKey: z.uuid(),
  source: z.enum(["PHONE", "WALK_IN", "STAFF_ENTRY"]),
  journey: journeySchema,
  customer: customerSchema.extend({ email: z.union([z.email().max(150), z.literal("")]).default(""), notes: z.string().trim().max(1500).default("") }),
  internalNote: z.string().trim().max(1500).default(""),
}).strict();
export const whatsAppConversionSchema = staffEnquirySchema.omit({ source: true });
