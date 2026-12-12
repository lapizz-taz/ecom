export interface Env {
  ROOMS: DurableObjectNamespace;
  /** Comma-separated web origins allowed to open rooms; empty allows any (local dev). */
  ALLOWED_ORIGINS?: string;
}
