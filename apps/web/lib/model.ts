import "server-only";
import { config } from "./config";
import { modelFrom } from "./modelSpec";

/** GENIE_MODEL, and GENIE_FALLBACK_MODEL if it fails before the reply starts (quota, outage). */
export const primaryModel = () => modelFrom(config().GENIE_MODEL);
export const fallbackModel = () => modelFrom(config().GENIE_FALLBACK_MODEL);
