// Android JobScheduler entry point for checking the on-device notification copy.
package com.yourname.mangatracker.plugins;

import android.app.job.JobParameters;
import android.app.job.JobService;

public class SavedLibraryJob extends JobService {
    /** Runs the bounded local check and reports completion; a later run can retry a failed read. */
    @Override public boolean onStartJob(JobParameters params) {
        try {
            SavedNotifications.check(this);
        } catch (Exception ignored) {
            // A corrupt or unavailable local copy should never crash the application.
        }
        return false;
    }

    /** Returns false because the check completes within onStartJob. */
    @Override public boolean onStopJob(JobParameters params) {
        return false;
    }
}
