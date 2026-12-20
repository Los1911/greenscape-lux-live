# Homepage blueprint consistency — rollback
Recorded before merge, Dec 20, 2026. Carlos approved trying it; if it does not look good, roll back.
- Pre-change production: main 28a004b (Merge PR #62: black background, faint oval pulse, keep card fill)
- Branch: feat/homepage-blueprint-consistency-dec20
- Rollback after merge: revert the merge commit of this PR (GitHub Revert button, or `git revert -m 1 <merge-sha>` then merge that revert PR). No database, migration, env, or data changes in this PR, so code revert fully restores PR #62 visuals.
- Faster rollback: Vercel dashboard, promote the last production deployment built from 28a004b, then revert in git so main matches production.
- Verify after rollback: /, /partners, /professionals return 200 and header/card fill match PR #62.
