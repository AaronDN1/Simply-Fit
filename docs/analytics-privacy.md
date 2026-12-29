# Analytics privacy and deletion

Simply Fit sends query-free `$pageview` events from the browser and two server event names, `onboarding_completed` and `checkout_started`, to PostHog. Before browser initialization or server delivery, the server checks consent, a signed-in account, and a confirmed age of 18 or older from the saved profile. Browser pageviews use random browser and session identifiers stored in local storage; server events use an independent random ID for each event. No identifier is mapped to an account. Person processing, GeoIP enrichment, automatic click/form capture, error capture, and session replay are disabled. Treat event data as potentially personal pending a privacy assessment.

When a signed-in adult opts in and AI monitoring is configured, the OpenAI integration also reports model usage with privacy mode enabled. Each observed request gets fresh trace and session IDs. Validate the received fields in staging with synthetic inputs. Confirm that no meal text, images, voice, user IDs or attachments arrive in traces.

Signing out clears the browser preference and stops capture. Switching accounts, impersonation and edits to intake suspend page tracking until eligibility can be checked again. Signed-in render failures use a separate, rate-limited operational signal with a fixed error code.

## Account deletion and earlier releases

Choosing Only essentials, signing out, or deleting an account clears the current browser's analytics preference and PostHog storage and does not send a deletion event to PostHog. Current events cannot be looked up by account. Their lifetime is controlled by the PostHog project retention settings.

If an earlier build sent data to PostHog, the code change does not erase it. Support should verify the requester and confirm which release and project were active. Where available, use the old account UUID or historical email to locate legacy records in the restricted PostHog project. For a request that arrives before account deletion, locate the former identifier before removing the app account. Do not add names, emails, or account UUIDs to new analytics events.

Review legacy person profiles, events, replays, logs, AI traces, exports, and destinations. Use the PostHog deletion controls for the data types they cover and contact PostHog support for remaining records, including older AI data, if needed. Verify completion and document any backup or retention limitations before telling a requester what was removed. If affected records cannot be located individually, review a broader date-range purge or retiring the old project with the privacy owner. [PostHog storage and deletion](https://posthog.com/docs/privacy/data-storage)

## Privacy review

- Confirm whether the self-reported age in the saved profile is adequate for the launch jurisdictions. Review consent wording, proof and withdrawal, shared-browser use, and rules for minors. Maintain the under-18 and unknown-age exclusion pending review. [ICO opinion on age assurance](https://ico.org.uk/media2/migrated/4018659/age-assurance-opinion-202110.pdf)
- Confirm PostHog contract terms, data region and transfers, access controls, retention and backup periods, and the request and deletion procedure. Review whether event timing or association with a fitness app makes event data personal or sensitive. Any future retention identifier must be pseudonymous, handled as personal data, and supported by a deletion workflow. [ICO guidance on pseudonymisation](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/data-sharing/anonymisation/pseudonymisation/)
- Check whether any earlier deployment sent identifiable health or AI content. Counsel should determine any deletion, notification, and incident-response obligations, including applicable consumer-health and children's privacy rules. [FTC Health Breach Notification Rule guidance](https://www.ftc.gov/business-guidance/resources/complying-ftcs-health-breach-notification-rule-0) [Washington My Health My Data guidance](https://www.atg.wa.gov/protecting-washingtonians-personal-health-data-and-privacy)
