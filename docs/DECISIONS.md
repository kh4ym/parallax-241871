# Engineering decisions

## 1. Solve the exact game instead of searching with a heuristic
- Constraint: the instruction must be safe under every permitted stall and optimal in (energy, loss).
- Options: A* on full execution with repair after a stall; exact minimax with memory.
- Choice: minimax over (beat, labelled pose, stall used). The previous wall is not part of the key because the next wall needs only the current pose.
- Evidence: equals an exhaustive table on 41 seeded shows; 60 certificates pass a separate verifier.
- Reconsider if: more than one stall were allowed, or cubes rose above four. The state count grows by about 18 per cube.

## 2. Performance assumption: a four-cube score is still solved fast enough in memory
- Constraint: ordinary reads must stay responsive while a plan is calculated.
- Options: a job queue with stored results; worker threads inside each replica.
- Choice: two worker threads per replica, one for live decisions and one for studies.
- Evidence: four cubes, eight beats and no cues took 1.8 s and 160,798 states. Supplied scores take under 25 ms.
- Reconsider if: a live calculation passes 20 s (the limit), or memory of a replica passes its allowance. That test peaked at 770 MB before the move cache was bounded.

## 3. Version-keyed cache instead of invalidation
- Constraint: a live read must show the acknowledged version on either replica.
- Options: one key per show, deleted after commit (the starter); version in the key.
- Choice: read the version from PostgreSQL, then look up that version.
- Evidence: the starter could serve a pinned view as live. No stale read in 3 workloads.
- Cost: one indexed database read remains on every view. For three-cube shows Redis was not faster than recalculating; see `evidence/service.json`. It would pay off for costlier views.
- Reconsider if: database reads, not calculation, become the limit.

## 4. Advisory lock plus row lock
- Constraint: two replicas may open the same show when it has no row.
- Options: unique index and retry; serializable transactions; advisory lock.
- Choice: advisory lock on the show name, then the row lock. Unique indexes remain as a second barrier.
- Evidence: `evidence/database.json` and the race test.
- Reconsider if: a connection pooler in statement mode is introduced.

## 5. Interpretation: contrast
"Fresh fourth-wall marks in the realised frame" is read as every distinct mark cast by the current frame, W(t), as in the starter, and not only marks absent from the previous frame. If the examiner prefers the other reading, change one argument in `examine` and `immediate`, and the matching line in the referee.
