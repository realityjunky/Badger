import {
  evaluationsViewSchema,
  jobResultSchema,
  packageViewSchema,
  publishedPackageReadSchema,
  publishedPackageSchema,
  publishedPackagesSchema,
  reviewViewSchema,
  runGateSchema,
  runSchema,
  signOffPreviewSchema,
  signOffSchema,
  workflowJobSchema,
} from "../service-responses-dashboard.js";

export const dashboardRecords = {
  publication: publishedPackageSchema,
  publications: publishedPackagesSchema,
  publishedPackage: publishedPackageReadSchema,
  jobResult: jobResultSchema,
  signOffPreview: signOffPreviewSchema,
  signOff: signOffSchema,
  run: runSchema,
  gate: runGateSchema,
  job: workflowJobSchema,
  review: reviewViewSchema,
  evaluations: evaluationsViewSchema,
  package: packageViewSchema,
};
