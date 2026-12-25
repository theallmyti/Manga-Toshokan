// The Convex parts this backend uses: login sessions, password storage and rate limits.
import { defineApp } from "convex/server";
import auth from "@convex-dev/auth/convex.config.js";
import authPassword from "@convex-dev/auth/components/password/convex.config.js";
import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";

const app = defineApp();
app.use(auth);
app.use(authPassword);
app.use(rateLimiter);
export default app;
