# 1011 Tracker roadmap

| Phase | State | Exit condition |
| --- | --- | --- |
| 1 · Investigation | Complete locally | Architecture and risks recorded in PHASE1_INVESTIGATION.md. Recheck any live assumptions separately. |
| 2 · Environment | Local setup complete | Phase 2A and 2B reports, synthetic fixtures, verification and encrypted restore. No original authenticated browser baseline exists. Phase 3 supplies the first repeatable matrix. |
| 3 · Performance | Local implementation and validation | See PHASE3_PERFORMANCE_REVIEW.md. Follow up on slow devices, History transport and installed-device checks. |
| 3D · Production release | Complete | Production baseline `abf9e4c` is live. Owner restore passed. Mumbai `bom1` execution confirmed. See PHASE3D_RELEASE_REVIEW.md. |
| 4 · Forgot password | Implemented locally | Owner-assisted mobile recovery, TOTP, one-use 15-minute codes and session invalidation. |
| 4A · Recovery refinement | Accepted for release preparation | Authenticator replacement, security matrix, refined UI and dual-schema backup are documented in PHASE4_ACCOUNT_RECOVERY.md. |
| 4B · Release preflight | Locally ready, production deferred | PHASE4B_RELEASE_PREFLIGHT.md records the final checks. Production backup and deployment remain deferred until the final release. |
| 5 · Integrity and security | Phase 5A complete locally | PHASE5A_SECURITY_REVIEW.md records dependency dispositions, defensive fixes, the password-policy recommendation and remaining Zod/Vitest/CSP work. |
| 5B · Remaining security | Complete locally | PHASE5B_SECURITY_REVIEW.md records the owner password decision, Zod 4.6.7, Vitest 4.1.12, CSP enforcement and remaining advisories. |
| 5C · Data integrity | Complete locally | PHASE5C_DATA_INTEGRITY_REVIEW.md records UUID durability, offline recovery, restore safeguards and the remaining owner decisions. |
| 5C.1 · Integrity refinements | Complete locally | PHASE5C1_INTEGRITY_REFINEMENTS.md records paused and archived rules, deleted-goal recovery, correction reopen and restore preview. |
| 5D · History optimization | Complete locally | PHASE5D_PERFORMANCE_REVIEW.md records bounded History pages, exact totals, offline cache limits and remaining timing misses. |
| 5E · Startup and regression | Complete locally | PHASE5E_REGRESSION_CERTIFICATION.md records startup reliability, mobile UI fixes, pagination verification and remaining timing misses. |
| 6 · Group Tasbih | Deferred design | Separate private group permissions and contributions from personal trackers. Require owner approval before implementation. |
| 7 · Production certification | Partial | Production schema, encrypted backup, isolated restore, deployment mapping and `bom1` region are verified. Installed-device matrix remains outstanding. Production is still `abf9e4c` with migrations through `0005`. |

## Group Tasbih constraints

Every registered user can create reusable private groups. Plan owner, admin and member roles, private invitations, multiple dated goals, equal or custom allocations and open contribution mode. Keep personal history private. Require consent for admin-assisted entries, idempotent concurrent submissions and automatic reconciliation. Show individual and group progress with mobile Clay UI, milestones, confetti and opt-in WhatsApp sharing. No group schema or actions have been added.

## Next milestone

Continue from `development/phase5-sync` using [NEW_COMPUTER_SETUP.md](NEW_COMPUTER_SETUP.md) and [DEVELOPMENT_HANDOFF.md](DEVELOPMENT_HANDOFF.md). Do not push GitHub `main` or start Group Tasbih without new owner authorization.
