import { packageViewSchema } from "@realityjunky/badger";
import type { z } from "zod";

export type PackageView = z.infer<typeof packageViewSchema>;
