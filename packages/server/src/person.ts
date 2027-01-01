export interface Person {
  id: string;
  issuer: string;
  subject: string;
  email: string;
  /** Whether the identity provider vouched for `email` at the latest sign-in. */
  emailVerified: boolean;
  displayName: string;
  status: "active" | "disabled";
  revision: number;
  createdAt: string;
  updatedAt: string;
}
