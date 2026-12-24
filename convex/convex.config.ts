// The Convex parts this backend uses: login sessions and password storage.
import { defineApp } from "convex/server";
import auth from "@convex-dev/auth/convex.config.js";
import authPassword from "@convex-dev/auth/components/password/convex.config.js";

const app = defineApp();
app.use(auth);
app.use(authPassword);
export default app;
