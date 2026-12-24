# Configure email authentication

Open the hosted Supabase project in the dashboard. The links below open the corresponding settings for the project you select. The app confirms new accounts with an email **link** and resets passwords with an emailed **code**.

## Enable email and confirmation

1. Open **Authentication → Sign In / Providers**. Turn on **Allow new users to sign up** and **Confirm email**. Save the changes.
2. Under **Auth Providers**, open **Email**, enable it, and save. Disabling this provider prevents email/password authentication. With signups disabled, new readers cannot create accounts. With confirmation disabled, Supabase can immediately confirm new accounts and omit the email that the app asks readers to open. [Auth providers](https://supabase.com/dashboard/project/_/auth/providers) · [Password authentication](https://supabase.com/docs/guides/auth/passwords) · [Email confirmation behavior](https://supabase.com/docs/guides/auth/auth-email-templates)

## Connect a mail provider first

Verify the sending domain or sender address with your transactional email provider. Open **Authentication → Emails → SMTP Settings**, enable custom SMTP, and enter the sender email, sender name, SMTP host, port, username, and password from the provider. Save the settings. Keep SMTP credentials in the dashboard, and keep the SMTP relay responsive so mail sends do not trigger 504 gateway timeouts. Disable link tracking with the provider if it rewrites confirmation links.

The built-in mail service restricts delivery to project team addresses and allows two emails per hour. Ordinary readers (such as the app's ~9 users) need a working custom SMTP provider for confirmation, resend, and recovery. In addition, Free projects created on or after 3 June 2026 cannot edit email templates while using the built-in mailer; configuring custom SMTP enables editing on any project. Because this project has had users since November 2025, that June 2026 restriction should not apply, though you should confirm template editing in the dashboard. [SMTP settings](https://supabase.com/dashboard/project/_/auth/smtp) · [Custom SMTP and delivery limits](https://supabase.com/docs/guides/auth/auth-smtp) · [Template customization changes](https://supabase.com/changelog/46599-changes-to-email-template-customisation-on-free-tier)

## Set the confirmation destination

Open **Authentication → URL Configuration**. Set **Site URL** to the exact public HTTPS page readers should reach after confirming, including the deployment subpath if applicable. Choose a page you control that tells readers to return to Manga Toshokan and log in, or use the hosted app's login page. Select **Save changes**. This app uses the Site URL default. Additional redirect URLs are needed only for clients that supply a different redirect destination.

A development or incorrect Site URL sends the reader to the wrong page after the verification link is opened. Code-based password recovery requires no redirect or Android deep link. [URL configuration](https://supabase.com/dashboard/project/_/auth/url-configuration) · [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)

## Set the two email templates

1. Go to **Authentication → Emails → Templates → Confirm signup**. Keep a confirmation link with `href="{{ .ConfirmationURL }}"`. Tell readers to open it, then return to the app and log in. Save. Without a working confirmation link, new users cannot finish the app's sign-up flow.
2. Open **Reset password** on the same Templates page. Set the subject to **Your Manga Toshokan recovery code**. Replace the reset-link body with the HTML below and save. The default link-only message gives the reader no digits to enter in the reset form. [Email templates](https://supabase.com/dashboard/project/_/auth/templates) · [Supabase template variables](https://supabase.com/docs/guides/auth/auth-email-templates)

```html
<p>Enter this code in Manga Toshokan to choose a new password.</p>
<p><strong>{{ .Token }}</strong></p>
<p>If you did not request a new password, you can ignore this email.</p>
```

3. Return to **Authentication → Sign In / Providers → Email**. Set **Email OTP length** to a supported value from 6 to 10 digits, for example 8. Set **Email OTP expiration** in seconds, for example 900 for 15 minutes. Save. Codes outside the accepted length cannot be submitted. Expired codes require a new request. This expiration also applies to sign-up confirmation links, so choose a window suitable for both emails. [Email provider settings](https://supabase.com/dashboard/project/_/auth/providers?provider=Email) · [OTP settings](https://supabase.com/docs/guides/auth/auth-email-passwordless) · [Production security checklist](https://supabase.com/docs/guides/security/production-checklist)

## Enforce the password policy on the server

Under **Authentication → Sign In / Providers → Email**, set **Minimum password length** to **12**. Leave **Password requirements** at the option that requires no specific character classes. On **Pro or above**, enable **Prevent use of leaked passwords**, then save. This queries the Have I Been Pwned password corpus. Free projects cannot enable that protection, so on the Free tier the app's 8-entry client list is the only common-password blocklist. [Email provider settings](https://supabase.com/dashboard/project/_/auth/providers?provider=Email) · [Password security and plan availability](https://supabase.com/docs/guides/auth/password-security)

Until the server minimum is set, another client can submit shorter new passwords. The app also checks the 72-byte UTF-8 ceiling, the email address, and a short common-password list during creation and reset. Those client checks do not configure project-wide policy or provide breach coverage. Existing readers can enter their current password to log in.

## Set mail and verification limits

Open **Authentication → Rate Limits**. Review the email-send quota after enabling custom SMTP. Supabase initially caps custom SMTP at 30 messages per hour, which is ample for ~9 users. Set a quota your mail provider can deliver and that covers expected sign-ups, resends, and resets combined. Review the OTP verification limit per IP and save changes. Under **Emails → SMTP Settings**, keep the 60-second minimum interval between emails to match the app's local cooldowns on both resend and forgot-password requests. [Rate-limit settings](https://supabase.com/dashboard/project/_/auth/rate-limits) · [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits) · [SMTP quota after setup](https://supabase.com/docs/guides/auth/auth-smtp)

To avoid revealing whether an account exists, per-email send limits (`over_email_send_rate_limit`) stay on the neutral path during account creation, resend, and password recovery. General request rate limits (`over_request_rate_limit` or bare HTTP 429) display the rate-limit message.

## Free-project pausing

Free projects automatically pause after about a week of low activity, after which all authentication and library requests fail until you unpause the project from the dashboard. Supabase emails the project owner before pausing. [Free project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)

## Recovery session behavior

The app verifies the code in a temporary in-memory client. Closing or reloading the page discards its credentials and returns the reader to login. Supabase's password update revokes other sessions server-side in the same transaction, and the app also sends `signOut({ scope: "others" })` as a second layer before closing the temporary session. If that call reports an error, the completion screen explains that other sessions may still be active. Logging in and selecting **Log out** requests global sign-out. Already-issued access tokens can remain valid until their expiry. [Sign-out scopes and token lifetime](https://supabase.com/docs/guides/auth/signout)
