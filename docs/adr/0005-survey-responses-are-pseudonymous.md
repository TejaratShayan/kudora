# ADR-0005: Survey responses are pseudonymous, not anonymous

Status: **accepted** (2026-08-09)

## Context

Feature 9 asks for surveys that feed achievements: "rate your team", "name a
colleague who helped you", "how are things". In a company of 72 people, the honesty
of the answers depends entirely on what the people answering believe about who can
see them.

There were two possible designs.

**Truly anonymous** — do not store who responded. It is the stronger promise, and it
makes three things impossible:

- stopping one person from voting fifty times;
- awarding a participation achievement, which is a stated requirement;
- letting somebody change their mind, which is the difference between a survey people
  answer carefully and one they answer once, hastily, and never revisit.

**Pseudonymous** — store `responderId`, and constrain what may ever be done with it.

The tempting third option is to store `responderId` and call the survey "anonymous"
in the UI. That is a lie told to 72 colleagues about the one thing they will actually
care about, and it is the kind of lie that is discovered — by a curious engineer, a
subject-access request, or a database export — at the worst possible moment.

## Decision

**Responses are pseudonymous, and the product says so in those words on the form
before anybody answers.**

`SurveyResponse.responderId` exists for exactly three reasons, all of them stated in
the schema: one vote per person, participation achievements, and the ability to
change your answer. It does not exist so anybody can be shown who said what, and the
following are what make that true rather than merely intended:

1. **No endpoint returns a response.** There is no
   `GET /admin/surveys/:id/responses`, no per-responder route, and no filter that
   narrows an aggregate. The absence is enforced by
   `test/surveys/pseudonymity.test.ts`, which reads the controller's route
   decorators and fails if one appears.

2. **No query joins an answer to a responder.** The same test extracts the argument
   object of every `surveyAnswer.*` and `surveyResponse.*` call by brace balance and
   fails if one traverses between them. It was verified against a deliberately
   planted `include: { response: { select: { responderId: true } } }`, which it
   caught and located.

3. **Admins read `SurveyAggregate` only.** Aggregates are materialised once by the
   scoring job with the k-anonymity floor already applied. That is a privacy control
   rather than a performance one: an aggregate the admin API can compute on demand is
   an aggregate it can compute with a filter narrow enough to identify one person.

4. **k-anonymity withholds ENTIRELY below the floor.** Not rounded, not
   "fewer than 5 said yes" — in a team of six, "80% agree" from four responses names
   people, and so does the conspicuous absence of one bucket when the others are
   shown. The floor defaults to 5, is per-survey, and is **snapshotted at creation**:
   lowering the company default later cannot retroactively reveal a survey that was
   promised more. The database refuses a floor below 2.

5. **Free text is never shown to an administrator.** A verbatim comment in a company
   of 72 is identifiable by voice alone. `TEXT` answers are stored — somebody may
   need them under a proper process — but no product surface returns them, and the
   results endpoint returns an empty bucket list for those questions at any response
   count.

6. **`submittedAt` is truncated to the hour.** A precise timestamp plus a small team
   re-identifies: "the response that arrived at 14:03:22" is one person if you know
   who was in a meeting at two.

7. **Deleting a person deletes their responses** (`ON DELETE CASCADE`). A
   pseudonymous response was never company property, and the aggregates were computed
   before they left.

## Consequences

- **The promise is weaker than "anonymous" and honest.** A database administrator
  with direct SQL access can see who answered what. That is true of every system that
  stores anything, and pretending otherwise is what this ADR refuses to do. The
  control that matters is that no *product* path exposes it.
- **Achievements can be awarded for participation**, which is the one place a
  responder id legitimately drives an outcome — and it is visible to the person
  themselves, not to an admin browsing responses.
- **Somebody can change their mind.** A second submission replaces the first rather
  than being refused.
- **Adding a filter to the results endpoint is a privacy decision**, not a feature
  request. `?department=engineering` on a six-person team defeats every control
  above. If it is ever added, the floor must apply to the *filtered* count, and the
  test in this ADR's name should be extended before the parameter is.
- **The guard tests read source.** They will need updating if the ORM or the file
  layout changes. That is the intended cost: a test that fails when the code moves is
  better than a promise that quietly stops being true.
