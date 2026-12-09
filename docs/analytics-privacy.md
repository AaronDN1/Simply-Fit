# Analytics privacy and deletion

Simply Fit sends two event names to PostHog, `onboarding_completed` and `checkout_started`. The server checks consent, a signed-in account, and a confirmed age of 18 or older from the saved profile before delivery. The app sends an independent random ID for each event and disables person processing and GeoIP enrichment. The random ID is never mapped to an account. Treat event data as potentially personal pending a privacy assessment. Event totals are supported. Unique users, retention cohorts, and individual journeys are unavailable from these events.

## Account deletion and earlier releases

Account deletion clears the current browser's analytics preference and does not send a deletion event to PostHog. The browser also removes legacy PostHog storage on startup. Current events cannot be looked up by account. Their lifetime is controlled by the PostHog project retention settings.

If an earlier build sent data to PostHog, the code change does not erase it. Support should verify the requester and confirm which release and project were active. Where available, use the old account UUID or historical email to locate legacy records in the restricted PostHog project. For a request that arrives before account deletion, locate the former identifier before removing the app account. Do not add names, emails, or account UUIDs to new analytics events.

Review legacy person profiles, events, replays, logs, AI traces, exports, and destinations. Use the PostHog deletion controls for the data types they cover and contact PostHog support for remaining records, including older AI data, if needed. Verify completion and document any backup or retention limitations before telling a requester what was removed. If affected records cannot be located individually, review a broader date-range purge or retiring the old project with the privacy owner. [PostHog storage and deletion](https://posthog.com/docs/privacy/data-storage)

## Privacy review

- Confirm whether the self-reported age in the saved profile is adequate for the launch jurisdictions. Review consent wording, proof and withdrawal, shared-browser use, and rules for minors. Maintain the under-18 and unknown-age exclusion pending review. [ICO opinion on age assurance](https://ico.org.uk/media2/migrated/4018659/age-assurance-opinion-202110.pdf)
- Confirm PostHog contract terms, data region and transfers, access controls, retention and backup periods, and the request and deletion procedure. Review whether event timing or association with a fitness app makes event data personal or sensitive. Any future retention identifier must be pseudonymous, handled as personal data, and supported by a deletion workflow. [ICO guidance on pseudonymisation](https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/data-sharing/anonymisation/pseudonymisation/)
- Check whether any earlier deployment sent identifiable health or AI content. Counsel should determine any deletion, notification, and incident-response obligations, including applicable consumer-health and children's privacy rules. [FTC Health Breach Notification Rule guidance](https://www.ftc.gov/business-guidance/resources/complying-ftcs-health-breach-notification-rule-0) [Washington My Health My Data guidance](https://www.atg.wa.gov/protecting-washingtonians-personal-health-data-and-privacy)
