// Tells the deployment to accept the sign-in tokens it issues itself.
import type { AuthConfig } from "convex/server";
import { convexAuthProvider } from "@convex-dev/auth/server";

export default { providers: [convexAuthProvider()] } satisfies AuthConfig;
