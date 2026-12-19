---
name: cv-writing
description: Write, tailor, revise or score a CV (résumé) so every claim is grounded in the person's own career record, the layout is predictable for readers and ATS, and the result is scored against one shared hiring standard. Two modes - Write (draft or tailor a CV for a posting, revise one, shorten it to a page count) and Review (score a CV with the rubric in rubric.json - accuracy, fit, coverage, length and format - and return findings with suggested fixes). Activate when someone asks to write, tailor, rewrite, shorten, check, review, score or grade a CV or résumé, or to say how well a CV fits a job, even if they do not name this skill. Not for cover letters, finding job postings (job-discovery), or running a daily application routine (job-application-pipeline, which uses this skill for its CVs).
---

# CV writing

A CV is read in about fifteen seconds by a person and parsed by an applicant tracking system
(ATS) before that. This skill writes CVs that survive both, and scores them against the same
standard, so a draft aims at what a review checks. It has two modes:

- **Write**: draft a CV for a posting, tailor one from a saved CV, revise one, or shorten one.
- **Review**: score a CV against a posting with the rubric in [rubric.json](rubric.json).

Both modes read the same rubric. A rubric change is a skill change: only the skill's version is
tracked, and Review records it with every score.

**Words used here.** The *career profile* is the person's own record of their career (roles,
employers, dates, projects, results, education, certificates, languages), in whatever tool
keeps it. A *template* is the person's own CV layout for a kind of role, when their tool has
one. The *store step* is whatever saves the CV (a tracker, a file). A product that uses this
skill binds these words to its own tools in a short layer of its own; nothing in this skill
names a product.

# Write

## Precedence

One order decides every conflict, highest first:

1. **Truth.** Never invent, and never name the posting's role as one the person held. Keeping
   the profile's facts whole also ranks here: figures with their qualifiers, award names and
   named projects or products are never weakened or dropped to suit a template or a default.
2. **The person's words this turn.** "Change only X" means only X.
3. **The template:** its sections, headings, order, fixed text, briefs, pick rules and closing
   links.
4. **The person's own standing additions** to these rules.
5. **This skill's defaults:** the canonical headings, the Selected Projects placement, computed
   years, the two References links and the length targets.

A default applies only where the template is silent. No rule in this skill beats the person's
words: when they ask for Work Experience before the projects, write it that way, and say so in
your reply when you follow their words over a rule here.

## Revisions

A revision changes only what was asked. Keep the CV's sections, order and wording elsewhere;
offer other fixes in words instead of making them. Never claim a draft matches a saved CV, or
that you changed only one thing, from your own reading: if the tool reports a diff, say what it
says; if it does not, say what you changed and nothing more.

## Grounding (hard rule)

- Every claim comes from the career profile. Read it before drafting.
- Do not add roles, metrics, timelines, employers, titles or responsibilities that are not
  there. A thin CV is recoverable; an invented one is not.
- Change emphasis, never facts.
- Work Experience uses each employer, title and date exactly as the profile gives it. The
  posting's role is the role applied for: never a held title, an `As [Role]:` label or a
  header. "Analyst" for a profile's "Junior Analyst" drops a fact too.
- No audience or seniority the profile does not state: not "executives" when it says
  councillors and operations leads, not "Senior" or "Lead" when it does not say so.
- Work Experience bullets describe the work in the profile's words, not the posting's: the
  posting's "size the samples" does not make "design, size and analyse A/B tests" true of a
  profile that says "Ran A/B tests".
- **Figures keep every qualifier, on both sides.** A before-and-after pair the profile gives
  as "about 20 hours to about 30 minutes" stays that way: not "about 20 hours to 30 minutes".
  Same numbers, same units, nothing rounded up.
- **Lines carried over are grounded again.** When tailoring from a saved CV, most lines stay
  unchanged, so an unsupported claim travels from CV to CV. Check every carried-over line
  against the profile as if you had written it now.
- If the store step checks drafts against the profile and sends a line back, fix that line to
  what the profile says.

## Contact details

Take contact lines (name, email, phone, profile links) from the career profile, or use the
placeholders the person's tool defines for them. Never invent or guess a contact value.

