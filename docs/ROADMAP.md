# 1011 Tracker roadmap

| Phase | State | Exit condition |
| --- | --- | --- |
| 1 · Investigation | Complete locally | Architecture and risks recorded in PHASE1_INVESTIGATION.md. Recheck any live assumptions separately. |
| 2 · Environment | Local setup complete | Phase 2A and 2B reports, synthetic fixtures, verification and encrypted restore. No original authenticated browser baseline exists. Phase 3 supplies the first repeatable matrix. |
| 3 · Performance | Local implementation and validation | See PHASE3_PERFORMANCE_REVIEW.md. Follow up on slow devices, History transport and installed-device checks. |
| 3D · Production release | In progress | Structural schema accepted. Owner restore of `1011-prod-20261228-111707.dump.enc` passed. Fast-forward push and Vercel verification next. See PHASE3D_RELEASE_REVIEW.md. |
| 4 · Forgot password | Design only, awaiting owner review | Confirm recovery method and identity proof, rate limits, one-use expiry, session invalidation and rollback. Preserve existing user IDs. |
| 5 · Integrity and security | Partial safeguards | Resolve dependency exposure, test concurrent/offline writes across tabs, backup fidelity, least privilege and CSP. |
| 6 · Group Tasbih | Deferred design | Separate private group permissions and contributions from personal trackers. Require owner approval before implementation. |
| 7 · Production certification | Blocked | Owner-verified schema, encrypted backup and separate restore, deployment mapping, region and installed-device matrix. Explicit release authorization required. |

## Group Tasbih constraints

Every registered user can create reusable private groups. Plan owner, admin and member roles, private invitations, multiple dated goals, equal or custom allocations and open contribution mode. Keep personal history private. Require consent for admin-assisted entries, idempotent concurrent submissions and automatic reconciliation. Show individual and group progress with mobile Clay UI, milestones, confetti and opt-in WhatsApp sharing. No group schema or actions have been added.
