import {
  publicationTrialSchema,
  publishedPackageReadSchema,
  publishedPackageSchema,
  reviewViewSchema,
} from "@realityjunky/badger";
import type { z } from "zod";
export type PublishedPackage = z.infer<typeof publishedPackageSchema>;
export type ReviewView = z.infer<typeof reviewViewSchema>;
export type PublishedPackageRead = z.infer<typeof publishedPackageReadSchema>;
export type PublicationTrial = z.infer<typeof publicationTrialSchema>;