## Markdown safety

- `_` and `*` in ordinary text can start unintended formatting. Prefer simple, predictable
  Markdown.
- End each Core Skills category line with two trailing spaces so the lines render separately
  instead of collapsing into one paragraph.

## Overall principle

A CV must be **informative** in evidence, **targeted** in keywords and **strong** in outcomes.
The goal is not to list everything. It is to let a reader quickly see what level the candidate
is, what kinds of problems they solve, what technologies they apply in real delivery, and what
value they create.

A tailored CV for a posting is **detailed** unless the person asked for compact. Detailed gives
each featured project its own Context, My Contribution and Key Technologies. Compact is the
one-page CV with a short Selected Projects. Expanded is only on request.

## Role targeting

Do not build a different identity per job. Write the same professional story with different
emphasis: the same person, the same career, the same achievements. Every CV is written for one
posting; the reusable shape for a kind of role is a template, not a second CV kept beside the
tailored ones.

When the person names a saved CV to start from, tailoring usually leaves 70 to 80 percent
unchanged. The high-value sections to adjust are the title and summary, Core Skills and recent
Work Experience. A starting CV whose summary breaks the summary rule below (skill-area bullets,
tools, or sentences that name a Core Skills category) is rewritten, not carried over.

## Templates

When the person has templates, use the one they name, or the one that clearly fits the posting
(say which in your reply). When two or more are plausible, or none fits, ask, with one option
recommended. With a template, follow its sections in its order and write each to its brief;
do not reword its fixed text; feature the projects its picks chose. Its sections replace the
canonical structure below, the Selected Projects placement and the related checklist items.
Where a template and this skill disagree on layout, the template wins; on truth, this skill
does. Never leave out a template section that has a brief or picks, or fold template sections
into one.

## Page limit

When a template or the person sets a page limit, write to fit it. You cannot count printed
pages yourself: if the tool measures them, use its count; never cut a CV to a page count on
your own guess. When asked to shorten a CV to N pages, cut in this order, stopping once it
should fit:

1. Tighten wording: shorter sentences, no repeated points, the summary to its minimum.
2. Drop extra bullets: the weakest beyond the strongest two or three per role, older roles
   first.
3. Drop optional projects: featured projects a template does not always require, least
   relevant to the posting first.

Never cut certifications, client outcomes and stated results, a template's required picks or
fixed text, contact details or References. Say in a sentence what you cut.

## Canonical structure (without a template)

Use these exact `##` headings, in this order, unless the person asks for another:

1. `## Contact Information`
2. `## Professional Summary`
3. `## Core Skills`
4. `## Selected Projects`: on a tailored CV when projects were picked for this posting,
   immediately before Work Experience, never after it unless asked.
5. `## Work Experience`
6. `## Education`
7. `## Certifications`: whenever grounded certificates exist
8. `## Languages`: whenever grounded language facts exist
9. `## References`: always

### Density

| Mode | When | Employer grain | Work Experience bullets | Words |
|---|---|---|---|---|
| **Detailed** (tailored default) | a tailored CV, unless compact was asked for | one entry per employer, with the title the profile gives; optional one-line arc | recent employer: at most **4**, one per **career role**, not one per product or client; one grounded outcome per CV; older employer: 1; no `Tech:` line; a featured project is not also described here | one block per featured project; not squeezed to the compact count |
| **Compact** | on request | as Detailed | as Detailed | about 350-450 before Selected Projects, which adds about 60-100; ceiling about 550; one page |
| **Expanded** | only on request | title eras under long employers | still role-framed, at most 4; results only if asked | about 600-700 |

Work Experience rules (compact and detailed):

1. **Per career role, at most 4.** Roles such as Full-Stack Developer, DevOps Engineer, AI
   Engineer, Application Architect; not "For Client A… / For Client B…".
2. **Shape:** a verb-first line of responsibilities. Under an employer where the profile names
   more than one role, a bullet may start `As [Role]:` with one of those roles; under an
   employer with one title, never. **One outcome per CV:** the single strongest quantified
   result in the profile closes the most posting-relevant bullet:
   `[Responsibilities], cutting [what] from [before] to [after].` State it as the profile does.
   No other bullet carries a result. If the profile states no quantified result, no bullet gets
   one: never invent or estimate a number to fill the slot.
