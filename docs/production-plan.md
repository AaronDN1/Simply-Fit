# Production implementation plan

Keep Stripe in test mode. Keep existing AI spend ceilings. Work locally and use isolated fixtures. Release requires separate deployment approval.

| Phase | Deliverable | Acceptance check |
| --- | --- | --- |
| 1. Identity and privacy | Sync verified email, isolate admin actions, bind consent to accounts, stop tracking on session changes | Check sign-out, shared browser, email and consent regressions |
| 2. Data integrity | Protect disabled accounts and row ownership, sequence saves, guard account transitions and close pending checkouts | Exercise reversed responses, failed writes and database permissions |
| 3. AI and billing | Explain actual allowances, restrict unavailable controls, clarify sandbox status | Check plan arithmetic, eligibility and billing routes |
| 4. Operations | Bound repeated requests, improve alerting and add release checks | Test failure paths, monitoring and local schema |
| 5. Product quality | Correct rotation and macro math, handle large histories and exports, improve accessibility and performance coverage | Run calculation, data and browser regressions |
| 6. Release | Update dependency declarations, repository hygiene, release documentation and verification | Run available checks, record outstanding hosted verification and rollback steps |
