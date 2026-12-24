// Build switches. A flag is false in every normal and release build and true only where the build says so.
// Anonymous usage sharing is on only for a build that targets the dev server and sets `usageSharing: true` in its config.
import defaultConfig from '../config.js';

/** True only for the dev-server build. The build script writes `usageSharing: true` into config.js for that build alone. */
export const USAGE_SHARING_ENABLED = defaultConfig?.backend === 'convex' && defaultConfig?.usageSharing === true;

/** The live switches. Tests flip these; the app only reads them. */
// Delete account needs the server function `users:deleteMe`, which is deployed to the dev server only so far.
// It stays hidden in release builds (they talk to production) until the owner approves the production deploy.
export const DELETE_ACCOUNT_ENABLED = USAGE_SHARING_ENABLED;

export const flags = { usageSharing: USAGE_SHARING_ENABLED, deleteAccount: DELETE_ACCOUNT_ENABLED };