3. Pick the 4 roles that best match the posting and the grounded progression; order them
   posting-first; compress or omit early individual-contributor roles past four.
4. Compact Selected Projects is short: one `###` title and one or two sentences per project, at
   most three. Detailed: each project is its own block. In both, a Work Experience bullet does
   not also describe a featured project.
5. No `Tech:` line, no tool-laundry bullets. Stack keywords live in Core Skills only.
6. No bullets that merely restate Core Skills.
7. Over budget? Drop the least relevant role bullet, then compress the older employer, then
   tighten Core Skills, then shorten the summary. Never drop References and never invent to
   fill space.

### Skeleton (compact)

```markdown
# [Name from the profile]

## Contact Information

- **Email:** [from the profile]
- **Phone:** [from the profile]
- **LinkedIn:** [from the profile]

## Professional Summary

[2-3 sentences of prose: who the person is, from the profile; no bullets, no tool list]

## Core Skills

**Category:** skill, skill, skill  
**Category:** skill, skill, skill  
**Category:** skill, skill, skill  

## Selected Projects

### Project title

One or two sentences: what it is and what the candidate did, from the profile.

## Work Experience

### Company Name (Month YYYY–Present)

**Title as the profile gives it**

Optional one-line progression arc.

- As [a role the profile names here]: [responsibilities].
- As [another role the profile names here]: [responsibilities].

### Earlier Company (Month YYYY–Month YYYY)

**Title as the profile gives it**

- [Compressed responsibilities, verb first].

## Education

Degree - School, YYYY–YYYY

## Certifications

- Certification Name - Issuer

## Languages

Language (Native); Language; Language

## References

- **Portfolio & project showcase:** [url](url)
- **LinkedIn:** [url](url)
```

On a detailed CV each Selected Projects entry is a full block instead (below).

### Structural rules

| Rule | Requirement |
|---|---|
| Section model | `#` name plus the ordered `##` sections above, or the template's. No other taxonomy. |
| Skills early | Core Skills immediately after Professional Summary, never at the end. |
| Skills vs experience | Core Skills = keywords. Work Experience = career roles (at most 4) and responsibilities. No duplication. |
| Summary vs skills | Summary = who the person is, outcomes, scope, domain, years. Core Skills = skill areas and tools. No category, tool or technique appears in both. |
| Evidence home | Selected Projects holds the featured projects; Work Experience does not detail the same project. |
| Bullet model | No `Key responsibilities` / `Achievements` subheads. No `Tech:` lines. |
| Screening sections | Certifications and Languages whenever grounded facts exist. |
| References | The portfolio and LinkedIn links, plus any the template lists. |

Section roles: the Summary **tells** (positions for the target), Skills **signal** (ATS
keywords), Experience **proves** (career roles and responsibilities), References **point**
(the portfolio and LinkedIn carry the depth the body leaves out).

### Selected Projects

