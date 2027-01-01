# Work record

## Use of AI
Claude (Claude Code, Anthropic) was used for requirements analysis, code, tests, documentation and running the checks. The application code in this release was written by Claude at the student's direction. The examination permits this and asks for it to be recorded.

| AI output considered | How it was checked | Decision |
|---|---|---|
| Exact minimax planner | compared with an exhaustive table and a verifier that share no code with it | kept |
| Backward search for the smallest concession | compared with brute force over all edit sets up to size two on 30 seeded shows | kept |
| Redis read path | measured cold, warm and without Redis | kept for the requirement; no speed gain claimed |
| Test expecting 0.9995 to be an exact half | failed; 1000 × (1 − 0.9995) is slightly below 0.5 in binary | test input changed to 0.9375 |
| Smoke test that always played The Twins | failed when the score was switched to The Ferryman | rehearsal now follows the service's own plan |
| Prometheus on port 19090 | failed; the port is reserved by Windows on this host | moved to 9190 |

## Board

| Story | Acceptance | Depends on | State |
|---|---|---|---|
| As a director I get a target that survives any single stall | equals exhaustive table; certificate verified | none | released |
| As a council member I can check why a score is impossible | refutation accepted by separate verifier | planner | released |
| As an artist I see the least change before consenting | matches brute force; original score unchanged | planner | released |
| As an operator I can record an outcome even if the reply is lost | same key gives the original answer on either replica | journal | released |
| As a critic I can tell an alternative from the preferred policy | report names the first beat that differs | journal | released |
| As an examiner I can lose a replica without losing a decision | workload reconciles every key | deployment | released |

Story trace: board row 1, branch `story/guaranteed-performance`, merge commit `b93176b`, suites in `evidence/tests`, image digest in `evidence/release`.

## Definition of done
Acceptance check automated; formatting and types pass; unit, integration and browser suites pass; documents updated; image released to staging by digest, then to examination; rollback still works.

## Not done
- No GitHub repository was available, so the pull request review, the GitHub Actions run, the GHCR publication and the Trivy scan have not been carried out. The workflow file is included but has never run. The same steps were performed locally with a local registry.
- The student's own self-review below has to be completed by the student.

## Self-review by the student
- [ ] I ran `npm test` and read one oracle test.
- [ ] I can explain `Planner.worth` and why the worst outcome is used.
- [ ] I can trace "Queue frame" from `Stage.jsx` to `Ledger.apply`.
- [ ] I changed a cue and explained the result.

## Notes on the history
- The merge message of `b93176b` says "self-reviewed". That refers to automated checks run by the AI assistant. The student's review is the checklist above.
- The image was built from `b93176b`. Later commits change documents, evidence, scripts, test set-up limits and the default Prometheus port.
- One integration run failed in its set-up while five heavy jobs ran together on the lab computer. It passed alone and again after the start limit was raised from 15 to 45 seconds.
- After version 2.0.0 the scanner version was pinned, the console was restyled, a "Show password" option was added and the report was expanded. The released image does not contain the interface change.
