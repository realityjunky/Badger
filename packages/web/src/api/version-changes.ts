import { evidenceChangeSchema, recordOriginSchema } from "@realityjunky/badger";
import type { z } from "zod";
export type RecordOrigin = z.infer<typeof recordOriginSchema>;
export type EvidenceChange = z.infer<typeof evidenceChangeSchema>;