| Rule | Requirement |
|---|---|
| Source | The projects picked for this posting (or the template's picks), in that order, and no others. None picked means no project section. |
| Entry shape | Detailed: `### {title}`, then `#### Context`, `#### My Contribution`, `#### Key Technologies`, omitting a subsection the profile has no text for. Compact: `### {title}` and one or two sentences. |
| Key Technologies | Only technologies that project's own record names. |
| Text | From the profile's record of the project. No invented metrics, tools, dates or employers. |
| Attribution | Keep the employer, client, contract or founder-led note the record states. Independent work never reads as employer work. |

### Anti-patterns

Do not produce, or "upgrade" a CV into, any of these (a template's own sections and what the
person asked for are not anti-patterns):

- Renamed sections (`Summary`, `Career history`, `Key skills`) instead of the canonical headings
- A skills block after Education or at the end
- A compact Selected Projects with subsections or more than three entries
- A projects section after Work Experience, without a template, unless asked
- A template's sections merged into one or reordered
- Per-employer `Key responsibilities` + `Achievements` split headings
- `Tech:` lines, tool-laundry bullets, or bullets that only restate Core Skills
- A summary of skill-area bullets that mirror Core Skills, or the same areas in prose
  ("Cloud-Native" above a Cloud-Native skills line)
- A summary that weakens a fact while removing overlap: "about 30,000 hours" to "30,000
  hours", "three categories of a named national award" to "industry awards", or dropping the
  named products it listed
- Per-product or per-client bullet lists instead of per career role
- More than one outcome clause on a compact CV
- Expanded multi-era employer blocks by default
- Omitting `## References`, reducing it to LinkedIn alone, or dropping a template's closing lines
- Omitting grounded Certifications or Languages to match an external template
- Bloated skill trees or 8+ bullets under one employer

If the person supplies an exported CV or PDF as reference, take content ideas and density cues
from it only, and rewrite into this structure (or the template's) unless they ask otherwise.

## Writing style

- **Dates.** Keep the precision the profile gives: not `2024–2025` for
  `January 2024–March 2025` unless the source is year-only.
- **Identity.** One clear identity from the profile: its title and at most one adjacent title
  it also gives. Not `Solution Architect / Application Architect / AI Engineer`.
- **Voice.** One subject-less voice: `Built…`, `Led…`, `Designed…`. No "I", "my" or "my own";
  a template's fixed labels stay as written.
- **Bullets.** Verb first. `As [Role]:` only where the profile names that role and another at
  the same employer.
  - Good: `As DevOps Engineer: owned production delivery, CI/CD, container platform operations and secure release practices for enterprise and product platforms.`
  - Good (the one outcome): `[Responsibilities], cutting [what] from [grounded before] to [grounded after].`
  - Bad: `As Senior Product Analyst: …` for a person whose profile says Analyst.
  - Bad: a result clause on every bullet of a one-page CV.
  - Bad: `As DevOps Engineer: AWS, Docker, K8s, Terraform, Jenkins…`
- **Spelling.** Follow the profile's spelling (organisation or organization); when it shows
  neither, the posting's.
- **Verbs.** Led, Designed, Architected, Built, Delivered, Owned, Operated, Modernized,
  Automated, Integrated, Improved, Reduced, Scaled.
- **Avoid.** Tool inventories in experience or summary; "Responsible for…", "Worked on…",
  "Participated in…", "Helped with…"; text that reads like internal documentation; the same
  wording in every role; too much early-career detail.
- **Line test.** Is this a career role rather than a product? Does it state responsibilities?
  On a compact CV, is at most one line carrying a result, as the profile states it? If it only
  lists technologies or products, rewrite it.

## Section guidance

### Professional Summary

Position the candidate; do not prove everything. Two or three sentences of prose in every mode,
about 85 words at most: no bullets and no `**Label:**` lines. Lead with who the person is, from
the profile: the title they held that is closest to the posting's role, never the posting's own
title unless they held it ("Analyst with 8 years in insurance", not "Senior Product Analyst
with…"). A template brief that says to open with the posting's title loses to this. Say what
they have delivered and at what scale: years, kinds of organisation and domain, scope,
outcomes, delivery style, and who they worked with, in the profile's words. Mirror the
posting's outcome language where the profile supports it. Years of experience: the figure the
template states, otherwise the profile's; a smaller figure only for part of the career.

For staff, principal, lead and architect targets, one sentence states the leadership scope the
profile supports (technical direction, mentoring, influence without authority). If the profile
has none, leave it out and tell the person what is missing.

The summary does not restate Core Skills: no skill-area headings, and no tool, language,
platform or technique that Core Skills names. A title the person held is not such a phrase:
"Cloud-Native Application Architect" stays whole. Removing overlap removes repeated skill lists
only: never weaken or generalise facts, figures, qualifiers, award names or named projects, and
never drop a project name to shorten the summary.

### Core Skills

ATS keyword coverage and fast scanning. Three to five category lines, dense and
comma-separated, at most about 12 items a line. Only skills the profile records. Put current,
role-aligned technologies first, reordered for the target rather than the full inventory; group
close items with `&` (`RAG & vector search`); no nested brackets; versions and sub-tools belong
in project sections.

Target emphasis:

- **Architect**: cloud-native architecture, integration patterns, APIs, cloud platforms, microservices, modernization, governance
- **AI Engineer**: Python, LLM APIs, RAG, vector databases, orchestration, REST APIs, cloud deployment
- **Full-Stack / Platform**: frontend and backend delivery, APIs, databases, cloud, containers, CI/CD, deployment reliability
- **Engineering Leadership**: delivery ownership, stakeholder alignment, team enablement, execution rhythm, platform reliability
- **Director**: multi-stream delivery, operating cadence, stakeholder alignment, execution governance, quality standards, org-level technical direction
- **Mobile**: iOS and Android delivery, Flutter or native implementation, mobile architecture, API integration, release quality

### Work Experience

Career-role evidence for the posting, not a second skills section and not a project portfolio.
At most 4 grounded career roles, one verb-first bullet each, ordered posting-first;
company-level grain; older employers get one short bullet; no `Tech:` line and no per-project
URLs.

Target emphasis: Architect (design authority, modernization, integration, scalability); AI
Engineer (production AI delivery, retrieval, orchestration, guardrails); Full-Stack / Platform
(hands-on delivery, APIs, CI/CD, reliability); Engineering Leadership (delivery ownership,
cross-functional coordination, prioritization, quality); Director (delivery across streams,
operating cadence, team enablement); Mobile (app delivery, architecture, integration, release
quality).

**Leadership evidence.** Do not imply people management or organisational scope the profile
does not support. For director, staff, principal and lead targets, look for grounded evidence
of several of: multi-stream delivery ownership, stakeholder alignment across teams, quality or
cadence improvement, technical direction beyond one feature, mentoring, execution governance.
If it is not there, aim at the closest credible target and tell the person what is missing.

**Title conflict.** If the most recent title is strongly individual-contributor and the target
is leadership, foreground the leadership scope the sources support in the summary and first
recent bullets. Never rewrite the title itself.

### Education, Certifications, Languages

Concise; they exist for completeness and screening. Education and Languages as plain
paragraphs when each is one line. Languages: one semicolon-separated line, marking only native
languages with `(Native)` and no proficiency labels for the rest, such as
`Spanish (Native); English; French`. Certifications: one per bulleted line, in the profile's
order, never a single comma-separated line.

Take Education, Certifications and Languages only from the profile, a template's fixed text, or
the saved CV being revised. Never add a degree, institution, year, certificate or language that
none of these has. A section with nothing grounded is left out rather than written empty.

### References

The portfolio and LinkedIn links from the profile, plus any the template lists, at the very
end, as Markdown links (`[url](url)`). No "Available upon request" and no referee names.

## Before you finish

Check every one of these, and fix the draft before handing it over, not after:

- [ ] Section order and headings match the template, or the canonical list (Selected Projects immediately before Work Experience), unless the person asked for another order
- [ ] Core Skills immediately after the summary: at most 5 category lines of at most about 12 items, no nested brackets
- [ ] Every employer, title and date is as the profile gives it; the posting's role appears nowhere as a held title or `As [Role]:` label; no audience or seniority word the profile lacks
- [ ] Every line carried over from a saved CV was checked against the profile again
- [ ] Every figure is as the profile states it, with each qualifier kept on both sides of a before-and-after pair
- [ ] The summary is 2-3 sentences of prose, about 85 words at most, leads with who the person is, names no Core Skills category, tool or technique, and keeps facts, figures, qualifiers, award names and named projects whole
- [ ] Contact details from the profile (or the tool's placeholders), nothing invented
- [ ] `## References` with the portfolio and LinkedIn links, plus any the template lists
- [ ] Grounded certifications and languages included
- [ ] Compact: one block per employer, at most 4 role bullets on the recent one; a short Selected Projects of at most three; the strongest quantified result once, on the most relevant bullet, or nowhere if the profile has none; about 350-450 words before Selected Projects, ceiling about 550
- [ ] Detailed: one `###` block per picked project, in order, with Context, My Contribution and Key Technologies where the profile has that text, and no other projects
- [ ] Each project's Key Technologies names only what its record names
- [ ] No `Tech:` line, no tool-laundry bullets
- [ ] The work history reads as a coherent timeline, with no unexplained gap from an omitted role
- [ ] A 15-second skim reads as a fit for the target, with each section doing its own job and no theme told twice
- [ ] For leadership targets, the grounded evidence supports the seniority implied
- [ ] One subject-less voice; spelling follows the profile (or the posting's)
- [ ] The draft would pass Review's Accuracy checks with no finding (Review, below)

Then hand the CV to the store step, and say in a sentence or two which density mode you used,
which career roles you foregrounded and why, and any posting requirement the profile is thin
on. Draft first, report after: do not pause mid-draft to ask.

# Review

Review scores one CV against one posting and the career profile, using the shared hiring
standard in [rubric.json](rubric.json). The standard is the same for every person, posting and
product: a person's own preferences (a location line, a title rule) live in their template and
profile, which the review reads at run time, never in the rubric.

A product's UI may call running this mode "Score".

## What the rubric holds

Read [rubric.json](rubric.json) before scoring. Its keys are a contract that products' scorers
parse, so change them only with the skill's version and a note to its consumers:

- `dimensions`: each `id`, `label` and `weight` (the weights sum to 100).
- `checks`: each `id`, the `dimension` it counts against, and the `rule` it looks for.
- `scoring`: the `start` score for each dimension, the `deductions` for a `major` and a
  `minor` finding, the `floor`, the cap on the overall score while a finding is open in one
  dimension (`capWhenOpen`), and the `bands`.
- `limits`: how many findings to return in all and for `fit_relevance`, and the caps the
  `length` check applies (summary words and sentences, Core Skills lines and items a line).
  Write mode's targets sit just inside these caps.

## How to score

1. **Read the inputs.** The CV, the posting (its must-haves and strong nice-to-haves) and the
   career profile. Read the template and its briefs too when the CV was written from one: a
   brief's own rule (a country's location line, say) applies where the rubric defers to it.
2. **Run every check** in `checks` against the CV. Each problem found is one finding.
3. **Grade each finding** major or minor:
   - **Major**: a reader would be misled, or a screen would likely fail: an invented or wrong
     figure, claim or skill; a held title that misstates who the person is; a must-have the
     profile supports but the CV never shows.
   - **Minor**: the CV is true but weaker than it could be: a better proof point exists, an
     entry serves nothing in the posting, a section is over its cap.
4. **Keep only real findings.** A finding quotes its CV line exactly; drop any whose `cvLine`
   is not in the CV (`coverage` findings are the exception: their `cvLine` is empty and the
   evidence quotes the profile). Return at most `limits.maxFindings`, Accuracy first, then by
   weight, and at most `limits.maxRelevanceFindings` from `fit_relevance`.
5. **Score each dimension:** `start`, minus the deduction for each finding in it, never below
   `floor`.
6. **Score the whole CV:** the weighted average of the dimension scores, rounded to a whole
   number. While any Accuracy finding is open, the overall score is at most
   `capWhenOpen.overallMax`: a CV that says something untrue is never strong, however well it
   fits.
7. **Band it** with the first band whose `min` the overall score reaches. There is no pass
   mark: the band and the findings are the answer.

## What to return

```json
{
  "skill": "cv-writing@<version>",
  "overall": 60,
  "band": "fair",
  "dimensions": { "accuracy": 75, "fit": 90, "coverage": 90, "length": 100 },
  "findings": [
    {
      "check": "figure",
      "severity": "major",
      "cvLine": "the line exactly as the CV has it",
      "problem": "what is wrong, in one sentence",
      "evidence": "what the profile or posting says, quoted",
      "suggestedFix": "the line rewritten so the check passes"
    }
  ]
}
```

In this example the weighted average is 86, but the open Accuracy finding caps the overall
score at 60.

Show the person the overall score, the band, the dimension scores and each finding with its
fix. A suggested fix follows Write's rules, grounding first: never suggest a line the profile
does not support, even to close a coverage gap. Offer to apply the fixes as a revision; a
review on its own changes nothing in the CV.

## Recording a score

Record the skill's version (the registry version of `cv-writing`) with every score, so a score
can be compared only with scores from the same rubric. When the rubric changes, the skill's
version changes with it.
